// Run after loading the shared NODE_PATH; see tests/README.md.
// node --test tests/highlight-regression.cjs
// Executes the shipped main.js and Highlight.js in jsdom; no browser or WordPress writes.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const root = join(__dirname, '..', 'theme', 'zen');
const main = readFileSync(join(root, 'js/main.js'), 'utf8');
const highlight = readFileSync(join(root, 'assets/js/highlight.min.js'), 'utf8');

async function page(t, { positions = [20, 850, 3000, 6000], observer = true, enabled = true, prepare = () => {} } = {}) {
    const dom = new JSDOM('<!doctype html><div class="entry-content"></div>', {
        url: 'https://zen.test/', runScripts: 'outside-only', pretendToBeVisual: true,
    });
    const { window } = dom;
    t.after(() => window.close());
    await new Promise(resolve => window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    const errors = [];
    window.addEventListener('error', event => errors.push(event.error));
    const blocks = positions.map(top => {
        const block = window.document.createElement('pre');
        block.className = 'language-javascript';
        const code = window.document.createElement('code');
        code.textContent = 'const message = "<safe>";\nconsole.log(message);';
        block.appendChild(code);
        block.getBoundingClientRect = code.getBoundingClientRect = () => ({ top, bottom: top + 100 });
        block.getClientRects = code.getClientRects = () => [block.getBoundingClientRect()];
        window.document.querySelector('.entry-content').appendChild(block);
        return block;
    });
    const observers = [];
    if (observer) {
        window.IntersectionObserver = class {
            constructor(callback, options) {
                this.callback = callback;
                this.options = options;
                this.targets = new Set();
                this.unobserved = [];
                this.disconnected = false;
                observers.push(this);
            }
            observe(target) { this.targets.add(target); }
            unobserve(target) { this.unobserved.push(target); this.targets.delete(target); }
            disconnect() { this.disconnected = true; this.targets.clear(); }
            emit(entries) { this.callback(entries, this); }
        };
    }
    const calls = [];
    if (enabled) {
        window.eval(highlight);
        const highlightElement = window.hljs.highlightElement;
        window.hljs.highlightElement = code => { calls.push(code); highlightElement(code); };
    }
    const copied = [];
    Object.defineProperty(window, 'isSecureContext', { value: true });
    Object.defineProperty(window.navigator, 'clipboard', { value: {
        writeText: async text => { copied.push(text); },
    } });
    prepare(window, blocks);
    window.eval(main);
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    assert.deepEqual(errors, [], 'main.js must initialize without runtime errors');
    return { window, blocks, codes: blocks.map(block => block.querySelector('code')), calls, observers, copied };
}

for (const enabled of [true, false]) {
    test(`only standalone code paragraphs become copyable blocks (highlight: ${enabled})`, async t => {
        const { window, calls, copied } = await page(t, {
            positions: [], observer: false, enabled,
            prepare(window) {
                const doc = window.document;
                doc.querySelector('.entry-content').innerHTML = `
                    <p id="sample" class="keep" dir="ltr"> <code class="language-javascript">const n = 1 &lt; 2;</code> </p>
                    <p><code>first<br>second<br />
third</code></p>
                    <p><code>start</code> suffix</p><p>prefix <code>end</code></p>
                    <p><code>left</code> <code>right</code></p><p><code>alone</code><img alt=""></p>
                    <p><code><a href="#sample">link</a></code></p><p><code> </code></p>
                    <pre><code>original</code></pre>`;
                doc.body.insertAdjacentHTML('beforeend', '<p><code>outside</code></p>');
            },
        });
        const doc = window.document;
        const codes = [...doc.querySelectorAll('.zen-code-block > pre > code')];
        assert.deepEqual(codes.map(code => code.textContent), ['const n = 1 < 2;', 'first\nsecond\nthird', 'original']);
        assert.ok(codes[0].matches('pre#sample.keep[dir="ltr"] > code.language-javascript'));
        assert.equal(doc.querySelectorAll('p').length, 7);
        assert.equal(doc.querySelectorAll('.zen-code-copy').length, 3);
        assert.deepEqual(calls, enabled ? codes : []);
        for (const button of doc.querySelectorAll('.zen-code-copy')) button.click();
        await Promise.resolve();
        assert.deepEqual(copied, codes.map(code => code.textContent));
    });
}

test('without IntersectionObserver all code still highlights', async t => {
    const { calls, codes, observers } = await page(t, { observer: false });
    assert.deepEqual(calls, codes);
    assert.equal(observers.length, 0);
    codes.forEach(code => assert.ok(code.querySelector('.hljs-keyword')));
});

for (const observer of [true, false]) {
    test(`closed details code ${observer ? 'defers until expansion' : 'keeps the no-observer fallback'}`, async t => {
        let details;
        const text = 'const folded = "<safe>";\n'.repeat(400);
        const { window, codes, blocks, calls, observers, copied } = await page(t, {
            positions: [20, 20], observer,
            prepare(window, blocks) {
                details = window.document.createElement('details');
                const summary = window.document.createElement('summary');
                summary.textContent = 'Code';
                details.append(summary);
                blocks[1].before(details);
                details.append(blocks[1]);
                const code = blocks[1].querySelector('code');
                code.textContent = text;
                // jsdom has no layout: model native closed-details zero/empty rects only.
                const rect = () => new window.DOMRect(0, details.open ? 20 : 0, details.open ? 300 : 0, details.open ? 100 : 0);
                blocks[1].getBoundingClientRect = code.getBoundingClientRect = rect;
                blocks[1].getClientRects = code.getClientRects = () => details.open ? [rect()] : [];
            },
        });
        assert.equal(details.open, false);
        assert.equal(blocks[1].getBoundingClientRect().bottom, 0, 'folded native boxes have zero geometry');
        assert.equal(blocks[1].getClientRects().length, 0);
        if (!observer) {
            assert.deepEqual(calls, codes, 'without IO even folded labelled code still gets the established fallback');
            assert.ok(codes[1].querySelector('.hljs-keyword'), 'run the real bundled grammar');
            assert.equal(observers.length, 0);
            return;
        }
        assert.deepEqual(calls, [codes[0]], 'collapsed labelled code must not synchronously reach Highlight.js');
        assert.equal(codes[1].dataset.highlighted, undefined);
        assert.equal(codes[1].childElementCount, 0);
        const pending = observers[0];
        assert.deepEqual([...pending.targets], [codes[1]], 'reuse the existing deferred-code observer');
        pending.emit([{ target: codes[1], isIntersecting: false }]);
        assert.deepEqual(calls, [codes[0]], 'a folded target remains literal');
        details.open = true;
        details.dispatchEvent(new window.Event('toggle'));
        blocks[1].previousElementSibling.click(); await Promise.resolve();
        assert.deepEqual(copied, [text], 'copy still works before deferred highlighting');
        assert.ok(blocks[1].getClientRects().length);
        pending.emit([{ target: codes[1], isIntersecting: true }]);
        assert.deepEqual(calls, codes);
        assert.ok(codes[1].querySelector('.hljs-keyword'), 'expansion reaches the real bundled highlighter');
        assert.equal(codes[1].textContent, text);
        assert.equal(pending.disconnected, true);
        pending.emit([{ target: codes[1], isIntersecting: true }]);
        assert.deepEqual(calls, codes, 'expanded code is highlighted only once');
    });
}

for (const enabled of [true, false]) {
    test(`copy preserves literal offscreen code with highlighting ${enabled ? 'enabled' : 'disabled'}`, async t => {
        const { blocks, codes, observers, copied } = await page(t, { enabled });
        const text = 'const message = "<safe>";\nconsole.log(message);';
        for (const block of blocks) {
            const button = block.previousElementSibling;
            assert.ok(button?.matches('.zen-code-copy'), 'copy is outside the scrolling pre and before its code');
            assert.equal(block.parentElement.querySelectorAll('.zen-code-copy').length, 1);
            assert.equal(button.type, 'button');
            assert.equal(button.getAttribute('aria-label'), '复制代码');
            assert.equal(button.querySelector('i').getAttribute('aria-hidden'), 'true');
            button.click();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(button.getAttribute('aria-label'), '复制代码');
            assert.equal(block.parentElement.querySelector('[role="status"]').textContent, '代码已复制');
        }
        assert.deepEqual(copied, blocks.map(() => text));
        codes.forEach(code => {
            assert.equal(code.textContent, text);
            assert.ok(code.classList.contains('language-javascript'), 'inherit language from pre');
        });
        if (!enabled) {
            assert.equal(observers.length, 0);
            codes.forEach(code => assert.equal(code.childElementCount, 0));
        }
    });
}

test('does not create an observer without pending code', async t => {
    for (const positions of [[], [20, 850]]) {
        const { observers, calls } = await page(t, { positions });
        assert.equal(observers.length, 0);
        assert.equal(calls.length, positions.length);
    }
});

test('Markdown headings and Makefile targets meet normal text contrast on both code backgrounds', async t => {
    const { window, codes, blocks } = await page(t, {
        positions: [20, 20],
        prepare(window, blocks) {
            for (const name of ['github-dark.min.css', 'style.css', 'reading.css', 'layout.css']) {
                const sheet = window.document.createElement('style');
                const palette = readFileSync(join(root, 'assets/css', 'style.css'), 'utf8');
                // JSDOM does not resolve CSS variables in computed colors; use the shipped light palette.
                sheet.textContent = readFileSync(join(root, 'assets/css', name), 'utf8')
                    .replace(/var\((--zen-[\w-]+),\s*#[0-9a-f]+\)/gi, (whole, key) =>
                        palette.match(new RegExp(`${key}:\\s*(#[0-9a-f]+);`, 'i'))?.[1] ?? whole);
                window.document.head.append(sheet);
            }
            blocks[0].className = 'language-markdown';
            blocks[0].firstElementChild.textContent = '# Heading';
            blocks[1].className = 'wp-block-code language-makefile';
            blocks[1].firstElementChild.textContent = 'build:\n\ttrue';
            window.document.body.append(blocks[1]);
        },
    });
    const luminance = rgb => rgb.match(/\d+/g).map(Number).map(channel => {
        const s = channel / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
    codes.forEach((code, i) => {
        const token = code.querySelector('.hljs-section');
        assert.ok(token, 'bundled grammar emits this token');
        const foreground = window.getComputedStyle(token).color;
        const background = window.getComputedStyle(blocks[i]).backgroundColor;
        assert.equal(background, ['rgb(250, 249, 245)', 'rgb(13, 17, 23)'][i]);
        const levels = [luminance(foreground), luminance(background)];
        assert.ok((Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05) >= 4.5, `${foreground} on ${background}`);
    });
});

test('skips pre-highlighted code and bare pre while handling standalone Gutenberg code', async t => {
    const { window, calls, codes, observers } = await page(t, {
        positions: [3000, 4000, 5000],
        prepare(window, blocks) {
            blocks[0].querySelector('code').dataset.highlighted = 'yes';
            blocks[1].querySelector('code').remove();
            blocks[1].textContent = 'plain pre';
            blocks[2].classList.add('wp-block-code');
            window.document.body.appendChild(blocks[2]);
        },
    });
    assert.equal(calls.length, 0);
    assert.deepEqual([...observers[0].targets], [codes[2]]);
    assert.equal(window.document.querySelectorAll('.zen-code-copy').length, 2);
    codes[2].dataset.highlighted = 'yes'; // Another plugin may highlight while queued.
    observers[0].emit([{ target: codes[2], isIntersecting: true }]);
    assert.equal(calls.length, 0);
    assert.equal(observers[0].disconnected, true);
});

test('scroll-restored pages defer distant code above as well as below the viewport', async t => {
    const { codes, calls, observers } = await page(t, { positions: [-2000, -150, 50, 900, 1200] });
    assert.deepEqual(calls, codes.slice(1, 4));
    assert.deepEqual([...observers[0].targets], [codes[0], codes[4]]);
});

test('releases each deferred target once and disconnects after the last highlight', async t => {
    const { codes, calls, observers } = await page(t);
    const observer = observers[0];
    observer.emit([{ target: codes[2], isIntersecting: false }]);
    assert.equal(calls.length, 2, 'nonintersecting notifications must not parse code');
    observer.emit([{ target: codes[2], isIntersecting: true }]);
    assert.equal(calls.length, 3);
    assert.ok(codes[2].querySelector('.hljs-keyword'));
    assert.deepEqual(observer.unobserved, [codes[2]]);
    assert.equal(observer.disconnected, false, 'other targets still need observation');
    observer.emit([{ target: codes[2], isIntersecting: true }]);
    assert.equal(calls.length, 3, 'duplicate notifications must not parse twice');
    observer.emit([{ target: codes[3], isIntersecting: true }]);
    assert.equal(calls.length, 4);
    assert.deepEqual(observer.unobserved, codes.slice(2));
    assert.equal(observer.disconnected, true);
    assert.equal(observer.targets.size, 0);
});

test('large unmarked code stays literal without autodetection while explicit languages still highlight', async t => {
    const text = 'const message = "<safe>";\n'.repeat(400);
    const { calls, codes, blocks, copied, observers } = await page(t, {
        positions: [20, 3000, 20],
        prepare(window, blocks) {
            for (const block of blocks) block.querySelector('code').textContent = text;
            blocks[0].className = '';
            blocks[1].className = '';
        },
    });
    assert.deepEqual(calls, [codes[2]], 'large unmarked blocks must not reach real Highlight.js');
    assert.equal(observers.length, 0, 'over-budget code needs no pending highlighter observer');
    for (const code of codes.slice(0, 2)) {
        assert.equal(code.dataset.highlighted, undefined);
        assert.equal(code.childElementCount, 0);
        assert.equal(code.textContent, text);
    }
    assert.ok(codes[2].querySelector('.hljs-keyword'), 'large explicitly labelled code is not disabled');
    blocks[0].previousElementSibling.click(); await Promise.resolve();
    assert.deepEqual(copied, [text]);
});

test('autodetection has independent size and line budgets while small unmarked code still detects', async t => {
    const texts = ['x'.repeat(9000), 'x\n'.repeat(201), 'const answer = 42;'];
    const { calls, codes } = await page(t, {
        positions: [20, 20, 20],
        prepare(window, blocks) {
            blocks.forEach((block, index) => {
                block.className = '';
                block.querySelector('code').textContent = texts[index];
            });
        },
    });
    assert.deepEqual(calls, [codes[2]]);
    assert.equal(codes[0].textContent, texts[0]);
    assert.equal(codes[1].textContent, texts[1]);
    assert.equal(codes[2].dataset.highlighted, 'yes');
});

test('explicit aliases and legacy language classes retain large code support and no-highlight stays literal', async t => {
    const text = 'const answer = 42;\n'.repeat(250);
    const { calls, codes } = await page(t, {
        positions: [20, 20, 20],
        prepare(window, blocks) {
            blocks[0].className = 'lang-js';
            blocks[1].className = 'javascript';
            blocks[2].className = 'no-highlight';
            blocks.forEach(block => { block.querySelector('code').textContent = text; });
        },
    });
    assert.deepEqual(calls.slice(0, 2), codes.slice(0, 2));
    assert.ok(codes[0].querySelector('.hljs-keyword'));
    assert.ok(codes[1].querySelector('.hljs-keyword'));
    assert.equal(codes[2].dataset.highlighted, undefined);
    assert.equal(codes[2].childElementCount, 0);
    codes.forEach(code => assert.equal(code.textContent, text));
});

test('highlights visible and near-viewport code immediately, not distant blocks', async t => {
    const { codes, calls, observers } = await page(t);
    assert.deepEqual(calls, codes.slice(0, 2), 'offscreen parsing must wait for intersection');
    assert.ok(codes[0].querySelector('.hljs-keyword'), 'execute the real bundled highlighter');
    assert.equal(codes[2].dataset.highlighted, undefined);
    assert.equal(observers.length, 1, 'share one observer for deferred code');
    assert.equal(observers[0].targets.size, 2);
    const margins = observers[0].options.rootMargin.split(/\s+/);
    assert.ok(margins.every(value => /^\d+px$/.test(value) && Number.parseInt(value) <= 300), 'bounded pixel lookahead');
    assert.ok(margins.some(value => Number.parseInt(value) > 0), 'pre-highlight before entering viewport');
});

for (const enabled of [true, false]) {
    test(`legacy code retains all lines and table cells stay compact (highlight: ${enabled})`, async t => {
        const { window, copied } = await page(t, {
            positions: [], observer: false, enabled,
            prepare({ document }) {
                document.querySelector('.entry-content').innerHTML = `
                    <pre><code>one<br> two<br>\nthree</code></pre>
                    <pre><code>one</code>\n<code>two</code></pre>
                    <pre><code>one</code><code>two</code><code>three</code></pre>
                    <pre><code>one\n</code><code>two</code><br><code>three</code></pre>
                    <pre><code>one</code><code>\ntwo</code></pre>
                    <p><code>one</code><br>\n    <code>two &lt; three</code></p>
                    <p><code>left</code> <code>right</code></p>
                    <p><code>one</code><br>text <code>two</code></p>
                    <table><tbody><tr><td><p><code>cell</code></p></td></tr></tbody></table>`;
            },
        });
        const doc = window.document;
        const expected = ['one\n two\nthree', 'one\ntwo', 'one\ntwo\nthree', 'one\ntwo\nthree', 'one\ntwo', 'one\ntwo < three'];
        assert.deepEqual([...doc.querySelectorAll('pre')].map(e => e.textContent), expected);
        assert.equal(doc.querySelectorAll('p code').length, 5);
        assert.equal(doc.querySelectorAll('td .zen-code-copy').length, 0);
        for (const button of doc.querySelectorAll('.zen-code-copy')) button.click();
        assert.deepEqual(copied, expected);
    });
}
