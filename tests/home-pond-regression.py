"""Homepage pond and native Settings API, on a disposable loopback WordPress only."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from playwright.sync_api import sync_playwright

fixture = Path(sys.argv[1]).resolve()
origin = 'http://127.0.0.1:18765'
assert (fixture / '.zen-isolated-fixture').is_file(), 'Disposable fixture required'
assert (fixture / 'wp/wp-load.php').is_file() and (fixture / 'db/zen.sqlite').is_file()
assert (fixture / 'cookies.json').stat().st_mode & 0o077 == 0

def cli(*args):
    return subprocess.check_output([
        'php', '/opt/test-tools/wordpress/wp-cli.phar', '--allow-root', f'--path={fixture / "wp"}', *args,
    ], text=True).strip()

expected_db = str((fixture / 'db/zen.sqlite').resolve(strict=True))
assert json.loads(cli('eval', 'echo wp_json_encode([home_url(), wp_get_environment_type(), realpath(FQDB)]);')) == [origin, 'local', expected_db]
assert cli('option', 'get', 'show_on_front') == 'posts', 'Start from the posts-index homepage'
entry = '/wp-content/themes/zen/js/home-pond.js'
engine = '/wp-content/themes/zen/assets/js/ascii-pond/pond.js'
cookies = json.loads((fixture / 'cookies.json').read_text())
assert cookies and all(cookie.get('url') == origin for cookie in cookies)
group = Path('/proc/self/cgroup').read_text()
limit = Path('/sys/fs/cgroup') / group.strip().split('::', 1)[1].lstrip('/')
assert int((limit / 'memory.max').read_text()) <= 4 * 1024**3 and (limit / 'memory.swap.max').read_text().strip() == '0'

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path='/usr/lib/chromium/chromium',
        args=['--no-sandbox', '--disable-dev-shm-usage', '--single-process', '--no-zygote'],
        env={**os.environ, 'DBUS_SESSION_BUS_ADDRESS': 'disabled:', 'DBUS_SYSTEM_BUS_ADDRESS': 'disabled:'},
    )
    context = browser.new_context(viewport={'width': 1440, 'height': 960}, color_scheme='light')
    context.add_init_script('''(() => {
        window.createdCanvases = 0;
        const create = Document.prototype.createElement;
        Document.prototype.createElement = function (tag, ...args) {
            if (tag === 'canvas') window.createdCanvases++;
            return create.call(this, tag, ...args);
        };
    })()''')
    context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
    page = context.new_page()
    page.set_default_timeout(8000)
    requests, errors = [], []
    page.on('request', lambda r: requests.append(r.url))
    page.on('pageerror', lambda error: errors.append(str(error)))
    canvas = page.locator('#zen-home-pond')
    motion = page.locator('#zen-home-pond-toggle')
    home = origin + '/'
    settings = origin + '/wp-admin/admin.php?page=zen-options'

    def visit(url):
        requests.clear()
        assert page.goto(url, wait_until='networkidle').ok

    def instrument():
        page.locator('.zen-pond-active').wait_for(state='attached')
        assert canvas.get_attribute('aria-hidden') == 'true'
        assert canvas.evaluate('e => getComputedStyle(e).pointerEvents') == 'none'
        canvas.evaluate('''async canvas => {
            const {PondRenderer} = await import(canvas.dataset.engine);
            const render = PondRenderer.prototype.render;
            PondRenderer.prototype.render = function (pond) {
                window.pondState = { count: pond.creatures.filter(k => !k.leaving).length, feed: pond.pellets.length,
                    palette: this.palette.bg, time: pond.time, dim: this.cellDim.some(value => value < 1) };
                return render.call(this, pond);
            };
        }''')
        page.wait_for_function('window.pondState?.time > 0')
        page.wait_for_function('window.pondState?.dim')

    def state():
        return page.evaluate('window.pondState')

    def card_surface(translucent):
        surface = page.locator('.zen-latest-card').evaluate('''card => {
            const style = getComputedStyle(card);
            const color = new OffscreenCanvas(1, 1).getContext('2d');
            color.fillStyle = style.backgroundColor;
            color.fillRect(0, 0, 1, 1);
            return {alpha: color.getImageData(0, 0, 1, 1).data[3], opacity: style.opacity};
        }''')
        assert surface['opacity'] == '1', 'Card text and links must stay fully opaque'
        if translucent:
            assert abs(surface['alpha'] / 255 - 0.70) <= 1 / 255, surface
        else:
            assert surface['alpha'] == 255, surface
        return surface['alpha']

    def absent(url):
        visit(url)
        assert canvas.count() == 0, url
        assert not any(entry in request or engine in request for request in requests), requests

    def save():
        with page.expect_navigation(wait_until='networkidle'):
            page.locator('#zen_save_top').click()
        assert page.locator('.notice-success, .updated').count() > 0

    visit(home)
    workers = browser.new_browser_cdp_session().send('SystemInfo.getProcessInfo')['processInfo']
    assert workers and all(Path(f'/proc/{pid["id"]}/cgroup').read_text() == group for pid in workers)
    assert canvas.get_attribute('data-density') == 'auto' and canvas.get_attribute('data-feed') == '1'
    motion.wait_for()
    assert page.evaluate('''engine => {
        const nav = performance.getEntriesByType('navigation')[0];
        const assets = performance.getEntriesByType('resource').filter(e => new URL(e.name).pathname === engine);
        return assets.length === 1 && new URL(assets[0].name).searchParams.has('ver')
            && nav.loadEventStart > 0 && assets[0].startTime >= nav.loadEventStart;
    }''', engine), 'Decorative engine must have a cache version and wait until the page load event'
    instrument()
    desktop_alpha = card_surface(translucent=True)
    assert state()['count'] == 8 and state()['palette'] == [245, 244, 237], state()
    assert page.evaluate('createdCanvases') == 0, 'Regular pond drawing does not need offscreen theme wipe canvases'
    assert page.evaluate('''() => {
        const e = document.querySelector('#zen-home-pond');
        return new Uint32Array(e.getContext('2d').getImageData(0, 0, e.width, e.height).data.buffer).some(Boolean);
    }'''), 'Canvas did not draw any pixels'
    article = page.locator('.zen-post-title a').first.get_attribute('href')
    assert article and article.startswith(home)
    page.mouse.click(105, 220)
    page.wait_for_function('window.pondState?.feed > 0')
    page.locator('#theme-toggle').click()
    page.locator('#theme-toggle').click()
    page.wait_for_function('window.pondState?.palette.join() === "20,20,19"')
    assert page.evaluate('createdCanvases') == 0, 'Zen changes palettes without a circular wipe'
    card_surface(translucent=True)
    page.emulate_media(reduced_motion='reduce')
    visit(home)
    canvas.wait_for(state='visible')
    instrument()
    assert any(engine in url for url in requests), 'The pool must also load with reduced motion'
    motion.focus()
    page.keyboard.press('Enter')
    assert motion.get_attribute('aria-pressed') == 'false' and motion.evaluate('e => e === document.activeElement')
    canvas.wait_for(state='hidden')
    card_surface(translucent=False)
    stopped = state()['time']
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert state()['time'] == stopped, 'Hidden pond must stop rendering'
    page.keyboard.press('Space')
    canvas.wait_for(state='visible')
    assert motion.get_attribute('aria-pressed') == 'true'
    page.emulate_media(reduced_motion='no-preference')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_function('window.pondState?.count === 3', timeout=20000)
    assert card_surface(translucent=True) == desktop_alpha
    assert page.evaluate('document.documentElement.scrollWidth === innerWidth')
    mobile = context.new_cdp_session(page)
    mobile.send('Emulation.setDeviceMetricsOverride', {
        'width': 390, 'height': 844, 'deviceScaleFactor': 2, 'mobile': True,
    })
    visit(home)
    instrument()
    assert state()['count'] == 3, state()
    assert card_surface(translucent=True) == desktop_alpha
    assert canvas.evaluate('e => e.height === 1688 && e.getBoundingClientRect().height === 844')
    assert page.evaluate('createdCanvases') == 0
    # ResizeObserver runs after animation callbacks, just before paint. A
    # callback that resets the bitmap here exposes an empty frame on resize.
    for height in (783, 844, 796, 844):
        result = canvas.evaluate('''(canvas, height) => new Promise((resolve, reject) => {
            const hasInk = () => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
                .data.some((value, i) => i % 4 === 3 && value > 0);
            const before = {height: canvas.height, ink: hasInk()};
            const observer = new ResizeObserver(() => {
                if (canvas.getBoundingClientRect().height !== height) return;
                observer.disconnect();
                const observed = {height: canvas.height, ink: hasInk()};
                requestAnimationFrame(() => {
                    clearTimeout(deadline);
                    resolve({before, observed, next: {height: canvas.height, ink: hasInk()}});
                });
            });
            const deadline = setTimeout(() => {
                observer.disconnect();
                reject(new Error(`Pond did not resize and repaint at ${height}px`));
            }, 3000);
            observer.observe(canvas);
            requestAnimationFrame(() => { canvas.style.height = `${height}px`; });
        })''', height)
        assert result['before']['ink'] and result['next']['ink'], result
        assert result['next']['height'] == height * 2, result
        assert result['observed']['ink'], f'Background blanked before paint at {height}px: {result}'
    canvas.evaluate("canvas => canvas.style.removeProperty('height')")
    assert page.evaluate('createdCanvases') == 0, 'Resizing must not allocate unused wipe buffers'
    assert canvas.evaluate('''async e => {
        const { Pond, PondRenderer } = await import(e.dataset.engine);
        const output = document.createElement('canvas');
        const palette = { page: [20, 20, 19] };
        const renderer = new PondRenderer(output, { dark: palette, light: palette });
        renderer.resize(80, 60, 2);
        renderer.startReveal(40, 30, palette);
        const { oldCanvas, newCanvas } = renderer.reveal;
        if (createdCanvases !== 3 || oldCanvas.width !== 160 || newCanvas.height !== 120) return false;
        renderer.paintReveal(new Pond([]));
        renderer.endReveal();
        return renderer.reveal === null && renderer.ctx === renderer.visibleCtx;
    }'''), 'Explicit circular wipe must still allocate, paint and release both layers'
    print('PASS mobile-height changes keep a painted background before and after bitmap resize', flush=True)
    if len(sys.argv) > 2:
        page.screenshot(path=str(Path(sys.argv[2]) / 'zen-koi-mobile.png'))
    print('PASS responsive auto population, canvas rendering, feeding, theme and reduced motion', flush=True)

    # Replay the script-tag delay used by WP Rocket on the mobile homepage.
    # No input even when the independent main script has been delayed.
    def delay_until_interaction(route):
        response = route.fetch()
        html = response.text()

        def delay(match):
            tag = match[0]
            if re.search(r'\snowprocket(?=\s|=|>)', tag):
                return tag
            tag = re.sub(r'\stype=["\'][^"\']*["\']', '', tag)
            return tag.replace('<script', '<script type="text/rocketlazyloadscript"', 1).replace(' src=', ' data-rocket-src=')

        html, count = re.subn(r'<script\b[^>]*\sid=["\'](?:zen-main-js|zen-home-pond-js-module)["\'][^>]*>', delay, html)
        assert count == 2, 'Expected the actual homepage module and main script'
        route.fulfill(response=response, body=html)

    page.route(home, delay_until_interaction)
    visit(home)
    assert page.locator('#zen-main-js').get_attribute('type') == 'text/rocketlazyloadscript', 'Delay emulation must be active'
    assert page.locator('#zen-home-pond-js-module').get_attribute('type') == 'module', 'WP Rocket must not defer the pond until touch'
    motion.wait_for()
    instrument()
    assert state()['count'] == 3, state()
    assert canvas.evaluate('''e => new Uint32Array(e.getContext('2d')
        .getImageData(0, 0, e.width, e.height).data.buffer).some(Boolean)'''), 'Pond must paint before any touch'
    if len(sys.argv) > 2:
        page.screenshot(path=str(Path(sys.argv[2]) / 'zen-pond-no-touch.png'))
    page.unroute(home, delay_until_interaction)
    print('PASS mobile pond paints without any input when other scripts wait for interaction', flush=True)

    mobile.send('Emulation.clearDeviceMetricsOverride')
    mobile.detach()
    page.set_viewport_size({'width': 1440, 'height': 960})
    for url in (article, home + '?s=Zen', home + '?cat=1', home + 'page/2/'):
        absent(url)
    context.add_cookies(cookies)
    for density, feed, count in [('few', False, 2), ('many', True, 9)]:
        visit(settings)
        assert page.locator('#zen-options-form').count() == 1
        assert not any(entry in url or engine in url for url in requests)
        page.locator('#zen_pond_density').select_option(density)
        page.locator('#zen_pond_feed').set_checked(feed)
        save()
        assert page.locator('#zen_pond_density').input_value() == density
        assert cli('option', 'get', 'zen_pond_density') == density
        assert cli('option', 'get', 'zen_pond_feed') == str(int(feed))
        context.clear_cookies()
        visit(home)
        instrument()
        assert state()['count'] == count and state()['feed'] == 0, state()
        # Click the words, not the empty part of the excerpt's block.
        text = page.locator('.zen-post-list .zen-post-excerpt').first
        text.scroll_into_view_if_needed()
        point = text.evaluate('''e => {
            const range = document.createRange();
            range.selectNodeContents(e);
            const rect = range.getClientRects()[0];
            return {x: rect.left + 8, y: rect.top + rect.height / 2};
        }''')
        page.mouse.click(point['x'], point['y'])
        page.locator('#search-toggle').click()
        assert page.locator('#search-input').is_visible()
        page.keyboard.press('Escape')
        page.locator('#search-modal').wait_for(state='hidden')
        assert state()['feed'] == 0, 'Reading and search clicks must not feed'
        old = state()['time']
        # Use the viewport gutter, well clear of the sticky header and footer text
        # regardless of any focus-related scroll from closing the search dialog.
        page.mouse.click(40, 420)
        page.wait_for_function('t => window.pondState?.time > t + 0.2', arg=old)
        assert (state()['feed'] > 0) == feed, state()
        context.add_cookies(cookies)
    print('PASS native save and anonymous few/many and feeding toggles; no pond on other routes or admin', flush=True)

    visit(settings)
    page.locator('#zen_show_home_pond').uncheck()
    save()
    assert cli('option', 'get', 'zen_show_home_pond') == '0'
    context.clear_cookies()
    absent(home)
    card_surface(translucent=False)
    context.add_cookies(cookies)
    visit(settings)
    assert not page.locator('#zen_show_home_pond').is_checked()
    assert page.locator('#zen_pond_density').input_value() == 'many' and page.locator('#zen_pond_feed').is_checked()
    page.locator('#zen_show_home_pond').check()
    save()
    assert cli('option', 'get', 'zen_show_home_pond') == '1'
    if len(sys.argv) > 2:
        page.locator('#zen-pond').screenshot(path=str(Path(sys.argv[2]) / 'zen-koi-settings.png'))
    context.clear_cookies()
    visit(home)
    instrument()
    assert state()['count'] == 9, state()
    print('PASS native display switch suppresses markup and requests and preserves density/feeding', flush=True)

    front = cli('post', 'list', '--post_type=page', '--name=front', '--format=ids')
    posts = cli('post', 'list', '--post_type=page', '--name=posts', '--format=ids')
    assert front.isdecimal() and posts.isdecimal() and front != posts
    try:
        cli('option', 'update', 'page_on_front', front)
        cli('option', 'update', 'page_for_posts', posts)
        cli('option', 'update', 'show_on_front', 'page')
        visit(home)
        assert '静态首页' in page.locator('.entry-content').inner_text()
        instrument()
        image = page.locator('.entry-content img[role="button"]').first
        image.click()
        assert page.locator('#lightbox').is_visible()
        old = state()['time']
        page.wait_for_function('t => window.pondState?.time > t + 0.1', arg=old)
        assert state()['feed'] == 0, 'Opening the lightbox must not feed the fish'
        absent(home + 'posts/')
    finally:
        cli('option', 'update', 'show_on_front', 'posts')
        cli('option', 'update', 'page_on_front', '0')
        cli('option', 'update', 'page_for_posts', '0')
    if len(sys.argv) > 2:
        visit(home)
        page.evaluate("localStorage.setItem('zen-theme-mode', 'light')")
        page.reload(wait_until='networkidle')
        instrument()
        page.screenshot(path=str(Path(sys.argv[2]) / 'zen-koi-desktop.png'))
    assert not errors, errors
    print('PASS static homepage only, separate posts index excluded', flush=True)
    browser.close()
