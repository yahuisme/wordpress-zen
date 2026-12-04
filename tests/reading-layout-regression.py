"""Native WordPress rendering: PDF layout, diff contrast, TOC and delayed header tools."""
import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys

from playwright.async_api import async_playwright

root = Path(sys.argv[1]).resolve()
origin = 'http://127.0.0.1:18765'
assert (root / '.zen-isolated-fixture').is_file()
wp = ['php', '/opt/test-tools/wordpress/wp-cli.phar', '--allow-root', f'--path={root / "runtime"}']

def cli(*args):
    return subprocess.check_output([*wp, *args], text=True).strip()

assert json.loads(cli('eval', 'echo wp_json_encode([home_url(), wp_get_environment_type(), realpath(FQDB)]);')) == [origin, 'local', str((root / 'db/zen.sqlite').resolve(strict=True))]
group = Path('/proc/self/cgroup').read_text()
limit = Path('/sys/fs/cgroup') / group.strip().split('::', 1)[1].lstrip('/')
assert int((limit / 'memory.max').read_text()) <= 4 * 1024**3 and (limit / 'memory.swap.max').read_text().strip() == '0'

# Valid minimal PDF served by Playwright at a loopback URL. The Core File block
# still decides whether to show the object, and every layout rule is shipped CSS.
pdf = b'%PDF-1.4\n'
offsets = []
for obj in (b'<</Type/Catalog/Pages 2 0 R>>', b'<</Type/Pages/Count 1/Kids[3 0 R]>>', b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>'):
    offsets.append(len(pdf))
    pdf += f'{len(offsets)} 0 obj\n'.encode() + obj + b'\nendobj\n'
xref = len(pdf)
pdf += b'xref\n0 4\n0000000000 65535 f \n' + b''.join(f'{n:010d} 00000 n \n'.encode() for n in offsets)
pdf += f'trailer\n<</Root 1 0 R/Size 4>>\nstartxref\n{xref}\n%%EOF\n'.encode()
links = '<a href="/audit.pdf">阅读样本.pdf</a><a href="/audit.pdf" class="wp-block-file__button wp-element-button" download>下载</a>'
content = ('<h2>第一节</h2><h3>下一级标题</h3>'
           '<!-- wp:code --><pre class="wp-block-code language-diff"><code>-old line\n+new line</code></pre><!-- /wp:code -->'
           '<!-- wp:file {"displayPreview":true} --><div class="wp-block-file" id="with-preview">'
           '<object class="wp-block-file__embed" data="/audit.pdf" type="application/pdf" style="width:100%;height:160px" aria-label="阅读样本"></object>' + links + '</div><!-- /wp:file -->'
           '<!-- wp:file --><div class="wp-block-file" id="without-preview">' + links + '</div><!-- /wp:file -->' + '<p>末尾内容</p>' * 20)

async def check(post):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path='/usr/lib/chromium/chromium',
            args=['--no-sandbox', '--disable-dev-shm-usage', '--single-process', '--no-zygote'],
            env={**os.environ, 'DBUS_SESSION_BUS_ADDRESS': 'disabled:', 'DBUS_SYSTEM_BUS_ADDRESS': 'disabled:'})
        context = await browser.new_context(viewport={'width': 320, 'height': 640}, reduced_motion='reduce')
        await context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin + '/') else route.abort())
        await context.route('**/audit.pdf', lambda route: route.fulfill(content_type='application/pdf', body=pdf))
        page = await context.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        allow_main, allow_pond, pond_requested = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def hold_main(route):
            await allow_main.wait()
            await route.continue_()

        async def hold_pond(route):
            pond_requested.set()
            await allow_pond.wait()
            await route.continue_()

        await page.route('**/themes/zen/js/main.js?*', hold_main)
        pond_url = '**/themes/zen/assets/js/ascii-pond/pond.js?*'
        await page.route(pond_url, hold_pond)
        try:
            assert (await page.goto(origin + '/', wait_until='commit')).ok
            fallback = page.locator('#search-fallback')
            await fallback.wait_for()
            workers = (await (await browser.new_browser_cdp_session()).send('SystemInfo.getProcessInfo'))['processInfo']
            assert workers and all(Path(f'/proc/{proc["id"]}/cgroup').read_text() == group for proc in workers)
            await page.evaluate('document.fonts.ready')

            async def geometry():
                return await page.evaluate('''() => ['.zen-site-title','.zen-site-header','#main-content'].map(s => {
                    const r = document.querySelector(s).getBoundingClientRect();
                    return [r.x,r.y,r.width,r.height];
                })''')

            assert await fallback.get_attribute('href') == origin + '/?s='
            await fallback.click(trial=True)
            await fallback.focus()
            before = await geometry()
            allow_main.set()
            search = page.locator('#search-toggle')
            await search.wait_for()
            assert await search.evaluate('button => button === document.activeElement'), 'Enhancing search must not discard focus'
            assert before == await geometry(), 'Late main.js moved the homepage layout'
            await asyncio.wait_for(pond_requested.wait(), timeout=8)
            assert await page.locator('#zen-home-pond-toggle').is_hidden()
            allow_pond.set()
            await page.locator('#zen-home-pond-toggle').wait_for()
            assert before == await geometry(), 'Late pond import moved the homepage layout'
            await page.keyboard.press('Enter')
            assert await page.locator('#search-input').evaluate('input => input === document.activeElement')
            await page.keyboard.press('Escape')
            assert await search.evaluate('button => button === document.activeElement')
            print('PASS 320px header geometry with delayed controls and native search', flush=True)
        finally:
            allow_main.set()
            allow_pond.set()
            await page.unroute('**/themes/zen/js/main.js?*', hold_main)
            await page.unroute(pond_url, hold_pond)

        await page.set_viewport_size({'width': 1440, 'height': 880})
        await page.goto(origin + '/?p=' + post, wait_until='networkidle')
        await page.locator('.hljs-addition').wait_for()
        for scheme in ('light', 'dark'):
            await page.emulate_media(color_scheme=scheme)
            await page.wait_for_function('(dark) => document.documentElement.classList.contains("dark") === dark', arg=scheme == 'dark')
            for kind in ('addition', 'deletion'):
                ratio = await page.locator('.hljs-' + kind).evaluate(r'''e => {
                    const luminance = value => value.match(/\d+/g).slice(0,3).map(v => {
                        const x = Number(v) / 255;
                        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
                    }).reduce((sum,x,i) => sum + x * [0.2126,0.7152,0.0722][i], 0);
                    const css = getComputedStyle(e);
                    const a = luminance(css.color), b = luminance(css.backgroundColor);
                    return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
                }''')
                assert ratio >= 4.5, (scheme, kind, ratio)
        print('PASS actual diff tokens meet 4.5:1 on light and dark', flush=True)

        for width in (1440, 390):
            await page.set_viewport_size({'width': width, 'height': 880})
            await page.locator('#with-preview object').wait_for(state='visible')
            for ident in ('with-preview', 'without-preview'):
                file_layout = await page.locator('#' + ident).evaluate('''e => {
                    const [link, download] = e.querySelectorAll(':scope > a');
                    const pdf = e.querySelector('object');
                    const [a,b,box,p] = [link,download,e,pdf].map(n => n?.getBoundingClientRect());
                    return {sameRow:a.top < b.bottom && b.top < a.bottom, pdfFits:!p || (p.width > box.width - 40 && p.bottom <= Math.min(a.top,b.top)), arrow:getComputedStyle(link,'::before').content};
                }''')
                assert file_layout['pdfFits'] and file_layout['sameRow'] == (width == 1440) and file_layout['arrow'] == '"↓"', (width, ident, file_layout)
        print('PASS PDF full-width preview and native filename/download links on desktop and mobile', flush=True)

        await page.set_viewport_size({'width': 1440, 'height': 880})
        h3 = page.locator('#toc-nav .toc-link').nth(1)
        h2 = page.locator('#toc-nav .toc-link').first
        assert await h3.evaluate('e=>parseFloat(getComputedStyle(e).paddingLeft)') > await h2.evaluate('e=>parseFloat(getComputedStyle(e).paddingLeft)')
        paddings = await h3.evaluate('''e=>{const old=e.classList.contains('active');e.classList.remove('active');const a=getComputedStyle(e).paddingLeft;e.classList.add('active');const b=getComputedStyle(e).paddingLeft;e.classList.toggle('active',old);return [a,b]}''')
        assert paddings[0] == paddings[1], paddings
        await page.set_viewport_size({'width': 390, 'height': 360})
        await page.locator('#header-toc-btn').click()
        assert abs(await page.locator('#drawer-toc').evaluate('e=>e.getBoundingClientRect().height - innerHeight')) < 1
        await page.keyboard.press('Escape')
        await page.wait_for_function('document.activeElement.id === "header-toc-btn"')
        assert not errors, errors
        print('PASS TOC indentation, short-screen height and Escape focus return', flush=True)
        await browser.close()

old_name = cli('option', 'get', 'blogname')
post = cli('post', 'create', '--post_status=publish', '--post_title=Zen layout fixture', '--post_content=' + content, '--porcelain')
try:
    cli('option', 'update', 'blogname', '在长标题与窄屏之间寻找恰到好处的阅读空间')
    asyncio.run(check(post))
finally:
    cli('option', 'update', 'blogname', old_name)
    cli('post', 'delete', post, '--force')
