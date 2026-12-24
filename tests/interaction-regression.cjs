// Run after loading the shared NODE_PATH; see tests/README.md.
// node --test tests/interaction-regression.cjs
// Executes shipped frontend scripts in jsdom; no browser, network or WordPress writes.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const main = readFileSync(join(__dirname, '..', 'theme', 'zen', 'js/main.js'), 'utf8');

async function countPage(t, html, prepare = () => {}) {
    const dom = new JSDOM('<!doctype html>' + html, {
        url: 'https://zen.test/article/', runScripts: 'outside-only',
    });
    const { window } = dom;
    const { document } = window;
    t.after(() => window.close());
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    window.zenReadingCount = { ajax_url: 'https://zen.test/wp-admin/admin-ajax.php', enabled: 1 };
    prepare(window);
    const script = join(__dirname, '..', 'theme', 'zen', 'js/reading-count.js');
    window.eval(readFileSync(script, 'utf8'));
    return { window, document };
}

const countMarkup = '<span class="zen-meta-field">浏览次数 <span id="zen-reading-count" data-post-id="42">7</span></span>';

test('reading count replaces a cached value only after a successful AJAX response', async t => {
    const requests = [];
    let respond;
    const { window, document } = await countPage(t, countMarkup, window => {
        window.fetch = (url, options) => {
            requests.push({ url, options });
            return new Promise(resolve => { respond = resolve; });
        };
    });
    const count = document.getElementById('zen-reading-count');
    assert.equal(count.textContent, '7', 'cached count remains while the request is pending');
    assert.equal(requests.length, 1, 'late/deferred execution sends one request');
    const { url, options } = requests[0];
    assert.equal(url, 'https://zen.test/wp-admin/admin-ajax.php');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'same-origin');
    assert.ok(options.body instanceof window.URLSearchParams);
    assert.deepEqual([...options.body.entries()], [['action', 'zen_post_view'], ['post_id', '42']]);
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    assert.equal(requests.length, 1, 'another ready event never counts twice');
    respond({ ok: true, json: async () => ({ success: true, data: { count: 1234 } }) });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(count.textContent, '1234', 'replace, never increment the stale cached value');
    assert.ok(count.parentElement.textContent.startsWith('浏览次数 '));
});

test('reading count keeps the cached value when AJAX fails', async t => {
    const { document } = await countPage(t, countMarkup, window => {
        window.fetch = async () => { throw new Error('offline'); };
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.getElementById('zen-reading-count').textContent, '7');
});

test('reading count accepts a numeric server count', async t => {
    const { document } = await countPage(t, countMarkup, window => {
        window.fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { count: 0 } }) });
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.getElementById('zen-reading-count').textContent, '0');
});

test('reading count displays the server-formatted count as text', async t => {
    const { document } = await countPage(t, countMarkup, window => {
        window.fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { count: '1,234' } }) });
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.getElementById('zen-reading-count').textContent, '1,234');
});

for (const [label, response] of [
    ['HTTP failure', { ok: false, json: async () => ({ success: true, data: { count: 100 } }) }],
    ['rejected action', { ok: true, json: async () => ({ success: false, data: { count: 100 } }) }],
    ['invalid JSON', { ok: true, json: async () => { throw new SyntaxError('Invalid JSON'); } }],
    ['missing count', { ok: true, json: async () => ({ success: true, data: {} }) }],
    ...[-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, {}, []].map(count => [
        `invalid count ${JSON.stringify(count)} (${typeof count})`,
        { ok: true, json: async () => ({ success: true, data: { count } }) },
    ]),
    ['empty formatted count', { ok: true, json: async () => ({ success: true, data: { count: '' } }) }],
]) {
    test(`reading count keeps the cached value for ${label}`, async t => {
        const { document } = await countPage(t, countMarkup, window => {
            window.fetch = async () => response;
        });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(document.getElementById('zen-reading-count').textContent, '7');
    });
}

for (const [label, html, enabled] of [
    ['non-article page', '<main>Page without a count</main>', 1],
    ['disabled counter', countMarkup, 0],
    ['localized disabled counter', countMarkup, '0'],
    ...['', '0', '-1', '42junk', '4.2', ' 42', '042'].map(id => [
        `invalid post ID ${JSON.stringify(id)}`, countMarkup.replace('data-post-id="42"', `data-post-id="${id}"`), 1,
    ]),
]) {
    test(`reading count does not request for ${label}`, async t => {
        let requests = 0;
        await countPage(t, html, window => {
            window.zenReadingCount.enabled = enabled;
            window.fetch = () => { ++requests; };
        });
        assert.equal(requests, 0);
    });
}

test('reading count accepts the localized enabled flag and waits once for DOM ready', async t => {
    let requests = 0;
    const { window, document } = await countPage(t, countMarkup, window => {
        window.zenReadingCount.enabled = '1';
        Object.defineProperty(window.document, 'readyState', { value: 'loading' });
        window.fetch = async () => {
            ++requests;
            return { ok: true, json: async () => ({ success: true, data: { count: 0 } }) };
        };
    });
    assert.equal(requests, 0);
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    assert.equal(requests, 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.getElementById('zen-reading-count').textContent, '0');
});

test('reading count waits for a prerendered article to be activated', async t => {
    let requests = 0;
    let prerendering = true;
    const { window, document } = await countPage(t, countMarkup, window => {
        Object.defineProperty(window.document, 'prerendering', { get: () => prerendering });
        window.fetch = async () => {
            ++requests;
            return { ok: true, json: async () => ({ success: true, data: { count: '8' } }) };
        };
    });
    const count = document.getElementById('zen-reading-count');
    assert.equal(requests, 0, 'speculation alone is not a visit');
    assert.equal(count.textContent, '7', 'prerender retains the server-rendered count');

    prerendering = false;
    document.dispatchEvent(new window.Event('prerenderingchange'));
    document.dispatchEvent(new window.Event('prerenderingchange'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests, 1, 'activation sends the same single request as an ordinary load');
    assert.equal(count.textContent, '8');
});

async function page(t, html, prepare = () => {}) {
    const dom = new JSDOM('<!doctype html>' + html, {
        url: 'https://zen.test/', runScripts: 'outside-only', pretendToBeVisual: true,
    });
    const { window } = dom;
    const { document } = window;
    t.after(() => window.close());
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    const errors = [];
    window.addEventListener('error', event => errors.push(event.error));
    t.after(() => assert.deepEqual(errors, [], 'no runtime errors'));
    window.zenSettings = { search_shortcut: 1 };
    // Flush animation/focus timers explicitly without wall-clock races.
    const timers = new Map();
    let nextTimer = 0;
    window.setTimeout = callback => { timers.set(++nextTimer, callback); return nextTimer; };
    window.clearTimeout = id => timers.delete(id);
    window.requestAnimationFrame = callback => window.setTimeout(callback);
    const flush = () => {
        const callbacks = [...timers.values()];
        timers.clear();
        callbacks.forEach(callback => callback());
    };
    const observers = [];
    window.IntersectionObserver = class {
        constructor(callback, options) {
            this.callback = callback;
            this.options = options;
            this.targets = [];
            observers.push(this);
        }
        observe(target) { this.targets.push(target); }
    };
    window.matchMedia = () => ({ matches: false, addEventListener() {} });
    // jsdom has no rendered boxes; model layout only for native focusable controls.
    // Individual geometry/visibility cases below can override this boundary before boot.
    window.HTMLElement.prototype.getClientRects = function () {
        if (!this.matches('button, a[href], input, select, textarea, [tabindex]')) return [];
        for (let node = this; node; node = node.parentElement) {
            if (node.hidden || window.getComputedStyle(node).display === 'none') return [];
        }
        return [new window.DOMRect(0, 0, 100, 30)];
    };
    prepare(window);
    window.eval(main);
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    const press = (key, options = {}) => document.activeElement.dispatchEvent(
        new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    );
    return { window, document, observers, flush, press };
}

test('TOC skips intentionally hidden sections but keeps collapsed appendix headings and existing anchors', async t => {
    const { document } = await page(t, `<button id="header-toc-btn" hidden>目录</button><nav id="toc-nav"></nav>
        <article id="post-content"><div hidden><h2 id="section-0">草稿</h2></div>
            <h2>正文</h2><div aria-hidden="true"><h2>辅助内容</h2></div>
            <h2 id="shared">先出现的正文</h2><h2 id="shared" hidden>重复草稿</h2>
            <details><summary>附录</summary><h3 id="appendix">附录一</h3></details></article>`);
    const links = [...document.querySelectorAll('#toc-nav a')];
    assert.deepEqual(links.map(link => link.textContent), ['正文', '先出现的正文', '附录一']);
    assert.equal(links[0].hash, '#section-1', 'filtering a heading must not shift generated links that readers may have shared');
    assert.equal(document.querySelector('[hidden] h2').id, 'section-0');
    assert.equal(document.querySelector('[aria-hidden="true"] h2').id, 'section-2');
    assert.equal(document.getElementById('shared').textContent, '先出现的正文');
    assert.equal(links[1].hash, '#shared');
    assert.equal(links[2].hash, '#appendix');
    assert.equal(document.querySelector('details').open, false);
});

test('all-hidden headings keep their generated anchors without enabling an empty TOC', async t => {
    const { document } = await page(t, `<button id="header-toc-btn" hidden>目录</button><nav id="toc-nav"></nav>
        <article id="post-content"><h2 hidden>Hidden</h2></article>`);
    assert.ok(document.getElementById('section-0'));
    assert.equal(document.querySelector('#toc-nav').children.length, 0);
    assert.equal(document.getElementById('header-toc-btn').hidden, true);
});

function archiveMarkup(count) {
    return `<div id="zen-archive-years">${Array.from({ length: count }, (_, index) => `
        <details class="zen-archive-group" open><summary class="zen-archive-year-head"><h2 class="zen-archive-year">${2026 - index}</h2></summary>
            <section class="zen-archive-month"><h3>10 月</h3><a href="/post/${index}">文章</a></section>
        </details>`).join('')}</div>
        ${count > 2 ? '<button type="button" class="zen-archive-more" hidden aria-controls="zen-archive-years" data-zen-directory-batch="2">查看更早年份</button>' : ''}`;
}

test('late directory enhancement keeps the batch containing the focused link', async t => {
    const { document } = await page(t, archiveMarkup(6), w => w.document.querySelectorAll('.zen-archive-group a')[2].focus());
    assert.equal(document.querySelectorAll('.zen-archive-group:not([hidden])').length, 4);
    assert.equal(document.activeElement, document.querySelectorAll('.zen-archive-group a')[2]);
    document.querySelector('.zen-archive-more').click();
    assert.equal(document.querySelectorAll('.zen-archive-group[hidden]').length, 0);
});

test('archive year disclosure reveals two at a time and keeps focus on newly revealed content', async t => {
    const { document } = await page(t, archiveMarkup(11));
    const years = [...document.querySelectorAll('.zen-archive-group')];
    const more = document.querySelector('.zen-archive-more');
    const visible = () => years.filter(year => !year.hidden).length;
    assert.equal(visible(), 2);
    assert.equal(more.hidden, false);
    assert.ok(years.every(year => year.open), 'every year starts expanded');
    years[0].open = false;
    const yearStates = years.map(year => year.open);
    for (const [expected, first] of [[4, 2], [6, 4], [8, 6], [10, 8], [11, 10]]) {
        more.focus();
        more.click();
        assert.equal(visible(), expected);
        assert.equal(document.activeElement, years[first].querySelector('summary'));
        assert.equal(more.hidden, expected === 11);
    }
    assert.deepEqual(years.map(year => year.open), yearStates, 'revealing years does not change existing year expansion');
    assert.equal(document.querySelectorAll('#zen-archive-years a').length, 11, 'all article links stay in the DOM');
});

for (const count of [0, 1, 2]) {
    test(`archive year disclosure leaves a short ${count}-year index fully available`, async t => {
        const { document } = await page(t, archiveMarkup(count));
        assert.equal(document.querySelectorAll('.zen-archive-group[hidden]').length, 0);
        assert.equal(document.querySelector('.zen-archive-more'), null);
    });
}

for (const kind of ['tags', 'links']) {
    test(`${kind} reveals twenty entries at a time and focuses the first added link`, async t => {
        const id = `zen-${kind}-entries`;
        const rows = Array.from({ length: 43 }, (_, i) => `<li><a href="/entry/${i}">${i}</a></li>`).join('');
        const { document } = await page(t, `<ul id="${id}">${rows}</ul>
            <button type="button" class="zen-directory-more" aria-controls="${id}" data-zen-directory-batch="20" hidden>查看更多</button>`);
        const list = document.getElementById(id);
        const more = document.querySelector('.zen-directory-more');
        const visible = () => [...list.children].filter(item => !item.hidden).map(item => Number(item.textContent));
        assert.deepEqual(visible(), Array.from({ length: 20 }, (_, i) => i));
        assert.equal(more.hidden, false);
        for (const [first, total] of [[20, 40], [40, 43]]) {
            more.focus();
            more.click();
            assert.deepEqual(visible(), Array.from({ length: total }, (_, i) => i));
            assert.equal(document.activeElement, list.children[first].querySelector('a'));
            assert.equal(more.hidden, total === 43);
        }
        more.click();
        assert.equal(visible().length, 43);
        assert.equal(document.activeElement, list.children[40].querySelector('a'));
    });
}

test('notes reveals twenty whole threads per click and keeps comment permalinks reachable', async t => {
    const threads = Array.from({ length: 43 }, (_, i) => `
        <li id="comment-${i}"><article id="div-comment-${i}">留言 ${i}</article>
        <ol><li id="comment-${100 + i}"><article id="div-comment-${100 + i}">回复 ${i}</article></li></ol></li>`).join('');
    const scrolledTo = [];
    const { document, window } = await page(t, `<ol id="zen-notes-entries">${threads}</ol>
        <button type="button" aria-controls="zen-notes-entries" data-zen-directory-batch="20" hidden>查看更早留言</button>`, window => {
        window.HTMLElement.prototype.scrollIntoView = function () { scrolledTo.push(this.id); };
    });
    const rows = [...document.getElementById('zen-notes-entries').children];
    const more = document.querySelector('[data-zen-directory-batch]');
    const shown = () => rows.filter(row => !row.hidden).length;
    assert.equal(shown(), 20);
    more.click();
    assert.equal(shown(), 40);
    assert.equal(document.activeElement, rows[20]);
    assert.equal(rows[20].querySelector('#comment-120').closest('[hidden]'), null);
    window.location.hash = 'comment-142';
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    assert.equal(shown(), 43);
    assert.equal(document.getElementById('comment-142').closest('[hidden]'), null);
    assert.equal(more.hidden, true);
    assert.deepEqual(scrolledTo, ['comment-142']);
});

// jsdom has no layout/scroll engine: double only rail geometry and native scrolling.
// Focus, focusin/out, shipped click handlers and hidden state remain real DOM behavior.
async function categoryPage(t, direction) {
    const sign = direction === 'rtl' ? -1 : 1;
    const scrolls = [];
    const writes = [];
    const focusOptions = [];
    const context = await page(t, `
        <button id="outside">Outside</button>
        <nav class="zen-category-nav">
            <button class="zen-category-prev" hidden>Previous</button>
            <div class="zen-category-track" style="direction: ${direction}">
                ${Array.from({ length: 6 }, (_, index) => `<a href="/category/${index}">Category ${index}</a>`).join('')}
            </div>
            <button class="zen-category-next" hidden>Next</button>
        </nav>`, window => {
        const { document } = window;
        const track = document.querySelector('.zen-category-track');
        let offset = 0;
        Object.defineProperties(track, {
            clientWidth: { value: 200 },
            scrollWidth: { get: () => 580 + (track.parentElement.classList.contains('has-overflow') ? 32 : 0) },
            scrollLeft: {
                get: () => sign * offset,
                set: value => {
                    offset = Math.min(track.scrollWidth - track.clientWidth, Math.max(0, sign * value));
                    writes.push(sign * offset);
                },
            },
        });
        track.getBoundingClientRect = () => new window.DOMRect(100, 0, 200, 44);
        track.scrollBy = options => {
            scrolls.push(options);
            track.scrollLeft += options.left;
            track.dispatchEvent(new window.Event('scroll'));
        };
        [...track.querySelectorAll('a')].forEach((link, index) => {
            link.getBoundingClientRect = () => new window.DOMRect(
                sign === 1 ? 100 + index * 100 - offset : 220 - index * 100 + offset, 0, 80, 44);
            const focus = link.focus.bind(link);
            link.focus = options => { focusOptions.push(options?.preventScroll); focus(options); };
        });
    });
    const { document } = context;
    return {
        ...context, sign, scrolls, writes, focusOptions,
        track: document.querySelector('.zen-category-track'),
        prev: document.querySelector('.zen-category-prev'),
        next: document.querySelector('.zen-category-next'),
        links: [...document.querySelectorAll('.zen-category-track a')],
    };
}

for (const direction of ['ltr', 'rtl']) {
    for (const edge of ['next', 'prev']) {
        test(`category rail ${direction} transfers focus before hiding the active ${edge} edge button`, async t => {
            const { window, document, track, prev, next, links, sign, writes, scrolls, focusOptions } = await categoryPage(t, direction);
            const button = edge === 'next' ? next : prev;
            if (edge === 'prev') {
                track.scrollLeft = sign * (track.scrollWidth - track.clientWidth);
                track.dispatchEvent(new window.Event('scroll'));
                writes.length = 0;
            }
            assert.equal(button.hidden, false, 'the active arrow is initially available');
            button.focus();
            for (let steps = 0; !button.hidden && steps < 10; ++steps) {
                assert.equal(document.activeElement, button, 'focus stays on the arrow before reaching its edge');
                button.click(); // Native button activation uses this click handler for Enter/Space too.
            }
            const reached = edge === 'next' ? links.at(-1) : links[0];
            assert.equal(button.hidden, true, 'edge arrows still disappear');
            assert.equal(document.activeElement, reached, 'focus must continue from the reached category, not a hidden arrow');
            assert.deepEqual(focusOptions, [true], 'edge focus must not request native scrolling');
            assert.equal(writes.length, scrolls.length, 'focusin must not recenter the reached link');
            assert.equal(sign * track.scrollLeft, edge === 'next' ? track.scrollWidth - track.clientWidth : 0);
            const bounds = track.getBoundingClientRect();
            const rect = reached.getBoundingClientRect();
            assert.ok(rect.left >= bounds.left && rect.right <= bounds.right, 'the new focus target is visible');
            assert.equal(reached.hasAttribute('data-zen-pointer-focus'), false, 'keyboard edge focus retains its cue');
        });
    }

    test(`category rail ${direction} preserves unfocused edge hiding and ordinary link reveal`, async t => {
        const { window, document, track, prev, next, links, sign } = await categoryPage(t, direction);
        const outside = document.getElementById('outside');
        outside.focus();
        for (const button of [next, prev]) {
            for (let steps = 0; !button.hidden && steps < 10; ++steps) {
                button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }));
            }
            assert.equal(button.hidden, true);
            assert.equal(document.activeElement, outside, 'scrolling must not steal unrelated focus');
        }
        links.at(-1).focus();
        assert.equal(document.activeElement, links.at(-1));
        assert.ok(sign * track.scrollLeft > 0, 'normal focusin still reveals an offscreen link');
    });
}

for (const direction of ['ltr', 'rtl']) {
    for (const activity of ['current', 'focused', 'scrolled']) {
        test(`category rail ${direction} respects ${activity} browsing when webfont metrics settle`, async t => {
            const sign = direction === 'rtl' ? -1 : 1;
            let metrics = 40;
            let ready;
            let offset = 0;
            const { document } = await page(t, `
                <nav class="zen-category-nav"><button class="zen-category-prev" hidden>Previous</button>
                    <div class="zen-category-track" style="direction:${direction}">
                        ${Array.from({ length: 6 }, (_, index) => `<a href="#category-${index}"${index === 4 ? ' aria-current="page"' : ''}>Category ${index}</a>`).join('')}
                    </div><button class="zen-category-next" hidden>Next</button></nav>`, window => {
                Object.defineProperty(window.document, 'fonts', { value: { ready: new Promise(resolve => { ready = resolve; }) } });
                const track = window.document.querySelector('.zen-category-track');
                Object.defineProperties(track, {
                    clientWidth: { value: 200 },
                    scrollWidth: { get: () => metrics * 6 + (track.parentElement.classList.contains('has-overflow') ? 32 : 0) },
                    scrollLeft: {
                        get: () => sign * offset,
                        set: value => { offset = Math.min(track.scrollWidth - 200, Math.max(0, sign * value)); },
                    },
                });
                track.getBoundingClientRect = () => new window.DOMRect(100, 0, 200, 44);
                [...track.querySelectorAll('a')].forEach((link, index) => {
                    link.getBoundingClientRect = () => new window.DOMRect(
                        direction === 'ltr' ? 100 + index * metrics - offset : 300 - (index + 1) * metrics + offset,
                        0, metrics, 44);
                });
            });
            const track = document.querySelector('.zen-category-track');
            const current = track.querySelector('[aria-current]');
            const target = activity === 'focused' ? track.querySelectorAll('a')[3] : current;
            const visible = () => {
                const bounds = track.getBoundingClientRect();
                const rect = target.getBoundingClientRect();
                return rect.left >= bounds.left && rect.right <= bounds.right;
            };
            assert.equal(visible(), true, 'the initial fallback-font layout reveals the selected category');
            if (activity === 'focused') target.focus();
            if (activity === 'scrolled') track.scrollLeft = 0;
            const previousOffset = track.scrollLeft;
            metrics = 100;
            assert.equal(visible(), false, 'webfont width changes can move the selected or focused link outside the scrollport');
            ready();
            await new Promise(resolve => setImmediate(resolve));
            if (activity === 'scrolled') {
                assert.equal(track.scrollLeft, previousOffset, 'font-ready must not reset an intentionally scrolled rail');
                assert.equal(document.querySelector('.zen-category-prev').hidden, true);
            } else {
                assert.equal(visible(), true, 'font-ready reveals the selected or focused link, not just the edge arrows');
                assert.equal(document.querySelector('.zen-category-prev').hidden, false);
            }
            assert.equal(document.querySelector('.zen-category-next').hidden, false);
            assert.equal(document.activeElement, activity === 'focused' ? target : document.body, 'layout correction never steals keyboard focus');
        });
    }
}

test('global keyboard handling registers one document listener', async t => {
    let listeners = 0;
    const { document, press, flush } = await page(t, searchMarkup, window => {
        const add = window.document.addEventListener.bind(window.document);
        window.document.addEventListener = (type, ...args) => {
            if (type === 'keydown') ++listeners;
            return add(type, ...args);
        };
    });
    assert.equal(listeners, 1);
    document.getElementById('outside').focus();
    press('k', { ctrlKey: true }); flush();
    assert.equal(document.getElementById('search-modal').classList.contains('hidden'), false);
    press('Escape'); flush();
    assert.equal(document.getElementById('search-modal').classList.contains('hidden'), true);
});

const searchMarkup = `
    <header>
        <button id="search-toggle" aria-expanded="false" hidden>Search</button>
    </header>
    <main><button id="outside">Outside</button></main>
    <div id="search-modal">
        <button id="search-close" hidden>Close</button><input id="search-input"><button>Submit</button>
    </div>`;

test('bound search opens a dialog and restores its trigger on close', async t => {
    const { document, flush } = await page(t, searchMarkup);
    const search = document.getElementById('search-modal');
    const toggle = document.getElementById('search-toggle');
    assert.equal(toggle.hidden, false);
    assert.ok(search.classList.contains('hidden'));
    assert.equal(search.getAttribute('role'), 'dialog');
    assert.equal(search.getAttribute('aria-modal'), 'true');
    toggle.focus();
    toggle.click();
    flush();
    assert.equal(document.activeElement.id, 'search-input');
    document.getElementById('search-close').click();
    flush();
    assert.equal(document.activeElement, toggle);
    assert.equal(toggle.closest('[inert], [aria-hidden="true"]'), null);
});

test('search shortcut preserves focus on the page', async t => {
    const { document, press, flush } = await page(t, searchMarkup);
    const outside = document.getElementById('outside');
    outside.focus();
    press('k', { ctrlKey: true });
    flush();
    assert.equal(document.activeElement.id, 'search-input');
    press('k', { ctrlKey: true });
    flush();
    assert.equal(document.activeElement, outside);
});

test('the localized disabled shortcut leaves the browser default alone', async t => {
    const { document, press } = await page(t, searchMarkup, window => {
        window.zenSettings.search_shortcut = '0';
    });
    assert.equal(press('k', { ctrlKey: true }), true);
    assert.ok(document.getElementById('search-modal').classList.contains('hidden'));
    document.getElementById('search-toggle').click();
    assert.equal(document.getElementById('search-toggle').getAttribute('aria-expanded'), 'true');
});

test('search shortcut does not interrupt the active Core image lightbox', async t => {
    const { document, press } = await page(t, `${searchMarkup}
        <div class="wp-lightbox-overlay active" role="dialog" aria-modal="true"><button id="core-close">Close</button></div>`);
    document.getElementById('core-close').focus();
    assert.equal(press('k', { ctrlKey: true }), true);
    assert.ok(document.getElementById('search-modal').classList.contains('hidden'));
    document.querySelector('.wp-lightbox-overlay').classList.remove('active');
    document.getElementById('outside').focus();
    assert.equal(press('k', { ctrlKey: true }), false);
    assert.equal(document.activeElement.id, 'search-input');
});

test('search focuses immediately and traps Tab around usable controls only', async t => {
    const { document, press } = await page(t, searchMarkup.replace('<button>Submit</button>',
        '<fieldset disabled><button>Unavailable</button></fieldset><button id="submit">Submit</button><div hidden><button>Hidden</button></div>'));
    const toggle = document.getElementById('search-toggle');
    toggle.focus(); toggle.click();
    assert.equal(document.activeElement.id, 'search-input');
    document.getElementById('submit').focus();
    assert.equal(press('Tab'), false);
    assert.equal(document.activeElement.id, 'search-close');
    assert.equal(press('Tab', { shiftKey: true }), false);
    assert.equal(document.activeElement.id, 'submit');
});

for (const nativeVisibility of [true, false]) {
    test(`modal Tab ignores CSS-hidden controls with checkVisibility ${nativeVisibility ? 'available' : 'unavailable'}`, async t => {
        const { window, document, press } = await page(t, `<style>
            .css-hidden { display: none; } .css-invisible { visibility: hidden; }
        </style>${searchMarkup.replace('<button id="search-close"',
            '<div class="css-hidden"><button id="css-first">Hidden first</button></div><button id="search-close"')
            .replace('<button>Submit</button>', '<button id="visible-submit">Submit</button><button id="css-last" class="css-invisible">Hidden last</button>')}`, window => {
            // jsdom has no layout/checkVisibility; preserve computed CSS and native DOM key/focus delivery.
            const hasBox = element => {
                for (let node = element; node; node = node.parentElement) {
                    if (node.hidden || window.getComputedStyle(node).display === 'none') return false;
                }
                return true;
            };
            for (const element of window.document.querySelectorAll('button, input')) {
                element.getClientRects = () => hasBox(element) ? [new window.DOMRect(0, 0, 100, 30)] : [];
            }
            Object.defineProperty(window.Element.prototype, 'checkVisibility', { configurable: true,
                value: nativeVisibility ? function () {
                    return hasBox(this) && window.getComputedStyle(this).visibility === 'visible';
                } : undefined,
            });
        });
        const toggle = document.getElementById('search-toggle');
        const close = document.getElementById('search-close');
        const submit = document.getElementById('visible-submit');
        toggle.focus(); toggle.click();
        assert.equal(document.activeElement.id, 'search-input', 'normal opening still focuses the input');
        assert.equal(window.getComputedStyle(document.getElementById('css-last')).visibility, 'hidden');
        assert.equal(document.getElementById('css-first').getClientRects().length, 0);
        for (let repeat = 0; repeat < 2; repeat++) {
            close.focus();
            assert.equal(press('Tab', { shiftKey: true }), false, 'first usable control wraps instead of tabbing to a hidden predecessor');
            assert.equal(document.activeElement, submit);
            assert.equal(press('Tab'), false, 'last usable control wraps instead of tabbing to a hidden successor');
            assert.equal(document.activeElement, close);
        }
        assert.equal(press('Escape'), false);
    });
}

for (const owner of ['drawer', 'lightbox']) {
    test(`${owner} modal shares the visible-control Tab fallback and restores focus`, async t => {
        const markup = owner === 'drawer' ? `
            <button id="header-toc-btn">Directory</button><div id="toc-overlay" class="hidden"></div>
            <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button><a id="modal-last" href="#chapter">Chapter</a></aside>` : `
            <article class="entry-content"><img id="plain-image" src="/plain.jpg" alt="Plain"></article>
            <div id="lightbox" class="hidden"><button id="lightbox-close">Close</button><img id="lightbox-img"></div>`;
        const { document, press, flush } = await page(t, markup);
        const trigger = document.getElementById(owner === 'drawer' ? 'header-toc-btn' : 'plain-image');
        const first = document.getElementById(owner === 'drawer' ? 'drawer-toc-close' : 'lightbox-close');
        const last = document.getElementById('modal-last') || first;
        trigger.focus(); trigger.click(); flush();
        assert.equal(document.activeElement, first);
        assert.equal(press('Tab', { shiftKey: true }), false);
        assert.equal(document.activeElement, last);
        assert.equal(press('Tab'), false);
        assert.equal(document.activeElement, first);
        press('Escape'); flush();
        assert.equal(document.activeElement, trigger);
        assert.equal(document.body.style.overflow, '');
    });
}

test('Escape does not steal focus when there is no active modal', async t => {
    const { document, press } = await page(t, searchMarkup);
    const outside = document.getElementById('outside');
    outside.focus();
    assert.equal(press('Escape'), true);
    assert.equal(document.activeElement, outside);
});

test('modal isolation is exclusive and restores existing inline and accessibility state', async t => {
    const { document, press, flush } = await page(t, `<body style="overflow: auto !important">
        ${searchMarkup}
        <section id="existing" inert aria-hidden="false"></section><div id="empty" aria-hidden=""></div>
        <button id="header-toc-btn">Directory</button>
        <div id="toc-overlay" class="hidden opacity-0"></div>
        <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button></aside>
    </body>`);
    const toggle = document.getElementById('search-toggle');
    const drawer = document.getElementById('drawer-toc');
    toggle.focus(); toggle.click(); flush();
    document.getElementById('header-toc-btn').click(); flush();
    assert.equal(document.getElementById('header-toc-btn').getAttribute('aria-expanded'), null);
    assert.ok(drawer.hasAttribute('inert'));
    assert.equal(document.activeElement.id, 'search-input');
    assert.equal(press('Escape'), false);
    flush();
    assert.equal(document.activeElement, toggle);
    assert.equal(document.body.style.overflow, 'auto');
    assert.equal(document.body.style.getPropertyPriority('overflow'), 'important');
    assert.ok(document.getElementById('existing').hasAttribute('inert'));
    assert.equal(document.getElementById('existing').getAttribute('aria-hidden'), 'false');
    assert.equal(document.getElementById('empty').getAttribute('aria-hidden'), '');
});

test('pointer lightbox returns focus to the actual image trigger', async t => {
    const { document, flush, press } = await page(t, `
        <article class="entry-content"><a id="prior" href="/about">About</a><img id="image" src="/photo.jpg"></article>
        <div id="lightbox" class="hidden"><button id="lightbox-close">Close</button><img id="lightbox-img"></div>`);
    document.getElementById('prior').focus();
    document.getElementById('image').click();
    flush(); press('Escape'); flush();
    assert.equal(document.activeElement.id, 'image');
});

test('search Meta+k opens and closes without losing footer link focus', async t => {
    const { document, press, flush } = await page(t, `${searchMarkup}<footer><a href="/about">About</a></footer>`);
    const about = document.querySelector('footer a');
    about.focus();
    press('k', { metaKey: true });
    flush();
    assert.equal(document.activeElement.id, 'search-input');
    press('Escape');
    flush();
    assert.equal(document.activeElement, about);
    assert.equal(document.body.style.overflow, '');
});

test('the header directory trigger exposes its expanded state and regains focus', async t => {
    const { document, flush, press } = await page(t, `
        <header><button id="header-toc-btn" hidden>Directory</button></header>
        <main><nav id="toc-nav"></nav><article id="post-content"><h2>One</h2></article>
        <div id="toc-overlay" class="hidden opacity-0"></div>
        <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button><nav id="drawer-toc-nav"></nav></aside></main>`);
    const header = document.getElementById('header-toc-btn');
    assert.equal(header.hidden, false);
    header.focus(); header.click(); flush();
    assert.equal(document.activeElement.id, 'drawer-toc-close');
    assert.equal(header.getAttribute('aria-expanded'), 'true');
    press('Escape'); flush();
    assert.equal(document.activeElement, header);
    assert.equal(header.getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.style.overflow, '');
});

for (const dismiss of ['Escape', 'close button', 'backdrop']) {
    test(`drawer ${dismiss} before its opening frame does not steal focus after dismissal`, async t => {
        const { document, press, flush } = await page(t, `
            <button id="header-toc-btn">Directory</button>
            <div id="toc-overlay" class="hidden opacity-0"></div>
            <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button></aside>
            <button id="search-toggle">Search</button>
            <div id="search-modal" class="hidden"><button id="search-close">Close</button><input id="search-input"></div>`);
        const trigger = document.getElementById('header-toc-btn');
        const drawer = document.getElementById('drawer-toc');
        const close = document.getElementById('drawer-toc-close');
        const focusCalls = [];
        close.addEventListener('focus', () => focusCalls.push('close'));
        trigger.focus(); trigger.click();
        assert.equal(document.activeElement, close, 'focus enters before the opening frame');
        press('k', { ctrlKey: true });
        assert.equal(document.getElementById('search-modal').classList.contains('hidden'), true, 'drawer continues to block another modal');
        if (dismiss === 'Escape') press('Escape');
        else if (dismiss === 'close button') close.click();
        else document.getElementById('toc-overlay').click();
        flush();
        assert.deepEqual(focusCalls, ['close'], 'no deferred focus occurs during closing');
        assert.equal(document.activeElement, trigger);
        assert.equal(drawer.hasAttribute('inert'), true);
        assert.equal(drawer.classList.contains('translate-x-full'), true, 'cancelled opening frame must not reveal the closed drawer');
        assert.equal(document.getElementById('toc-overlay').classList.contains('opacity-0'), true);
        assert.equal(document.getElementById('toc-overlay').classList.contains('hidden'), true);
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(document.body.style.overflow, '');
        trigger.click(); flush();
        assert.deepEqual(focusCalls, ['close', 'close'], 'a later normal open still focuses its close control');
        assert.equal(document.activeElement, close);
        press('Escape'); flush();
        assert.equal(document.activeElement, trigger);
    });
}

test('desktop resize closes the drawer and reveals the unchanged current section', async t => {
    const { document, window, flush } = await page(t, `
        <button id="header-toc-btn">Directory</button>
        <aside id="toc-container"><nav id="toc-nav"></nav></aside>
        <article id="post-content"><h2>One</h2><h2>Two</h2></article>
        <div id="toc-overlay" class="hidden opacity-0"></div>
        <aside id="drawer-toc" inert><button id="drawer-toc-close">Close</button><nav id="drawer-toc-nav"></nav></aside>`, win => {
        win.document.querySelectorAll('h2').forEach((heading, index) => {
            heading.getClientRects = () => [new win.DOMRect(0, index * 100 - 80, 100, 30)];
        });
    });
    flush();
    const trigger = document.getElementById('header-toc-btn');
    trigger.click(); flush();
    const sidebar = document.getElementById('toc-container');
    const link = sidebar.querySelector('a[aria-current]');
    assert.equal(link.textContent, 'Two');
    sidebar.getClientRects = () => [new window.DOMRect(0, 0, 200, 150)];
    sidebar.getBoundingClientRect = () => sidebar.getClientRects()[0];
    link.getBoundingClientRect = () => new window.DOMRect(0, 250, 100, 20);
    trigger.style.display = 'none';
    window.dispatchEvent(new window.Event('resize')); flush(); flush();
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.ok(sidebar.scrollTop > 0);
    assert.equal(document.activeElement, link);
    assert.ok(document.getElementById('drawer-toc').hasAttribute('inert'));
});

test('drawer dismissal can return focus after its trigger disappears at a wider breakpoint', async t => {
    const { document, press, flush } = await page(t, `${searchMarkup}
        <button id="header-toc-btn">Directory</button>
        <div id="toc-overlay" class="hidden opacity-0"></div>
        <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button></aside>`);
    const trigger = document.getElementById('header-toc-btn');
    trigger.focus(); trigger.click(); flush();
    trigger.focus = () => {}; // A CSS-hidden button cannot take focus in a browser.
    press('Escape'); flush();
    assert.equal(document.activeElement.id, 'search-toggle');
});

test('reopening a closing drawer cancels stale close and focus work', async t => {
    const { document, flush, press } = await page(t, `
        <main><button id="header-toc-btn">Directory</button><button id="outside">Outside</button></main>
        <div id="toc-overlay" class="hidden opacity-0"></div>
        <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button></aside>`);
    const trigger = document.getElementById('header-toc-btn');
    const drawer = document.getElementById('drawer-toc');
    const overlay = document.getElementById('toc-overlay');
    trigger.focus(); trigger.click();
    press('Escape');
    trigger.click(); // Before either the initial rAF or close timer has run.
    flush();
    assert.equal(drawer.hasAttribute('inert'), false);
    assert.equal(drawer.classList.contains('translate-x-full'), false);
    assert.equal(overlay.classList.contains('hidden'), false);
    assert.equal(overlay.classList.contains('opacity-0'), false);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(document.getElementById('outside').closest('[inert]') !== null, true);
    assert.equal(document.activeElement.id, 'drawer-toc-close');
    press('Escape');
    trigger.click(); flush(); // The active element is still the close control while closing.
    assert.equal(document.activeElement.id, 'drawer-toc-close');
    press('Escape'); flush();
    assert.equal(drawer.hasAttribute('inert'), true);
    assert.equal(drawer.classList.contains('translate-x-full'), true);
    assert.equal(overlay.classList.contains('hidden'), true);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(document.getElementById('outside').closest('[inert]'), null);
    assert.equal(document.activeElement, trigger);
    assert.equal(document.body.style.overflow, '');
});

for (const navId of ['toc-nav', 'drawer-toc-nav']) {
    test(`TOC ${navId} navigation transfers focus without changing author tabindex or requesting scroll`, async t => {
        const { document, flush, press } = await page(t, `
            <header><button id="header-toc-btn">Directory</button></header>
            <main><nav id="toc-nav"></nav><article id="post-content">
                <h2 id="chapter">Chapter</h2><a id="after" href="/next">Next control</a>
                <h2 id="author-focus" tabindex="0">Author focus</h2>
            </article></main>
            <div id="toc-overlay" class="hidden opacity-0"></div>
            <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button><nav id="drawer-toc-nav"></nav></aside>`);
        const trigger = document.getElementById('header-toc-btn');
        for (const id of ['chapter', 'author-focus']) {
            if (navId === 'drawer-toc-nav') { trigger.focus(); trigger.click(); flush(); }
            const target = document.getElementById(id);
            const focus = target.focus.bind(target);
            const options = [];
            target.focus = value => { options.push(value); focus(value); };
            const link = document.querySelector(`#${navId} [data-target="${id}"]`);
            link.focus(); link.click(); flush();
            if (navId === 'drawer-toc-nav') flush(); // Finish the close transition.
            assert.equal(document.activeElement, target, 'chapter navigation must not return to the header');
            assert.equal(target.closest('[inert]'), null, 'focus only after modal background is restored');
            assert.deepEqual(options.map(value => value?.preventScroll), [true], 'native anchor alone owns scrolling');
            assert.equal(target.getAttribute('tabindex'), id === 'chapter' ? '-1' : '0');
            document.getElementById('after').focus();
            assert.equal(target.getAttribute('tabindex'), id === 'chapter' ? null : '0', 'only a temporary tabindex is removed');
        }
        // Dismissal is not navigation and must still return to the trigger.
        trigger.focus(); trigger.click(); flush(); press('Escape'); flush();
        assert.equal(document.activeElement, trigger);
    });
}

test('successive drawer TOC activations focus the last native navigation target', async t => {
    const { document, flush } = await page(t, `
        <button id="header-toc-btn">Directory</button>
        <article id="post-content"><h2 id="first">First</h2><h2 id="second">Second</h2></article>
        <div id="toc-overlay" class="hidden opacity-0"></div>
        <aside id="drawer-toc" inert class="translate-x-full"><button id="drawer-toc-close">Close</button><nav id="drawer-toc-nav"></nav></aside>`);
    document.getElementById('header-toc-btn').click(); flush();
    document.querySelector('#drawer-toc-nav [href="#first"]').click();
    document.querySelector('#drawer-toc-nav [href="#second"]').click();
    flush(); flush(); // Both navigation callbacks run before the close transition completes.
    assert.equal(document.activeElement, document.getElementById('second'), 'focus must follow the final selected chapter, not the first click');
    assert.equal(document.getElementById('drawer-toc').hasAttribute('inert'), true);
    assert.equal(document.body.style.overflow, '');
});

test('image maps and custom controls retain their original focus and activation', async t => {
    const { document } = await page(t, `<article class="entry-content">
        <img src="/map.png" usemap="#places"><map name="places"><area href="/place"></map>
        <span role="button" tabindex="0"><img src="/button.png"></span>
        <span role="link" tabindex="0"><img src="/link.png"></span></article>
        <div id="lightbox" class="hidden"><img id="lightbox-img"></div>`);
    for (const image of document.querySelectorAll('article img')) {
        assert.equal(image.hasAttribute('tabindex'), false);
        image.click();
        assert.ok(document.getElementById('lightbox').classList.contains('hidden'));
    }
});

test('Core lightbox images keep native ownership while plain images retain Zen controls', async t => {
    const { window, document, flush } = await page(t, `
        <article class="entry-content">
            <figure class="wp-block-image wp-lightbox-container"><img id="core" src="/core.jpg" alt="Core" tabindex="-1" role="img" aria-label="Native image"><button>Expand</button></figure>
            <figure class="wp-lightbox-container"><img id="core-bare" src="/bare.jpg" alt="Bare"></figure>
            <a href="/linked.jpg"><img id="linked" src="/linked.jpg" alt="Link"></a>
            <img class="emoji" alt="🌱"><img class="wp-smiley" alt=":)">
            <img role="presentation" alt=""><img role="none" alt="">
            <img id="plain" src="/plain.jpg" alt="Plain">
        </article>
        <div id="lightbox" class="hidden"><button id="lightbox-close">Close</button><img id="lightbox-img"></div>`);
    const lightbox = document.getElementById('lightbox');
    const core = document.getElementById('core');
    assert.equal(core.outerHTML, '<img id="core" src="/core.jpg" alt="Core" tabindex="-1" role="img" aria-label="Native image">');
    const bare = document.getElementById('core-bare');
    assert.equal(bare.hasAttribute('tabindex'), false);
    assert.equal(bare.hasAttribute('role'), false);
    assert.equal(bare.hasAttribute('aria-label'), false);
    for (const image of document.querySelectorAll('.entry-content img:not(#plain)')) {
        assert.equal(image.classList.contains('cursor-zoom-in'), false);
        const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
        image.dispatchEvent(click);
        const key = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        image.dispatchEvent(key);
        assert.equal(click.defaultPrevented, false);
        assert.equal(key.defaultPrevented, false);
        assert.equal(lightbox.classList.contains('hidden'), true);
    }
    const plain = document.getElementById('plain');
    assert.equal(plain.getAttribute('tabindex'), '0');
    assert.equal(plain.getAttribute('role'), 'button');
    assert.equal(plain.getAttribute('aria-label'), 'Plain，点击查看大图');
    plain.focus();
    plain.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    flush();
    assert.equal(lightbox.classList.contains('hidden'), false);
    assert.equal(document.activeElement.id, 'lightbox-close');
    assert.equal(document.getElementById('lightbox-img').getAttribute('src'), 'https://zen.test/plain.jpg');
});

for (const owner of ['button', 'summary', 'label']) {
    test(`images inside native ${owner} controls retain their native activation`, async t => {
        const image = '<img id="owned-image" src="/owned.jpg" alt="Native control image">';
        const markup = owner === 'button' ? `<form id="image-form"><button type="submit">${image}</button></form>` :
            owner === 'summary' ? `<details id="image-details"><summary>${image}</summary>Native content</details>` :
                `<label>${image}<input id="image-checkbox" type="checkbox"></label>`;
        const { document, press } = await page(t, `
            <article class="entry-content">${markup}<img id="plain-image" src="/plain.jpg" alt="Plain"></article>
            <div id="lightbox" class="hidden"><button id="lightbox-close">Close</button><img id="lightbox-img"></div>`);
        const owned = document.getElementById('owned-image');
        const lightbox = document.getElementById('lightbox');
        assert.equal(owned.outerHTML, image, 'enhancement must not add a nested focus target or replace native semantics');
        let submissions = 0;
        document.getElementById('image-form')?.addEventListener('submit', event => {
            ++submissions;
            event.preventDefault();
        });
        owned.click();
        assert.equal(lightbox.classList.contains('hidden'), true, 'native image activation must not open a competing dialog');
        if (owner === 'button') assert.equal(submissions, 1, 'image click still activates the submit button');
        else if (owner === 'summary') assert.equal(document.getElementById('image-details').open, true);
        else assert.equal(document.getElementById('image-checkbox').checked, true);
        document.getElementById('plain-image').click();
        assert.equal(lightbox.classList.contains('hidden'), false, 'ordinary images still get the Zen lightbox');
        press('Escape');
        assert.equal(lightbox.classList.contains('hidden'), true);
        assert.equal(document.activeElement.id, 'plain-image');
    });
}

test('lightbox relinquishes image activation when a native control adopts an already enhanced image', async t => {
    const { document } = await page(t, `
        <article class="entry-content"><img id="adopted" src="/owned.jpg"><button id="adopter" type="button"></button></article>
        <div id="lightbox" class="hidden"><button id="lightbox-close">Close</button><img id="lightbox-img"></div>`);
    const image = document.getElementById('adopted');
    document.getElementById('adopter').append(image);
    let canceled;
    document.addEventListener('click', event => { canceled = event.defaultPrevented; });
    image.click();
    assert.equal(canceled, false, 'the new native owner receives an uncanceled click');
    assert.equal(document.getElementById('lightbox').classList.contains('hidden'), true);
});

test('WordPress and MediaElement audio keep native ownership while plain and block audio retain Zen controls', async t => {
    const { document } = await page(t, `
        <audio id="shortcode" class="wp-audio-shortcode" controls preload="none"></audio>
        <div class="mejs-container"><div><audio id="container" controls style="width: 100%"></audio></div></div>
        <div class="mejs-mediaelement"><audio id="mediaelement" controls></audio></div>
        <audio id="uncontrolled" preload="none"></audio>
        <audio id="plain-audio" controls></audio>
        <figure class="wp-block-audio"><audio id="block-audio" controls></audio></figure>`, window => {
        for (const id of ['shortcode', 'container', 'mediaelement', 'uncontrolled']) {
            const audio = window.document.getElementById(id);
            audio.dataset.before = audio.outerHTML;
        }
    });
    for (const id of ['shortcode', 'container', 'mediaelement', 'uncontrolled']) {
        const audio = document.getElementById(id);
        const before = audio.dataset.before;
        delete audio.dataset.before;
        assert.equal(audio.outerHTML, before, id + ' attributes stay untouched');
        assert.equal(audio.nextElementSibling?.classList.contains('zen-audio-player') || false, false, id + ' gets no competing player');
    }
    assert.equal(document.querySelectorAll('.zen-audio-player').length, 2);
    for (const id of ['plain-audio', 'block-audio']) {
        const audio = document.getElementById(id);
        assert.equal(audio.style.display, 'none');
        assert.ok(audio.nextElementSibling.classList.contains('zen-audio-player'));
    }
});

test('muted or zero-volume audio can be unmuted or adjusted in its native player', async t => {
    const { document } = await page(t, `
        <audio id="muted" controls muted src="/audio.wav"></audio>
        <figure class="wp-block-audio"><audio id="muted-block" controls muted src="/audio.wav"></audio></figure>
        <audio id="runtime-muted" controls src="/audio.wav"></audio>
        <audio id="silent" controls src="/audio.wav"></audio>`, window => {
        window.document.getElementById('runtime-muted').muted = true;
        window.document.getElementById('silent').volume = 0;
    });
    assert.equal(document.querySelectorAll('.zen-audio-player').length, 0);
    for (const audio of document.querySelectorAll('audio')) {
        assert.equal(audio.controls, true);
        assert.notEqual(audio.style.display, 'none');
    }
});

test('keyboard back-to-top moves focus to main content without a second scroll or an extra Tab stop', async t => {
    const scrolls = [];
    const focusOptions = [];
    const { document } = await page(t, `
        <a class="skip-link" href="#main-content">Skip to content</a><main id="main-content"></main>
        <button id="back-to-top" disabled>Back to top</button>`, window => {
        window.matchMedia = query => ({ matches: query === '(prefers-reduced-motion: reduce)' });
        window.scrollY = 700;
        window.scrollTo = options => { scrolls.push([options.top, options.behavior]); };
        const main = window.document.getElementById('main-content');
        const originalFocus = main.focus.bind(main);
        main.focus = options => { focusOptions.push(options?.preventScroll); originalFocus(options); };
    });
    const button = document.getElementById('back-to-top');
    button.focus();
    button.click();
    const main = document.getElementById('main-content');
    assert.equal(document.activeElement, main);
    assert.equal(main.tabIndex, -1);
    assert.deepEqual(focusOptions, [true]);
    assert.deepEqual(scrolls, [[0, 'auto']]);
    button.focus();
    assert.equal(main.hasAttribute('tabindex'), false);
});

test('responsive lightbox uses its own slot and clears responsive attributes for a single image', async t => {
    const { document, press } = await page(t, `
        <div class="entry-content">
            <img id="responsive" src="small.jpg" srcset="small.jpg 320w, large.jpg 1200w" sizes="320px">
            <picture><source media="(max-width: 640px)" srcset="portrait.jpg">
                <img id="art-directed" src="landscape.jpg" srcset="landscape.jpg 1200w"></picture>
            <img id="single" src="single.jpg">
        </div>
        <div id="lightbox" class="hidden"><button id="lightbox-close">Close</button><img id="lightbox-img"></div>`);
    const large = document.getElementById('lightbox-img');
    const bodyImage = document.getElementById('responsive');
    bodyImage.click();
    assert.equal(large.srcset, bodyImage.srcset);
    assert.equal(large.sizes, 'min(92vw, 72rem)');
    assert.equal(bodyImage.sizes, '320px');
    press('Escape');
    const artDirected = document.getElementById('art-directed');
    Object.defineProperty(artDirected, 'currentSrc', { value: 'https://zen.test/portrait.jpg' });
    artDirected.click();
    assert.equal(large.getAttribute('src'), artDirected.currentSrc);
    assert.equal(large.hasAttribute('srcset'), false, 'picture fallback candidates must not replace the selected crop');
    press('Escape');
    document.getElementById('single').click();
    assert.equal(large.hasAttribute('srcset'), false);
    assert.equal(large.hasAttribute('sizes'), false);
    assert.equal(large.getAttribute('src'), 'https://zen.test/single.jpg');
});

test('audio that already failed before startup retains native controls', async t => {
    const { document } = await page(t, '<audio controls></audio>', window => {
        Object.defineProperty(window.document.querySelector('audio'), 'error', { value: { code: 4 } });
    });
    const audio = document.querySelector('audio');
    assert.equal(audio.controls, true);
    assert.equal(audio.style.display, '');
    assert.equal(document.querySelector('.zen-audio-player'), null);
});

test('audio initializes from metadata and playback already available before DOMContentLoaded', async t => {
    const { document } = await page(t, '<audio controls></audio>', window => {
        const audio = window.document.querySelector('audio');
        Object.defineProperties(audio, {
            duration: { value: 120 },
            currentTime: { value: 30, writable: true },
            paused: { value: false },
            ended: { value: false },
            readyState: { value: 1 },
        });
        audio.dispatchEvent(new window.Event('loadedmetadata'));
        audio.dispatchEvent(new window.Event('play'));
    });
    const slider = document.querySelector('[role="slider"]');
    assert.deepEqual({
        time: document.querySelector('.zen-audio-time').innerText,
        width: document.querySelector('.zen-audio-progress-bar').style.width,
        now: slider.getAttribute('aria-valuenow'),
        text: slider.getAttribute('aria-valuetext'),
        label: document.querySelector('.zen-audio-btn').getAttribute('aria-label'),
        playingIcon: !!document.querySelector('.zen-audio-btn .ph-pause'),
    }, { time: '0:30 / 2:00', width: '25%', now: '25', text: '0:30 / 2:00', label: '暂停音频', playingIcon: true });
});

test('disabled TOC preserves heading IDs without a TOC observer or disabling article interactions', async t => {
    const { document, observers } = await page(t, `
        <article id="post-content" class="entry-content">
            <h2>One</h2><h3 id="existing">Two</h3><h2 id="existing">Three</h2>
            <pre><code>const value = 1;</code></pre><audio controls></audio>
        </article>
        <div id="reading-progress"></div><button id="back-to-top">Top</button>`);
    assert.deepEqual({
        ids: [...document.querySelectorAll('h2, h3')].map(heading => heading.id),
        observers: observers.length,
    }, { ids: ['', 'existing', 'existing'], observers: 0 });
    assert.ok(document.querySelector('.zen-code-copy'), 'code controls still initialize');
    assert.ok(document.querySelector('.zen-audio-player'), 'audio still initializes');
    assert.equal(document.getElementById('reading-progress').style.transform, 'scaleX(0)');
    assert.equal(document.getElementById('back-to-top').disabled, true);
});

for (const navId of ['toc-nav', 'drawer-toc-nav']) {
    test(`enabled TOC updates ${navId} from the nearest heading in both scroll directions`, async t => {
        let position = 0;
        const { window, document, flush } = await page(t, `
            <nav id="${navId}"></nav>
            <article id="post-content"><h2>One</h2><h3 id="existing">Two</h3></article>
            <section id="comments"></section>`, window => {
            [...window.document.querySelectorAll('h2, h3, #comments')].forEach((heading, index) => {
                heading.getBoundingClientRect = () => ({ top: index * 600 - position });
                heading.getClientRects = () => [{ top: index * 600 - position }];
            });
        });
        flush();
        const headings = [...document.querySelectorAll('h2, h3')];
        assert.deepEqual(headings.map(heading => heading.id), ['section-0', 'existing']);
        const links = [...document.querySelectorAll('.toc-link')];
        assert.deepEqual(links.map(link => link.getAttribute('href')), ['#section-0', '#existing', '#comments']);
        for (const [scroll, active] of [[0, 0], [650, 1], [300, 0], [1250, 2]]) {
            position = scroll;
            window.dispatchEvent(new window.Event('scroll'));
            flush();
            assert.equal(links[active].getAttribute('aria-current'), 'location');
            assert.equal(links.filter(link => link.classList.contains('active')).length, 1);
        }
    });
}

test('both TOCs preserve heading IDs when the browser would normalize the fragment', async t => {
    const { document } = await page(t, `
        <nav id="toc-nav"></nav><nav id="drawer-toc-nav"></nav>
        <article id="post-content">
            <h2 id="章节%20">Unicode and literal percent</h2>
            <h2 id="notes:~:text=topic">Literal text directive</h2>
            <h2 id="trailing space ">Trailing space</h2>
            <h2 id="literal#">Literal hash</h2><h2 id="literal%23">Similar ID</h2>
            <h2 id="literal#é">Hash with Unicode</h2><h2 id="literal%23%C3%A9">Literal encoding of hash and Unicode</h2>
            <h2 id="café:guide">Normalized anchor</h2><h2 id="caf%C3%A9%3Aguide">Literal encoded anchor</h2>
        </article>`);
    const expected = [
        ['章节%20', '#%E7%AB%A0%E8%8A%82%2520'],
        ['notes:~:text=topic', '#notes%3A~%3Atext%3Dtopic'],
        ['trailing space ', '#trailing%20space%20'],
        ['literal#', '#literal#'],
        ['literal%23', '#literal%23'],
        ['literal#é', '#literal#%C3%A9'],
        ['literal%23%C3%A9', '#literal%23%C3%A9'],
        ['café:guide', '#caf%C3%A9:guide'],
        ['caf%C3%A9%3Aguide', '#caf%C3%A9%3Aguide'],
    ];
    assert.deepEqual([...document.querySelectorAll('h2')].map(heading => heading.id), expected.map(([id]) => id));
    for (const navId of ['toc-nav', 'drawer-toc-nav']) {
        assert.deepEqual([...document.querySelectorAll(`#${navId} .toc-link`)].map(link => [link.dataset.target, link.hash]), expected);
    }
});

test('TOC keeps the first duplicate heading anchor and reserves real IDs and legacy anchors', async t => {
    const { document } = await page(t, `
        <nav id="toc-nav"></nav>
        <a name="section-0"></a>
        <div id="external"></div>
        <article id="post-content"><h2>Automatic</h2><h2 id="intro">First</h2>
            <h3 id="intro">Second</h3><h2 id="intro-2">Explicit</h2>
            <h2 id="external">Reserved outside the article</h2></article>`);
    assert.deepEqual([...document.querySelectorAll('#toc-nav a')].map(a => a.hash),
        ['#section-0-2', '#intro', '#intro-3', '#intro-2', '#external-2']);
    assert.equal(document.getElementById('intro').textContent, 'First');
    assert.equal(document.getElementById('external').tagName, 'DIV');
});

test('TOC avoids literal ID and legacy anchor collisions even in encoded fallbacks', async t => {
    const { document } = await page(t, `
        <nav id="toc-nav"></nav><nav id="drawer-toc-nav"></nav>
        <a name="%63af%C3%A9"></a>
        <article id="post-content">
            <h2 id="café">Unicode</h2>
            <h2 id="caf%C3%A9">Literal uppercase encoding</h2>
            <h2 id="caf%c3%a9">Literal lowercase encoding</h2>
        </article>`);
    for (const navId of ['toc-nav', 'drawer-toc-nav']) {
        const links = [...document.querySelectorAll(`#${navId} .toc-link`)];
        assert.deepEqual(links.map(link => link.dataset.target), ['café', 'caf%C3%A9', 'caf%c3%a9']);
        const [unicode, ...literal] = links.map(link => link.hash.slice(1));
        assert.equal(decodeURIComponent(unicode), 'café');
        assert.ok(!document.getElementById(unicode) && !document.getElementsByName(unicode).length);
        assert.deepEqual(literal, ['caf%C3%A9', 'caf%c3%a9']);
    }
});

test('fully shadowed TOC headings retain their IDs and share one native alias', async t => {
    const { document } = await page(t, `
        <nav id="toc-nav"></nav><nav id="drawer-toc-nav"></nav>
        <a name="zen-toc-anchor-1"></a>
        <article id="post-content"><h2 id="é">Original title</h2>
            <div id="%C3%A9"></div><div id="%c3%A9"></div><div id="%C3%a9"></div><div id="%c3%a9"></div>
        </article>`);
    const original = document.getElementById('é');
    const links = [...document.querySelectorAll('.toc-link')];
    assert.equal(links.length, 2);
    assert.ok(links.every(link => link.hash === '#zen-toc-anchor-2' && link.dataset.target === 'é'));
    assert.equal(original.firstElementChild, document.getElementById('zen-toc-anchor-2'));
    assert.equal(original.textContent, 'Original title');
});

test('a scroll burst queues one frame and only changes previous and next TOC entries', async t => {
    let position = 0;
    let frames = 0;
    const { window, document, flush } = await page(t, `
        <div id="reading-progress"></div><button id="back-to-top">Top</button>
        <nav id="toc-nav"></nav><nav id="drawer-toc-nav"></nav>
        <article id="post-content"><h2 id="first">One</h2><h2 id="second">Two</h2><h2 id="third">Three</h2></article>`, window => {
        const frame = window.requestAnimationFrame;
        window.requestAnimationFrame = callback => { ++frames; return frame(callback); };
        Object.defineProperty(window, 'scrollY', { get: () => position });
        Object.defineProperties(window.document.documentElement, {
            scrollTop: { get: () => position }, scrollHeight: { value: 1800 }, clientHeight: { value: 600 },
        });
        [...window.document.querySelectorAll('h2')].forEach((heading, index) => {
            heading.getClientRects = () => [{ top: index * 600 - position }];
        });
    });
    flush();
    frames = 0;
    const mutations = new window.MutationObserver(() => {});
    mutations.observe(document.querySelector('#toc-nav'), { subtree: true, attributes: true });
    position = 600;
    for (let i = 0; i < 3; i++) window.dispatchEvent(new window.Event('scroll'));
    assert.equal(frames, 1);
    flush();
    assert.equal(document.getElementById('reading-progress').style.transform, 'scaleX(0.5)');
    assert.equal(document.getElementById('back-to-top').disabled, false);
    assert.deepEqual([...document.querySelectorAll('.toc-link.active')].map(link => link.dataset.target), ['second', 'second']);
    assert.deepEqual([...new Set(mutations.takeRecords().map(record => record.target.dataset.target))], ['first', 'second']);
    position = 700;
    window.dispatchEvent(new window.Event('scroll')); flush();
    assert.equal(mutations.takeRecords().length, 0);
});

test('short final chapters highlight at the bottom and respect a visible fragment', async t => {
    const { window, document, flush } = await page(t, `
        <nav id="toc-nav"></nav><nav id="drawer-toc-nav"></nav>
        <article id="post-content"><h2 id="first">One</h2><h2 id="second">Two</h2><h2 id="third">Three</h2></article>`, w => {
        Object.defineProperties(w.document.documentElement, {
            scrollTop: { value: 1200 }, scrollHeight: { value: 1800 }, clientHeight: { value: 600 },
        });
        [...w.document.querySelectorAll('h2')].forEach((heading, index) => {
            heading.getClientRects = () => [{ top: [-200, 250, 430][index] }];
        });
    });
    const active = () => [...document.querySelectorAll('.toc-link.active')].map(link => link.dataset.target);
    flush();
    assert.deepEqual(active(), ['third', 'third']);
    window.history.replaceState(null, '', '#second');
    window.dispatchEvent(new window.Event('hashchange')); flush();
    assert.deepEqual(active(), ['second', 'second']);
});

const detailsMarkup = `
    <nav id="toc-nav"></nav><nav id="drawer-toc-nav"></nav>
    <article id="post-content">
        <h2 id="intro">Intro</h2>
        <details id="outer"><summary>Outer</summary>
            <details id="inner"><summary>Inner</summary><h3 id="nested">Nested</h3></details>
        </details>
        <h2 id="later">Later</h2>
    </article>`;

function detailsLayout(window) {
    for (const [id, top] of [['intro', 50], ['nested', 70], ['later', 700]]) {
        const target = window.document.getElementById(id);
        const visible = () => {
            for (let parent = target.parentElement; parent; parent = parent.parentElement) {
                if (parent.matches('details:not([open])')) return false;
            }
            return true;
        };
        target.getClientRects = () => visible() ? [{ top }] : [];
        target.getBoundingClientRect = () => ({ top: visible() ? top : 0 });
    }
}

for (const navId of ['toc-nav', 'drawer-toc-nav']) {
    test(`TOC ${navId} expands all details ancestors without replacing native hash navigation`, async t => {
        const { window, document, flush } = await page(t, detailsMarkup, detailsLayout);
        const link = document.querySelector(`#${navId} [href="#nested"]`);
        assert.ok(link, 'initially folded heading remains in the directory');
        let scrolled = 0;
        document.getElementById('nested').scrollIntoView = () => { ++scrolled; };
        document.addEventListener('click', event => {
            if (event.target === link) {
                assert.equal(event.defaultPrevented, false, 'native anchor default is not intercepted');
            }
        });
        link.click();
        flush();
        assert.equal(document.getElementById('outer').open, true);
        assert.equal(document.getElementById('inner').open, true);
        assert.equal(scrolled, 1, 'fallback scroll for a browser that does not reveal folded targets');
        flush();
        assert.equal(link.getAttribute('aria-current'), 'location');
        await new Promise(resolve => setTimeout(resolve, 30));
        assert.equal(window.location.hash, '#nested');
        window.history.back();
        flush();
        await new Promise(resolve => setTimeout(resolve, 30));
        flush();
        assert.equal(window.location.hash, '', 'Back preserves native history');
    });
}

test('modified or canceled TOC clicks do not unfold content or steal focus', async t => {
    const { window, document, flush } = await page(t, detailsMarkup, detailsLayout);
    const link = document.querySelector('#toc-nav [href="#nested"]');
    link.focus();
    for (const options of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, {}]) {
        const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...options });
        const alreadyCanceled = Object.keys(options).length === 0;
        if (alreadyCanceled) event.preventDefault();
        link.dispatchEvent(event);
        flush();
        assert.equal(event.defaultPrevented, alreadyCanceled, 'the browser still decides how to follow the link');
        assert.equal(document.getElementById('outer').open, false);
        assert.equal(document.activeElement, link);
    }
});

test('delegated cancellation leaves TOC targets folded and focus unchanged', async t => {
    const { window, document, flush } = await page(t, detailsMarkup, detailsLayout);
    document.addEventListener('click', event => event.preventDefault());
    for (const navId of ['toc-nav', 'drawer-toc-nav']) {
        const link = document.querySelector(`#${navId} [href="#nested"]`);
        link.focus();
        link.click();
        flush();
        assert.equal(window.location.hash, '');
        assert.equal(document.getElementById('outer').open, false);
        assert.equal(document.getElementById('inner').open, false);
        assert.equal(document.activeElement, link);
    }
});

test('TOC ignores folded targets and refreshes on non-bubbling details toggles', async t => {
    const { window, document, flush } = await page(t, detailsMarkup, detailsLayout);
    const nestedLinks = [...document.querySelectorAll('[href="#nested"]')];
    const assertActive = id => {
        assert.deepEqual([...document.querySelectorAll('.toc-link.active')].map(link => link.dataset.target), [id, id]);
        assert.deepEqual([...document.querySelectorAll('[aria-current="location"]')].map(link => link.dataset.target), [id, id]);
    };
    flush();
    assert.equal(nestedLinks.length, 2, 'folded entries are retained in both directories');
    assertActive('intro');
    document.getElementById('outer').open = true;
    document.getElementById('inner').open = true;
    document.getElementById('inner').dispatchEvent(new window.Event('toggle'));
    flush();
    assertActive('nested');
    document.getElementById('outer').open = false;
    document.getElementById('outer').dispatchEvent(new window.Event('toggle'));
    flush();
    assertActive('intro');
    document.getElementById('intro').getClientRects = () => [];
    document.getElementById('later').getClientRects = () => [];
    document.getElementById('outer').dispatchEvent(new window.Event('toggle'));
    flush();
    assert.equal(document.querySelectorAll('.toc-link.active, [aria-current="location"]').length, 0, 'no hidden target remains active');
});

// jsdom does not implement media playback: keep only that browser boundary doubled.
async function pendingAudioPage(t, prepare = () => {}) {
    const attempts = [];
    // Explicit tabindex models native controls focusability, which jsdom omits.
    const context = await page(t, '<audio controls tabindex="0"></audio>', window => {
        const audio = window.document.querySelector('audio');
        Object.defineProperties(audio, {
            paused: { value: true, writable: true },
            ended: { value: false, writable: true },
        });
        audio.play = () => {
            audio.paused = false;
            audio.dispatchEvent(new window.Event('play'));
            return new Promise((resolve, reject) => attempts.push({ resolve, reject }));
        };
        audio.pause = () => {
            audio.paused = true;
            audio.dispatchEvent(new window.Event('pause'));
        };
        prepare(window, audio);
    });
    const { document } = context;
    return {
        ...context, attempts, audio: document.querySelector('audio'),
        button: document.querySelector('.zen-audio-btn'),
        settle: () => new Promise(resolve => setImmediate(resolve)),
    };
}

for (const silence of ['muted', 'zero volume']) {
    test(`audio runtime ${silence} returns the sole UI to native controls and releases listeners`, async t => {
        const types = ['play', 'pause', 'error', 'timeupdate', 'loadedmetadata', 'durationchange', 'ended', 'volumechange'];
        const listeners = new Map(types.map(type => [type, new Set()]));
        const external = [];
        const { window, document, audio, button, attempts, settle } = await pendingAudioPage(t, (window, audio) => {
            Object.defineProperty(audio, 'duration', { value: 120 });
            const add = audio.addEventListener.bind(audio);
            const remove = audio.removeEventListener.bind(audio);
            audio.addEventListener = (type, callback, options) => {
                listeners.get(type)?.add(callback);
                add(type, callback, options);
            };
            audio.removeEventListener = (type, callback, options) => {
                listeners.get(type)?.delete(callback);
                remove(type, callback, options);
            };
            for (const type of types) audio.addEventListener(type, () => external.push(type));
        });
        const player = button.closest('.zen-audio-player');
        button.click();
        (silence === 'muted' ? button : player.querySelector('[role="slider"]')).focus();
        // Audible volume changes are a control: they do not discard a working enhancement.
        audio.volume = 0.5;
        audio.dispatchEvent(new window.Event('volumechange'));
        assert.equal(audio.style.display, 'none');
        assert.equal(document.querySelectorAll('.zen-audio-player').length, 1);
        if (silence === 'muted') audio.muted = true;
        else audio.volume = 0;
        audio.dispatchEvent(new window.Event('volumechange'));
        assert.equal(document.querySelector('.zen-audio-player'), null, 'a UI without volume control must relinquish silent media');
        assert.equal(audio.style.display, '');
        assert.equal(audio.controls, true);
        assert.equal(document.activeElement, audio, 'keyboard position survives native fallback');
        const detached = player.outerHTML;
        if (silence === 'muted') attempts[0].resolve();
        else attempts[0].reject(new Error('obsolete play failure after volume fallback'));
        await settle();
        external.length = 0;
        for (const type of types) audio.dispatchEvent(new window.Event(type));
        assert.deepEqual(external, types, 'external media consumers retain their subscriptions');
        for (const type of types) assert.equal(listeners.get(type).size, 1, `${type} removes only the Zen callback`);
        assert.equal(player.outerHTML, detached, 'stale completion/events do not rewrite detached custom controls');
        audio.muted = false; audio.volume = 1;
        audio.dispatchEvent(new window.Event('volumechange'));
        assert.equal(document.querySelector('.zen-audio-player'), null, 'repeated volume events cannot recreate a competing owner');
    });
}

test('audio playback events and promise completion do not rewrite an unchanged button state', async t => {
    const { window, audio, button, attempts, settle } = await pendingAudioPage(t);
    const records = [];
    const mutations = new window.MutationObserver(batch => records.push(...batch));
    mutations.observe(button, { childList: true, attributes: true, subtree: true });
    const drain = () => records.splice(0).concat(mutations.takeRecords());
    button.click();
    assert.equal(button.getAttribute('aria-label'), '暂停音频', 'play event still renders the actual state');
    assert.ok(drain().some(record => record.type === 'childList'), 'control: entering playback renders its icon');
    const playIcon = button.firstElementChild;
    attempts[0].resolve(); await settle();
    const completionWrites = drain();
    const completedIcon = button.firstElementChild;
    t.diagnostic(`successful play completion DOM records: ${completionWrites.length}`);
    button.click();
    assert.equal(audio.paused, true);
    assert.equal(button.getAttribute('aria-label'), '播放音频');
    const pauseWrites = drain();
    t.diagnostic(`pause click icon replacements: ${pauseWrites.filter(record => record.type === 'childList').length}`);
    assert.equal(completionWrites.length, 0, 'successful play completion must not repeat the event DOM writes');
    assert.equal(completedIcon, playIcon);
    assert.equal(pauseWrites.filter(record => record.type === 'childList').length, 1, 'pause event plus click render one icon, not two');
    assert.equal(pauseWrites.filter(record => record.attributeName === 'aria-label').length, 1);
    audio.dispatchEvent(new window.Event('pause'));
    audio.dispatchEvent(new window.Event('ended'));
    assert.equal(drain().length, 0, 'duplicate paused/ended events are inert for the button');
    button.click();
    assert.equal(button.getAttribute('aria-label'), '暂停音频', 'later replay is not suppressed');
    attempts[1].resolve(); await settle();
});

test('cancelling pending audio playback keeps only the custom owner', async t => {
    const { window, document, audio, button, attempts, settle } = await pendingAudioPage(t);
    button.click();
    assert.equal(audio.paused, false);
    button.click();
    attempts[0].reject(new window.DOMException('play() interrupted by pause()', 'AbortError'));
    await settle();
    assert.equal(audio.paused, true);
    assert.equal(audio.style.display, 'none', 'normal cancellation must not expose native controls');
    assert.equal(document.querySelectorAll('.zen-audio-player').length, 1);
    assert.equal(button.getAttribute('aria-label'), '播放音频');
});

test('a stale audio play resolution cannot overwrite the paused state', async t => {
    const { audio, button, attempts, settle } = await pendingAudioPage(t);
    button.click(); button.click();
    attempts[0].resolve();
    await settle();
    assert.equal(audio.paused, true);
    assert.equal(button.getAttribute('aria-label'), '播放音频');
    assert.equal(audio.style.display, 'none');
});

test('a stale audio rejection cannot downgrade a newer successful play', async t => {
    const { audio, button, attempts, settle } = await pendingAudioPage(t);
    button.click(); button.click(); button.click();
    attempts[1].resolve();
    await settle();
    attempts[0].reject(new Error('failure from an obsolete attempt'));
    await settle();
    assert.equal(audio.paused, false);
    assert.equal(audio.style.display, 'none', 'only the current play request may downgrade');
    assert.equal(button.getAttribute('aria-label'), '暂停音频');
});

for (const completion of ['resolve', 'reject']) {
    test(`audio ${completion} after an external pause cannot change the cancelled custom owner`, async t => {
        const { audio, button, attempts, settle } = await pendingAudioPage(t);
        button.click();
        audio.pause(); // Media/session controls may pause without using the Zen button.
        if (completion === 'resolve') attempts[0].resolve();
        else attempts[0].reject(new Error('obsolete failure after external pause'));
        await settle();
        assert.equal(audio.style.display, 'none');
        assert.equal(button.getAttribute('aria-label'), '播放音频');
    });
}

test('an old queued pause event cannot invalidate the current audio failure', async t => {
    const { window, document, audio, button, attempts, settle } = await pendingAudioPage(t);
    button.click(); button.click(); button.click();
    assert.equal(audio.paused, false);
    // Native media events are queued: the earlier pause can arrive after a new play().
    audio.dispatchEvent(new window.Event('pause'));
    attempts[1].reject(new Error('current attempt failed'));
    await settle();
    assert.equal(audio.style.display, '');
    assert.equal(document.querySelectorAll('.zen-audio-player').length, 0);
});

for (const failure of ['rejected play', 'media error']) {
    test(`audio ${failure} leaves only native controls and moves focused custom controls`, async t => {
        const { window, document, audio, button, attempts, settle } = await pendingAudioPage(t);
        button.focus(); button.click();
        if (failure === 'rejected play') attempts[0].reject(new Error('unsupported media'));
        else audio.dispatchEvent(new window.Event('error'));
        await settle();
        assert.equal(audio.style.display, '');
        assert.equal(audio.controls, true);
        assert.equal(document.querySelectorAll('.zen-audio-player').length, 0, 'fallback removes the competing owner');
        assert.equal(document.activeElement, audio, 'keyboard focus survives removal of custom controls');
        // A later completion from the abandoned custom player cannot restore it.
        attempts[0].resolve();
        await settle();
        assert.equal(document.querySelectorAll('.zen-audio-player').length, 0);
    });
}

for (const failure of ['rejected play', 'media error']) {
    test(`audio ${failure} relinquishes media subscriptions and detached UI writes`, async t => {
        const types = ['play', 'pause', 'error', 'timeupdate', 'loadedmetadata', 'durationchange', 'ended', 'volumechange'];
        const listeners = new Map(types.map(type => [type, new Set()]));
        const external = [];
        const { window, document, audio, button, attempts, settle } = await pendingAudioPage(t, (window, audio) => {
            Object.defineProperty(audio, 'duration', { value: 120 });
            // Forward to real EventTarget methods; bookkeeping never substitutes event delivery.
            const add = audio.addEventListener.bind(audio);
            const remove = audio.removeEventListener.bind(audio);
            audio.addEventListener = (type, callback, options) => {
                listeners.get(type)?.add(callback);
                add(type, callback, options);
            };
            audio.removeEventListener = (type, callback, options) => {
                listeners.get(type)?.delete(callback);
                remove(type, callback, options);
            };
            for (const type of types) audio.addEventListener(type, () => external.push(type));
        });
        const player = button.closest('.zen-audio-player');
        const slider = player.querySelector('[role="slider"]');
        const time = player.querySelector('.zen-audio-time');
        const mutations = new window.MutationObserver(() => {});
        mutations.observe(player, { attributes: true, childList: true, characterData: true, subtree: true });
        button.focus(); button.click();
        audio.currentTime = 30;
        audio.dispatchEvent(new window.Event('timeupdate'));
        assert.equal(slider.getAttribute('aria-valuenow'), '25', 'positive control reaches the real custom UI');
        assert.ok(mutations.takeRecords().length, 'real media events mutate the mounted player');
        for (const type of types) assert.equal(listeners.get(type).size, 2, `${type} has one Zen and one external callback`);
        if (failure === 'rejected play') attempts[0].reject(new Error('unsupported media'));
        else audio.dispatchEvent(new window.Event('error'));
        await settle();
        assert.equal(document.querySelector('.zen-audio-player'), null);
        assert.equal(document.activeElement, audio);
        assert.equal(audio.controls, true);
        assert.equal(audio.style.display, '');
        const oldMarkup = player.outerHTML;
        const oldTime = time.innerText; // jsdom innerText writes are not MutationObserver records.
        external.length = 0;
        for (const type of types) {
            audio.paused = type !== 'play';
            audio.currentTime = 90;
            audio.ended = type === 'ended';
            audio.dispatchEvent(new window.Event(type));
        }
        assert.deepEqual(external, types, 'native/plugin listeners continue receiving every media event');
        assert.equal(player.outerHTML, oldMarkup, 'native media events must not mutate the detached player');
        assert.equal(time.innerText, oldTime, 'native timeupdate must not write to detached text');
        assert.equal(mutations.takeRecords().length, 0, 'not even same-value writes remain on detached controls');
        for (const type of types) assert.equal(listeners.get(type).size, 1, `${type} releases only the Zen callback`);
        attempts[0].resolve();
        await settle();
        assert.equal(player.outerHTML, oldMarkup, 'a late completion cannot update the abandoned UI');
    });
}

for (const direction of ['ltr', 'rtl']) {
    for (const block of [false, true]) {
        test(`audio ${block ? 'block' : 'plain'} ${direction} pointer seek follows the visible inline-start fill`, async t => {
            const audioMarkup = '<audio controls></audio>';
            const { window, document } = await page(t,
                block ? `<figure class="wp-block-audio">${audioMarkup}</figure>` : audioMarkup, window => {
                    const style = window.document.createElement('style');
                    // jsdom does not inherit direction; supply its computed value at the layout boundary.
                    style.textContent = readFileSync(join(__dirname, '..', 'theme/zen/assets/css/layout.css'), 'utf8') +
                        `\n.zen-audio-progress-container { direction: ${direction}; }`;
                    window.document.head.append(style);
                    Object.defineProperties(window.document.querySelector('audio'), {
                        duration: { value: 100, writable: true },
                        currentTime: { value: 0, writable: true },
                    });
                });
            const audio = document.querySelector('audio');
            const slider = document.querySelector('[role="slider"]');
            const fill = slider.firstElementChild;
            assert.equal(window.getComputedStyle(slider).display, 'flex', 'shipped CSS places the fill on the inline-start side');
            assert.equal(window.getComputedStyle(slider).direction, direction);
            slider.getBoundingClientRect = () => new window.DOMRect(100, 0, 200, 32);
            for (const [clientX, ltrTime] of [[120, 10], [200, 50], [280, 90], [80, 0], [320, 100]]) {
                const expected = direction === 'rtl' ? 100 - ltrTime : ltrTime;
                slider.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX }));
                assert.ok(Math.abs(audio.currentTime - expected) < 1e-10,
                    `click ${clientX} must seek ${expected}% from the ${direction === 'rtl' ? 'right' : 'left'}`);
                audio.dispatchEvent(new window.Event('timeupdate'));
                assert.equal(slider.getAttribute('aria-valuenow'), String(expected));
                assert.ok(Math.abs(Number.parseFloat(fill.style.width) - expected) < 1e-10, 'visible fill follows the seek');
            }
            audio.duration = NaN;
            audio.currentTime = 25;
            slider.dispatchEvent(new window.MouseEvent('click', { clientX: 200 }));
            assert.equal(audio.currentTime, 25, 'unavailable metadata is still ignored');
        });
    }
}

test('audio tolerates unavailable metadata and keeps later media events synchronized', async t => {
    const { window, document } = await page(t, '<audio controls></audio>', window => {
        Object.defineProperties(window.document.querySelector('audio'), {
            duration: { value: NaN, writable: true },
            paused: { value: true, writable: true },
            ended: { value: false, writable: true },
        });
    });
    const audio = document.querySelector('audio');
    const time = document.querySelector('.zen-audio-time');
    const button = document.querySelector('.zen-audio-btn');
    const slider = document.querySelector('[role="slider"]');
    assert.equal(time.innerText, '0:00 / --:--');
    assert.equal(slider.getAttribute('aria-valuenow'), '0');
    assert.equal(button.getAttribute('aria-label'), '播放音频');
    audio.duration = 120;
    audio.dispatchEvent(new window.Event('loadedmetadata'));
    assert.equal(time.innerText, '0:00 / 2:00');
    audio.currentTime = 60;
    audio.dispatchEvent(new window.Event('timeupdate'));
    assert.equal(time.innerText, '1:00 / 2:00');
    assert.equal(slider.getAttribute('aria-valuenow'), '50');
    audio.paused = false;
    audio.dispatchEvent(new window.Event('play'));
    assert.equal(button.getAttribute('aria-label'), '暂停音频');
    audio.paused = true;
    audio.dispatchEvent(new window.Event('pause'));
    assert.equal(button.getAttribute('aria-label'), '播放音频');
    audio.currentTime = 120;
    audio.ended = true;
    audio.dispatchEvent(new window.Event('ended'));
    assert.equal(time.innerText, '2:00 / 2:00');
    assert.equal(slider.getAttribute('aria-valuenow'), '100');
    assert.equal(button.getAttribute('aria-label'), '播放音频');
});
