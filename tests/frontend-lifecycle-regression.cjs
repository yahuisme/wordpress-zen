// Native clipboard selection and media events are explicit jsdom boundaries.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const main = fs.readFileSync(path.join(__dirname, '../theme/zen/js/main.js'), 'utf8');
const homePond = fs.readFileSync(path.join(__dirname, '../theme/zen/js/home-pond.js'), 'utf8');
const firstPaint = fs.readFileSync(path.join(__dirname, '../theme/zen/header.php'), 'utf8')
    .match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1];

async function page(t, markup, prepare = () => {}) {
    const dom = new JSDOM('<!doctype html>' + markup, {
        url: 'http://zen.test/', runScripts: 'outside-only', pretendToBeVisual: true,
    });
    const { window } = dom;
    t.after(() => window.close());
    await new Promise(resolve => window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    window.matchMedia = () => ({ matches: false, addEventListener() {} });
    prepare(window);
    window.eval(main);
    return window;
}

test('back to top follows reduced-motion changes without reloading', async t => {
    const motion = { matches: false };
    const scrolls = [];
    const window = await page(t, '<main id="main-content"></main><button id="back-to-top">Top</button>', w => {
        w.matchMedia = query => query === '(prefers-reduced-motion: reduce)' ? motion : { matches: false, addEventListener() {} };
        w.scrollTo = options => scrolls.push(options.behavior);
        Object.defineProperty(w, 'scrollY', { value: 400 });
    });
    const button = window.document.getElementById('back-to-top');
    button.click();
    motion.matches = true;
    button.click();
    motion.matches = false;
    button.click();
    assert.deepEqual(scrolls, ['smooth', 'auto', 'smooth']);
});

test('reading progress updates when late content grows without a viewport resize or scroll', async t => {
    const frames = [];
    const observations = new Map();
    const window = await page(t, '<div id="reading-progress"></div><main id="main-content">Article</main>', w => {
        Object.defineProperties(w.document.documentElement, {
            scrollHeight: { value: 1000, writable: true }, clientHeight: { value: 400 }, scrollTop: { value: 300 },
        });
        w.requestAnimationFrame = callback => frames.push(callback);
        w.ResizeObserver = class {
            constructor(callback) { this.callback = callback; }
            observe(element) { observations.set(element, this.callback); }
        };
    });
    const { document } = window;
    const progress = document.getElementById('reading-progress');
    const flush = () => frames.splice(0).forEach(callback => callback());
    window.dispatchEvent(new window.Event('load'));
    flush();
    assert.equal(progress.style.transform, 'scaleX(0.5)', 'initial scroll position is reflected');
    document.documentElement.scrollHeight = 1600;
    // An iframe or image can expand the body after load while the visitor is stationary.
    observations.get(document.body)?.();
    observations.get(document.body)?.();
    const scheduledFrames = frames.length;
    flush();
    assert.equal(progress.style.transform, 'scaleX(0.25)', 'the bar must use the new page height');
    assert.equal(scheduledFrames, 1, 'layout callbacks reuse the existing frame batch');
});

test('TOC tracks late layout changes even without reading progress', async t => {
    let top = 20, resize;
    const frames = [];
    const w = await page(t, '<nav id="toc-nav"></nav><article id="post-content"><h2>First</h2><h2>Second</h2></article>', w => {
        w.requestAnimationFrame = callback => frames.push(callback);
        w.ResizeObserver = class {
            constructor(callback) { this.callback = callback; }
            observe(element) { if (element === w.document.body) resize = this.callback; }
        };
        w.document.querySelectorAll('h2').forEach((h, i) => { h.getClientRects = () => [{top: i ? top : -50}]; });
    });
    const current = () => w.document.querySelector('#toc-nav [aria-current]')?.textContent;
    frames.splice(0).forEach(fn => fn());
    assert.equal(current(), 'Second');
    top = 500;
    resize?.();
    frames.splice(0).forEach(fn => fn());
    assert.equal(current(), 'First');
});

async function pondPage(t, { background = false, mountFails = false } = {}) {
    const dom = new JSDOM(`<!doctype html>
        <canvas id="zen-home-pond" hidden data-engine="/pond.js" data-density="few" data-feed="1"></canvas>
        <button id="zen-home-pond-toggle" hidden aria-pressed="true"><i class="ph-pause"></i></button>`,
    { url: 'https://zen.test/', runScripts: 'outside-only', pretendToBeVisual: true });
    const { window } = dom;
    const { document } = window;
    t.after(() => window.close());
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
    const canvas = document.getElementById('zen-home-pond');
    const toggle = document.getElementById('zen-home-pond-toggle');
    const stats = { imports: [], mounts: 0, destroys: 0, themes: [] };
    const forcedColors = new window.EventTarget();
    forcedColors.matches = false;
    window.matchMedia = () => forcedColors;
    window.ResizeObserver = window.IntersectionObserver = class {};
    canvas.getContext = () => ({});
    Object.defineProperty(document, 'hidden', { get: () => background });
    let loaded;
    window.importPondEngine = url => {
        stats.imports.push(url);
        return new Promise(resolve => { loaded = resolve; });
    };
    // Substitute only module loading: jsdom has no native dynamic module loader.
    window.eval(homePond.replace('await import(', 'await window.importPondEngine('));
    const settle = () => new Promise(resolve => setImmediate(resolve));
    return {
        canvas, toggle, document, stats, settle,
        setBackground(hidden) {
            background = hidden;
            document.dispatchEvent(new window.Event('visibilitychange'));
        },
        setForcedColors(active) {
            forcedColors.matches = active;
            forcedColors.dispatchEvent(new window.Event('change'));
        },
        resolveImport() {
            loaded({ mount(target, { theme, ignore }) {
                stats.ignore = ignore;
                assert.equal(target, canvas);
                assert.equal(target.hidden, false, 'mount needs a measurable canvas');
                ++stats.mounts;
                if (mountFails) throw new Error('Canvas engine failed');
                stats.themes.push(theme);
                return {
                    destroy() { ++stats.destroys; },
                    setTheme(light) { stats.themes.push(light ? 'light' : 'dark'); },
                };
            } });
        },
    };
}

test('audio seeking does not feed the decorative pond', async t => {
    const pond = await pondPage(t);
    pond.resolveImport(); await pond.settle();
    const seek = pond.document.createElement('div');
    seek.setAttribute('role', 'slider');
    assert.ok(seek.matches(pond.stats.ignore));
});

test('the decorative pond defers import in a background tab and preserves the mounted pond on tab switches', async t => {
    const pond = await pondPage(t, { background: true });
    assert.deepEqual(pond.stats.imports, [], 'window load in the background does not fetch the engine');
    assert.equal(pond.canvas.hidden, true);
    pond.setBackground(false);
    assert.deepEqual(pond.stats.imports, ['/pond.js']);
    pond.resolveImport();
    await pond.settle();
    assert.equal(pond.toggle.hidden, false);
    assert.equal(pond.document.body.classList.contains('zen-pond-active'), true);
    pond.setBackground(true);
    pond.setBackground(false);
    assert.equal(pond.stats.imports.length, 1);
    assert.equal(pond.stats.mounts, 1);
    assert.equal(pond.stats.destroys, 0, 'returning to an already mounted pond must not reset its fish');

    pond.toggle.click();
    assert.equal(pond.toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(pond.canvas.hidden, true);
    assert.equal(pond.stats.destroys, 1);
    pond.setBackground(true);
    pond.setBackground(false);
    assert.equal(pond.stats.imports.length, 1, 'visibility changes must not override the visitor’s pause');
    pond.toggle.click();
    assert.equal(pond.toggle.getAttribute('aria-pressed'), 'true');
    pond.resolveImport();
    await pond.settle();
    assert.equal(pond.stats.mounts, 2, 'explicitly resuming still recreates the pond');
    assert.equal(pond.canvas.hidden, false);
});

test('a pond import completed in the background mounts only after the tab returns', async t => {
    const pond = await pondPage(t);
    assert.deepEqual(pond.stats.imports, ['/pond.js'], 'foreground load reaches the real import path');
    pond.setBackground(true);
    pond.resolveImport();
    await pond.settle();
    assert.equal(pond.stats.mounts, 0);
    assert.equal(pond.canvas.hidden, true);
    pond.document.documentElement.classList.add('dark');
    pond.setBackground(false);
    pond.resolveImport();
    await pond.settle();
    assert.deepEqual(pond.stats.themes, ['dark']);
    pond.setForcedColors(true);
    assert.equal(pond.canvas.hidden, true);
    assert.equal(pond.stats.destroys, 1);
    assert.equal(pond.document.body.classList.contains('zen-pond-active'), false);
});

test('a pond mount failure restores the unenhanced homepage', async t => {
    const pond = await pondPage(t, { mountFails: true });
    pond.resolveImport();
    await pond.settle();
    assert.equal(pond.stats.mounts, 1, 'the loaded module actually tried to mount');
    assert.equal(pond.canvas.hidden, true);
    assert.equal(pond.toggle.hidden, true);
    assert.equal(pond.document.body.classList.contains('zen-pond-active'), false);
});

for (const listenerApi of ['addEventListener', 'addListener']) {
    test(`footer breakpoint ordering supports ${listenerApi} and preserves focus and later initialization`, async t => {
        let changed;
        const media = { matches: false };
        if (listenerApi === 'addEventListener') media.addEventListener = (type, listener) => { changed = listener; };
        else media.addListener = listener => { changed = listener; };
        const window = await page(t, `
            <button id="theme-toggle" hidden><i></i></button>
            <footer class="zen-site-footer"><nav class="zen-footer-navigation"><a id="footer-nav" href="#nav">Nav</a></nav>
                <div class="zen-footer-links"><a id="footer-custom" href="#custom">Custom</a></div></footer>`, window => {
            window.matchMedia = query => query === '(min-width: 640px)' ? media : { matches: false, addListener() {} };
            window.CSS = { supports: () => false };
        });
        const { document } = window;
        const nav = document.querySelector('.zen-footer-navigation');
        const links = document.querySelector('.zen-footer-links');
        assert.equal(nav.nextElementSibling, links, 'narrow fallback order stays navigation first');
        assert.equal(document.getElementById('theme-toggle').hidden, false, 'media listener compatibility must not abort basic controls');
        for (const id of ['footer-nav', 'footer-custom']) {
            for (const matches of [true, false]) {
                document.getElementById(id).focus();
                media.matches = matches;
                changed(media);
                assert.equal(document.activeElement.id, id, 'the focused subtree must never be detached');
                assert.equal(matches ? links.nextElementSibling : nav.nextElementSibling, matches ? nav : links);
            }
        }
    });
}

for (const outcome of ['success', 'failure', 'throw']) {
    test(`fallback code copy ${outcome} preserves the keyboard position`, async t => {
        const commands = [];
        const window = await page(t, '<article class="entry-content"><pre><code>const answer = 42;</code></pre></article>', window => {
            // jsdom implements selection but not the browser's selection-focus behavior.
            const select = window.HTMLTextAreaElement.prototype.select;
            window.HTMLTextAreaElement.prototype.select = function () { this.focus(); select.call(this); };
            window.document.execCommand = command => {
                commands.push([command, window.document.activeElement.value]);
                if (outcome === 'throw') throw new Error('clipboard denied');
                return outcome === 'success';
            };
        });
        const { document } = window;
        const copy = document.querySelector('.zen-code-copy');
        const focusOptions = [];
        const focus = copy.focus.bind(copy);
        copy.focus = options => { focusOptions.push(options?.preventScroll); focus(options); };
        copy.focus();
        focusOptions.length = 0;
        copy.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(commands, [['copy', 'const answer = 42;']], 'real fallback reached the native clipboard boundary');
        assert.equal(document.querySelector('textarea'), null, 'temporary control is removed on every outcome');
        assert.equal(document.activeElement, copy, 'Tab must continue from the copy button, not body');
        assert.deepEqual(focusOptions, [true], 'focus restoration must not scroll the article');
        assert.equal(copy.textContent, outcome === 'success' ? '已复制' : '复制失败');
        assert.equal(copy.getAttribute('aria-label'), '复制代码');
        assert.equal(document.querySelector('.zen-code-block [role="status"]').textContent, outcome === 'success' ? '代码已复制' : '复制失败，请手动复制');
    });
}

for (const clipboardFailure of ['reject', 'throw']) {
    test(`secure clipboard ${clipboardFailure} retries the native copy fallback without losing focus`, async t => {
        const calls = [];
        const window = await page(t, '<article class="entry-content"><pre><code>const answer = 42;</code></pre></article>', window => {
            Object.defineProperty(window, 'isSecureContext', { value: true });
            Object.defineProperty(window.navigator, 'clipboard', { value: { writeText(text) {
                calls.push(['clipboard', text]);
                if (clipboardFailure === 'throw') throw new window.DOMException('Denied', 'NotAllowedError');
                return Promise.reject(new window.DOMException('Denied', 'NotAllowedError'));
            } } });
            window.document.execCommand = command => {
                calls.push([command, window.document.querySelector('textarea').value]);
                return true;
            };
        });
        const copy = window.document.querySelector('.zen-code-copy');
        copy.focus(); copy.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(calls, [['clipboard', 'const answer = 42;'], ['copy', 'const answer = 42;']]);
        assert.equal(copy.textContent, '已复制');
        assert.equal(window.document.querySelector('textarea'), null);
        assert.equal(window.document.activeElement, copy);
    });
}

test('rapid code copies keep the newest result and feedback timeout', async t => {
    const attempts = [];
    const timers = new Map();
    let token = 0;
    const window = await page(t, '<article class="entry-content"><pre><code>copy me</code></pre></article>', window => {
        Object.defineProperty(window, 'isSecureContext', { value: true });
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: () => new Promise((resolve, reject) => attempts.push({ resolve, reject })) } });
        window.document.execCommand = () => false;
        window.setTimeout = callback => { timers.set(++token, callback); return token; };
        window.clearTimeout = id => timers.delete(id);
    });
    const copy = window.document.querySelector('.zen-code-copy');
    const settle = () => new Promise(resolve => setImmediate(resolve));
    copy.click(); attempts[0].resolve(); await settle();
    assert.equal(copy.textContent, '已复制', 'positive control reaches clipboard success');
    copy.click(); attempts[1].reject(new Error('denied')); await settle();
    assert.equal(copy.textContent, '复制失败');
    assert.equal(copy.classList.contains('is-copied'), false, 'failure must not keep the previous success appearance');
    assert.equal(copy.querySelector('i').classList.contains('ph-check'), false);
    assert.equal(timers.size, 1, 'only the latest feedback may schedule a reset');
    copy.click(); copy.click();
    attempts[3].resolve(); await settle();
    attempts[2].reject(new Error('obsolete failure')); await settle();
    assert.equal(copy.textContent, '已复制', 'a late earlier copy must not overwrite the newest result');
    assert.equal(timers.size, 1);
    [...timers.values()][0]();
    assert.equal(copy.textContent, '复制');
    assert.equal(copy.getAttribute('aria-label'), '复制代码');
    assert.equal(window.document.querySelector('.zen-code-block [role="status"]').textContent, '');
});

test('audio progress does not rewrite unchanged time, percentage or availability', async t => {
    const window = await page(t, '<audio controls></audio>', w => {
        Object.defineProperties(w.document.querySelector('audio'), {
            duration: { value: 120, writable: true }, currentTime: { value: 30, writable: true },
        });
    });
    const { document } = window;
    const audio = document.querySelector('audio');
    const slider = document.querySelector('[role="slider"]');
    const time = document.querySelector('.zen-audio-time');
    const observer = new window.MutationObserver(() => {});
    observer.observe(slider, { attributes: true });
    const tick = (value, type = 'timeupdate') => {
        audio.currentTime = value;
        audio.dispatchEvent(new window.Event(type));
        return observer.takeRecords().map(record => record.attributeName).sort();
    };
    assert.deepEqual(tick(30.05), [], 'unchanged rounded values must not rewrite ARIA');
    assert.equal(time.innerText, '0:30 / 2:00');
    assert.deepEqual(tick(31), ['aria-valuenow', 'aria-valuetext']);
    assert.equal(time.innerText, '0:31 / 2:00');
    audio.duration = Infinity;
    assert.deepEqual(tick(31, 'durationchange'), ['aria-disabled', 'aria-valuenow', 'aria-valuetext', 'tabindex']);
    assert.deepEqual(tick(31.1), [], 'unavailable progress keeps the same accessible state');
    observer.disconnect();
});

test('paused audio reflects corrected duration without waiting for playback', async t => {
    const window = await page(t, '<audio controls></audio>', window => {
        Object.defineProperty(window.document.querySelector('audio'), 'duration', { value: NaN, writable: true });
    });
    const { document } = window;
    const audio = document.querySelector('audio');
    const time = document.querySelector('.zen-audio-time');
    const slider = document.querySelector('.zen-audio-progress-container');
    assert.equal(slider.tabIndex, -1);
    assert.equal(slider.getAttribute('aria-disabled'), 'true');
    audio.duration = 120;
    audio.dispatchEvent(new window.Event('loadedmetadata'));
    assert.equal(time.innerText, '0:00 / 2:00', 'positive control reaches the existing metadata handler');
    assert.equal(slider.tabIndex, 0);
    assert.equal(slider.hasAttribute('aria-disabled'), false);
    assert.equal(slider.getAttribute('aria-valuetext'), '0:00 / 2:00');
    audio.duration = 180;
    audio.dispatchEvent(new window.Event('durationchange'));
    assert.equal(time.innerText, '0:00 / 3:00', 'a paused player must not keep the old duration');
    slider.focus();
    assert.equal(document.activeElement, slider);
    audio.duration = Infinity;
    audio.dispatchEvent(new window.Event('durationchange'));
    assert.equal(time.innerText, '0:00 / --:--', 'live or unavailable duration must replace an obsolete finite duration');
    assert.equal(slider.tabIndex, -1);
    assert.equal(slider.getAttribute('aria-valuetext'), '音频暂不可定位');
    assert.equal(document.activeElement, document.querySelector('.zen-audio-btn'));
});

test('short audio supports incremental keyboard seeks and ignores a zero-width seek track', async t => {
    const window = await page(t, '<audio controls></audio>', w => {
        Object.defineProperty(w.document.querySelector('audio'), 'duration', { value: 2 });
    });
    const audio = window.document.querySelector('audio');
    const slider = window.document.querySelector('[role="slider"]');
    const press = key => slider.dispatchEvent(new window.KeyboardEvent('keydown', { key, cancelable: true }));
    assert.equal(press('End'), false);
    assert.equal(audio.currentTime, 2);
    assert.equal(press('Home'), false);
    assert.equal(audio.currentTime, 0);
    assert.equal(press('ArrowRight'), false);
    assert.ok(audio.currentTime > 0 && audio.currentTime < 2, 'one arrow key must not skip the entire clip');
    const seek = audio.currentTime;
    slider.getBoundingClientRect = () => ({ left: 10, width: 0 });
    slider.dispatchEvent(new window.MouseEvent('click', { clientX: 11 }));
    assert.equal(audio.currentTime, seek, 'a track without a usable width cannot seek');
    assert.equal(press('ArrowLeft'), false);
    assert.equal(audio.currentTime, 0);
});

for (const activation of ['click', 'touchstart']) test(`successful native cancel restores reply focus after ${activation}`, async t => {
    const window = await page(t, `<section id="comments"><a class="comment-reply-link" data-commentid="42" href="?replytocom=42">Reply</a>
        <a id="cancel-comment-reply-link" href="#respond">Cancel</a><input type="hidden" id="comment_parent" value="0"></section>`, w => {
        const doc = w.document, parent = doc.getElementById('comment_parent');
        const reply = doc.querySelector('.comment-reply-link'), cancel = doc.getElementById('cancel-comment-reply-link');
        reply.addEventListener(activation, event => { parent.value = '42'; event.preventDefault(); });
        cancel.addEventListener(activation, event => { if (parent.value !== '0') { parent.value = '0'; event.preventDefault(); } });
    });
    const doc = window.document, reply = doc.querySelector('.comment-reply-link'), cancel = doc.getElementById('cancel-comment-reply-link');
    const activate = element => element.dispatchEvent(new window.Event(activation, { bubbles: true, cancelable: true }));
    assert.equal(activate(reply), false);
    cancel.focus();
    assert.equal(activate(cancel), false);
    assert.equal(doc.getElementById('comment_parent').value, '0');
    assert.equal(doc.activeElement, reply);
});

for (const [label, defaultMode, storedMode, blocked, expectedMode, expectedDark] of [
    ['default light', 'light', null, false, 'light', false],
    ['default dark', 'dark', null, false, 'dark', true],
    ['system auto', 'auto', null, false, 'auto', true],
    ['stored light overrides auto', 'auto', 'light', false, 'light', false],
    ['stored dark overrides light', 'light', 'dark', false, 'dark', true],
    ['stored auto overrides light', 'light', 'auto', false, 'auto', true],
    ['invalid stored value', 'dark', 'invalid', false, 'dark', true],
    ['blocked storage', 'light', null, true, 'light', false],
]) {
    test(`theme first-paint and main initialization agree: ${label}`, async t => {
        const window = await page(t, '<button id="theme-toggle" hidden><i></i><span data-theme-toggle-label></span></button>', window => {
            window.zenSettings = { theme_mode_default: defaultMode };
            window.matchMedia = query => ({ matches: query === '(prefers-color-scheme: dark)', addEventListener() {} });
            if (storedMode !== null) window.localStorage.setItem('zen-theme-mode', storedMode);
            if (blocked) Object.defineProperty(window, 'localStorage', { get() { throw new window.DOMException('Denied', 'SecurityError'); } });
            // Supply only the PHP option boundary; execute the shipped first-paint script unchanged.
            window.eval(firstPaint.replace(/<\?php[\s\S]*?\?>/, defaultMode));
            assert.equal(window.document.documentElement.dataset.themeMode, expectedMode);
            assert.equal(window.document.documentElement.classList.contains('dark'), expectedDark);
        });
        const html = window.document.documentElement;
        assert.equal(html.dataset.themeMode, expectedMode);
        assert.equal(html.classList.contains('dark'), expectedDark);
        assert.equal(html.style.colorScheme, expectedDark ? 'dark' : 'light');
        assert.equal(window.document.getElementById('theme-toggle').hidden, false);
        if (blocked) {
            window.document.getElementById('theme-toggle').click();
            assert.equal(html.dataset.themeMode, 'dark', 'storage failure must not disable the current page toggle');
        }
    });
}

test('theme cycle persists and system changes only affect auto mode', async t => {
    let systemChanged;
    const scheme = { matches: false, addEventListener(type, listener) { systemChanged = listener; } };
    const window = await page(t, '<button id="theme-toggle"><i></i><span data-theme-toggle-label></span></button>', window => {
        window.matchMedia = query => query === '(prefers-color-scheme: dark)' ? scheme : { matches: false };
    });
    const html = window.document.documentElement;
    const toggle = window.document.getElementById('theme-toggle');
    for (const mode of ['light', 'dark', 'auto']) {
        toggle.click();
        assert.equal(html.dataset.themeMode, mode);
        assert.equal(window.localStorage.getItem('zen-theme-mode'), mode);
    }
    scheme.matches = true; systemChanged();
    assert.equal(html.classList.contains('dark'), true);
    toggle.click();
    assert.equal(html.dataset.themeMode, 'light');
    systemChanged();
    assert.equal(html.classList.contains('dark'), false, 'system changes must not override an explicit preference');
});

test('restoring a frozen page picks up preferences changed during navigation', async t => {
    const w = await page(t, '<button id="theme-toggle"></button>');
    w.localStorage.setItem('zen-theme-mode', 'dark');
    w.dispatchEvent(new w.PageTransitionEvent('pageshow', { persisted: true }));
    assert.equal(w.document.documentElement.dataset.themeMode, 'dark');
    w.localStorage.clear();
    w.dispatchEvent(new w.PageTransitionEvent('pageshow', { persisted: true }));
    assert.equal(w.document.documentElement.dataset.themeMode, 'auto');
});

test('theme changes in another tab update this page without another write', async t => {
    const w = await page(t, '<button id="theme-toggle"></button>');
    const sync = (key, newValue) => w.dispatchEvent(new w.StorageEvent('storage', { key, newValue, storageArea: w.localStorage }));
    sync('zen-theme-mode', 'dark');
    assert.ok(w.document.documentElement.classList.contains('dark'));
    sync('unrelated', 'light');
    assert.equal(w.document.documentElement.dataset.themeMode, 'dark');
    assert.equal(w.localStorage.getItem('zen-theme-mode'), null);
    w.dispatchEvent(new w.StorageEvent('storage', { key: 'zen-theme-mode', newValue: 'light', storageArea: w.sessionStorage }));
    assert.equal(w.document.documentElement.dataset.themeMode, 'dark');
    sync(null, null);
    assert.equal(w.document.documentElement.dataset.themeMode, 'auto');
    sync('zen-theme-mode', 'dark');
    sync('zen-theme-mode', 'invalid');
    assert.equal(w.document.documentElement.dataset.themeMode, 'auto');
    sync('zen-theme-mode', 'dark');
    sync('zen-theme-mode', null);
    assert.equal(w.document.documentElement.dataset.themeMode, 'auto');
});
