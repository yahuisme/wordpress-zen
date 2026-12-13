"""Native audio cancellation, TOC keyboard focus and nonblocking highlight loading."""
from pathlib import Path
import json
import os
import re
import subprocess
import sys
import wave
from playwright.sync_api import sync_playwright

root = Path(sys.argv[1]).resolve()
selection = sys.argv[2] if len(sys.argv) > 2 else 'all'
cases = ('audio', 'audio-ltr', 'audio-rtl', 'audio-volume', 'modal-visibility', 'focus-return', 'toc', 'toc-race', 'highlight', 'highlight-failure')
assert selection == 'all' or selection in cases
assert (root / 'runtime/wp-load.php').is_file() and (root / 'db/zen.sqlite').is_file()
origin = 'http://127.0.0.1:18765'
cli = ['php', '/opt/test-tools/wordpress/wp-cli.phar', '--allow-root', '--path=' + str(root / 'runtime')]
def wp(*args):
    result = subprocess.run(cli + list(args), capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()
assert json.loads(wp('eval', 'echo wp_json_encode([wp_get_environment_type(),home_url(),FQDB]);')) == ['local', origin, str((root / 'db/zen.sqlite').resolve())]
media = root / 'evidence/native-interaction.wav'
with wave.open(str(media), 'wb') as stream:
    stream.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
    stream.writeframes(b'\x00\x00' * 16000)
content = '<h2 id="first">First chapter</h2><p><a href="#middle">First link</a></p>' + '<p>Native scrolling content.</p>' * 30
content += '<h2 id="middle">Middle chapter</h2><p><a id="middle-link" href="#end">Next native focus target</a></p><pre><code class="language-js">const quiet = 42;</code></pre><audio id="native-audio" controls preload="none" src="/native-interaction.wav"></audio><h2 id="end">End</h2>'
if selection in ('all', 'toc'):
    content = content.replace('<p>Native scrolling content.</p>', '<h4 id="detail">Section detail</h4>', 1)
    content += '<h2 id="long-heading">' + 'LongUnbrokenHeading' * 8 + '</h2>'
if selection in ('all', 'modal-visibility', 'focus-return'):
    attachment = int(json.loads((root / 'fixture.json').read_text())['media'][0])
    image_url = wp('eval', f'echo wp_get_attachment_url({attachment});')
    assert image_url.startswith(origin + '/')
    content += '<p><img id="native-lifecycle-image" src="' + image_url + '" alt="Native modal image"></p>'
post = wp('post', 'create', '--post_title=Native interaction regression', '--post_status=publish', '--post_content=' + content, '--porcelain')
rows = []
errors = []
def record(name, passed, detail=None):
    rows.append({'name': name, 'passed': bool(passed), 'detail': detail})
try:
    if selection in ('all', 'focus-return'):
        assert wp('option', 'get', 'thread_comments') == '1', 'Enable native threaded replies in the fixture'
        wp('post', 'update', post, '--comment_status=open')
        wp('comment', 'create', '--comment_post_ID=' + post, '--comment_author=Fixture reader',
           '--comment_content=Fixture reply target', '--comment_approved=1', '--porcelain')
    with sync_playwright() as playwright:
        group = Path('/proc/self/cgroup').read_text()
        control = Path('/sys/fs/cgroup') / group.strip().split('::/', 1)[1]
        ancestors = [p for p in (control, *control.parents) if (p / 'memory.max').is_file()]
        assert any((limit := (p / 'memory.max').read_text().strip()).isdigit()
                   and int(limit) <= 4 * 1024**3
                   and (p / 'memory.swap.max').read_text().strip() == '0' for p in ancestors)
        for case in (cases if selection == 'all' else (selection,)):
            browser = playwright.chromium.launch(
                executable_path='/usr/lib/chromium/chromium',
                args=['--no-sandbox', '--disable-dev-shm-usage', '--single-process', '--no-zygote'],
                env={**os.environ, 'DBUS_SESSION_BUS_ADDRESS': 'disabled:', 'DBUS_SYSTEM_BUS_ADDRESS': 'disabled:'},
            )
            context = browser.new_context(viewport={'width': 390, 'height': 900}, reduced_motion='reduce',
                                          is_mobile=case == 'focus-return', has_touch=case == 'focus-return')
            if case == 'modal-visibility':
                # Simulate only an absent legacy API; DOM layout, CSS and keyboard remain native.
                context.add_init_script('Element.prototype.checkVisibility = undefined;')
            held = []
            def route_request(route):
                url = route.request.url
                if case == 'audio-rtl' and route.request.is_navigation_request():
                    response = route.fetch()
                    document = re.sub(r'<html\b([^>]*)>', lambda m: '<html dir="rtl"' + re.sub(r'\sdir="[^"]*"', '', m[1]) + '>', response.text(), count=1)
                    route.fulfill(response=response, body=document)
                elif case in ('audio-ltr', 'audio-rtl', 'audio-volume') and '/native-interaction.wav' in url:
                    payload = media.read_bytes()
                    start, end = 0, len(payload) - 1
                    requested_range = route.request.headers.get('range')
                    if requested_range:
                        first, last = requested_range.removeprefix('bytes=').split('-', 1)
                        start = int(first or 0)
                        end = min(int(last) if last else end, end)
                    headers = {'Accept-Ranges': 'bytes', 'Content-Type': 'audio/wav'}
                    if requested_range:
                        headers['Content-Range'] = f'bytes {start}-{end}/{len(payload)}'
                    route.fulfill(status=206 if requested_range else 200, headers=headers, body=payload[start:end+1])
                elif case == 'highlight-failure' and '/highlight.min.js' in url:
                    route.abort()
                elif (case == 'highlight' and '/highlight.min.js' in url) or '/native-interaction.wav' in url:
                    held.append(route)
                elif url.startswith(origin + '/') or url.startswith('data:'):
                    route.continue_()
                else:
                    route.abort()
            context.route('**/*', route_request)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(origin + '/?p=' + post, wait_until='commit' if case == 'highlight' else 'domcontentloaded')
            processes = browser.new_browser_cdp_session().send('SystemInfo.getProcessInfo')['processInfo']
            assert processes and all(Path(f'/proc/{p["id"]}/cgroup').read_text() == group for p in processes)
            page.wait_for_selector('#search-toggle')
            page.wait_for_timeout(200)
            if case == 'modal-visibility':
                assert page.evaluate('typeof Element.prototype.checkVisibility') == 'undefined'
                image = page.locator('#native-lifecycle-image')
                image.evaluate('e=>e.decode()')
                for owner, container, first, last in (
                    ('search', '#search-modal', '#search-close', '.zen-search-submit'),
                    ('drawer', '#drawer-toc', '#drawer-toc-close', '#drawer-toc-nav a:last-child'),
                    ('lightbox', '#lightbox', '#lightbox-close', '#lightbox-close'),
                ):
                    if owner == 'search': page.locator('#search-toggle').click()
                    elif owner == 'drawer': page.locator('#header-toc-btn').click()
                    else: image.click()
                    page.wait_for_timeout(350)
                    page.locator(container).evaluate('''e=>{
                        for(const value of ['display:none','visibility:hidden']){
                            const b=document.createElement('button');b.type='button';b.style.cssText=value;b.textContent='Hidden control';e.append(b);
                        }
                    }''')
                    page.locator(first).focus()
                    page.keyboard.press('Shift+Tab')
                    record(owner + ' legacy reverse Tab skips CSS-hidden controls', page.locator(last).evaluate('e=>e===document.activeElement'))
                    page.keyboard.press('Tab')
                    record(owner + ' legacy forward Tab wraps to visible first control', page.locator(first).evaluate('e=>e===document.activeElement'))
                    page.keyboard.press('Escape')
                    page.wait_for_timeout(350)
                context.add_cookies(json.loads((root / 'cookies.json').read_text()))
                assert page.goto(origin + '/?p=' + post, wait_until='networkidle').ok
                toolbar = page.locator('#wpadminbar')
                assert toolbar.is_visible()
                for trigger, selector in (('#header-toc-btn', '#drawer-toc'), ('#native-lifecycle-image', '#lightbox'), ('#search-toggle', '#search-modal')):
                    page.locator(trigger).click()
                    dialog = page.locator(selector)
                    assert dialog.evaluate('''e => {
                        const bar = document.getElementById('wpadminbar');
                        return bar.inert && Number(getComputedStyle(e).zIndex) > Number(getComputedStyle(bar).zIndex);
                    }'''), selector
                    page.keyboard.press('Escape')
                    assert toolbar.evaluate('e => !e.inert')
                    assert page.locator(trigger).evaluate('e => document.activeElement === e')
                    record(selector + ' paints above the toolbar until Escape', True)
            elif case == 'focus-return':
                article_url = origin + '/?p=' + post
                page.set_default_timeout(5000)
                for owner, trigger_selector, close_selector in (
                    ('search', '#search-toggle', '#search-close'),
                    ('drawer', '#header-toc-btn', '#drawer-toc-close'),
                    ('lightbox', '#native-lifecycle-image', '#lightbox-close'),
                    ('reply', '.comment-reply-link', '#cancel-comment-reply-link'),
                ):
                    response = page.goto(article_url, wait_until='domcontentloaded')
                    assert response.status == 200, (owner, response.status, response.url, page.title())
                    trigger = page.locator(trigger_selector)
                    close = page.locator(close_selector)
                    if owner == 'lightbox':
                        trigger.evaluate('e=>e.decode()')
                    trigger.tap()
                    close.focus()
                    page.keyboard.press('Shift')
                    assert close.evaluate('e=>e.matches(":focus-visible")'), owner
                    # Emulate a tap that does not move native focus before click.
                    close.evaluate('e=>e.addEventListener("mousedown", event=>event.preventDefault(), {once:true})')
                    close.tap()
                    page.wait_for_function('s=>document.querySelector(s)===document.activeElement', arg=trigger_selector)
                    record(owner + ' pointer close restores focus without inherited outline',
                           trigger.evaluate('e=>getComputedStyle(e).outlineStyle==="none"'))
                    trigger.press('Enter')
                    if owner == 'reply':
                        close.press('Enter')
                    else:
                        page.keyboard.press('Escape')
                    page.wait_for_function('s=>document.querySelector(s)===document.activeElement', arg=trigger_selector)
                    record(owner + ' keyboard close restores visible focus',
                           trigger.evaluate('e=>getComputedStyle(e).outlineStyle!=="none"'))
                    if owner in ('search', 'drawer'):
                        page.emulate_media(reduced_motion='no-preference')
                        trigger.tap()
                        page.wait_for_function('s=>document.querySelector(s).getAttribute("aria-expanded")==="true"', arg=trigger_selector)
                        close.tap()
                        page.keyboard.press('Tab')
                        assert trigger.evaluate('e=>e!==document.activeElement'), 'Tab must precede the delayed handoff'
                        page.wait_for_function('s=>document.querySelector(s)===document.activeElement', arg=trigger_selector)
                        record(owner + ' Tab during a pointer close retains the keyboard cue',
                               trigger.evaluate('e=>getComputedStyle(e).outlineStyle!=="none"'))
                        page.emulate_media(reduced_motion='reduce')
                page.goto(origin + '/', wait_until='domcontentloaded')
                close = page.locator('#search-close')
                for selector, pseudo in (('.zen-latest-card .zen-post-title-link', '::after'),
                                         ('.zen-pagination a', None)):
                    trigger = page.locator(selector).first
                    trigger.focus()
                    page.keyboard.press('Tab')
                    page.keyboard.press('Shift+Tab')
                    outline = '(e, pseudo)=>getComputedStyle(e,pseudo).outlineStyle'
                    assert trigger.evaluate('e=>e===document.activeElement')
                    assert trigger.evaluate(outline, pseudo) != 'none', selector
                    page.keyboard.press('Control+k')
                    close.focus()
                    close.evaluate('e=>e.addEventListener("mousedown", event=>event.preventDefault(), {once:true})')
                    close.tap()
                    page.wait_for_function('s=>document.querySelector(s)===document.activeElement', arg=selector)
                    record(selector + ' does not regain an outline after pointer dismissal of shortcut search',
                           trigger.evaluate(outline, pseudo) == 'none')
            elif case == 'audio-volume':
                for silent in ('muted', 'zero-volume'):
                    if silent == 'zero-volume':
                        page.reload(wait_until='domcontentloaded')
                    audio = page.locator('#native-audio')
                    player = page.locator('#native-audio + .zen-audio-player')
                    player.locator('button').click()
                    page.wait_for_function('document.querySelector("#native-audio").readyState>=1 && !document.querySelector("#native-audio").paused')
                    audio.evaluate('e=>{e.pause();e.volume=0.5}')
                    page.wait_for_timeout(100)
                    record(silent + ' audible-volume positive control keeps custom owner', player.count() == 1 and audio.evaluate('e=>getComputedStyle(e).display==="none"'))
                    player.locator('button' if silent == 'muted' else '[role="slider"]').focus()
                    audio.evaluate('(e,silent)=>{if(silent==="muted")e.muted=true;else e.volume=0;}', silent)
                    page.wait_for_function('getComputedStyle(document.querySelector("#native-audio")).display!=="none"')
                    record(silent + ' restores one native control owner and focused audio', player.count() == 0 and audio.evaluate('e=>e===document.activeElement && e.controls'))
                    audio.evaluate('e=>{e.muted=false;e.volume=1;}')
                    page.wait_for_timeout(100)
                    record(silent + ' later changes do not resurrect removed custom player', player.count() == 0)
            elif case in ('audio-ltr', 'audio-rtl'):
                player = page.locator('#native-audio + .zen-audio-player')
                player.locator('button').click()
                page.wait_for_function('document.querySelector("#native-audio").readyState>=1')
                audio = page.locator('#native-audio')
                audio.evaluate('e=>e.pause()')
                slider = player.locator('.zen-audio-progress-container')
                assert slider.evaluate('e=>getComputedStyle(e).direction') == case.removeprefix('audio-')
                slider.press('Home')
                slider.press('ArrowUp')
                time = audio.evaluate('e=>e.currentTime')
                record(case + ' keyboard seeks within a two-second clip', 0 < time < 2, time)
                slider.press('End')
                record(case + ' End still reaches the end', audio.evaluate('e=>e.currentTime === e.duration'))
                for x, expected in ((0.25, 0.25), (0.75, 0.75)):
                    box = slider.bounding_box()
                    slider.click(position={'x': box['width']*x, 'y':box['height']/2})
                    ratio = audio.evaluate('e=>e.currentTime/e.duration')
                    expected = 1-expected if case == 'audio-rtl' else expected
                    record(case + f' click {x} follows visible fill', abs(ratio-expected)<0.04, ratio)
            elif case == 'highlight':
                page.locator('#search-toggle').click()
                page.wait_for_timeout(220)
                record('search usable while highlighter response pending', page.locator('#search-toggle').get_attribute('aria-expanded') == 'true')
                page.keyboard.press('Escape')
                page.wait_for_timeout(400)
                for route in held:
                    route.continue_()
                page.wait_for_load_state('domcontentloaded')
                page.locator('pre').scroll_into_view_if_needed()
                page.wait_for_function('document.querySelector("pre code").dataset.highlighted === "yes"')
                record('late highlighter enhances code', page.locator('pre code.hljs').count() == 1)
                record('copy control remains available', page.locator('.zen-code-copy').is_visible())
            elif case == 'highlight-failure':
                page.locator('#search-toggle').click()
                page.wait_for_timeout(220)
                record('search survives unavailable highlighter', page.locator('#search-toggle').get_attribute('aria-expanded') == 'true')
                page.keyboard.press('Escape')
                page.wait_for_timeout(400)
                page.locator('pre').scroll_into_view_if_needed()
                record('plain code and copy survive unavailable library', page.locator('pre code').inner_text() == 'const quiet = 42;' and page.locator('.zen-code-copy').is_visible())
            elif case == 'toc-race':
                page.emulate_media(reduced_motion='no-preference')
                page.locator('#header-toc-btn').click()
                page.wait_for_timeout(350)
                page.evaluate('''()=>{window.__chapterChoices=[];document.querySelector('#drawer-toc-nav').addEventListener('click',e=>{
                    if(e.target.closest('a'))window.__chapterChoices.push({time:performance.now(),trusted:e.isTrusted});
                })}''')
                page.locator('#drawer-toc-nav a[href="#first"]').focus()
                page.keyboard.press('Enter')
                page.locator('#drawer-toc-nav a[href="#middle"]').focus()
                page.keyboard.press('Enter')
                choices=page.evaluate('window.__chapterChoices')
                assert len(choices)==2 and all(item['trusted'] for item in choices) and choices[1]['time']-choices[0]['time']<300, choices
                page.wait_for_timeout(400)
                record('rapid chapter choices retain the last native fragment and focus', page.evaluate('location.hash==="#middle" && document.activeElement.id==="middle"'))
                page.keyboard.press('Tab')
                record('next Tab follows the last selected chapter', page.evaluate('document.activeElement.id==="middle-link"'))
                page.locator('#header-toc-btn').click()
                page.wait_for_timeout(350)
                page.keyboard.press('Escape')
                page.wait_for_timeout(350)
                record('reopening and Escape do not reuse an old chapter focus', page.evaluate('document.activeElement.id==="header-toc-btn"'))
            elif case == 'toc':
                page.goto(page.url + '#detail')
                page.wait_for_function('window.scrollY > 0')
                record('ordinary article anchors clear the sticky header', page.evaluate('''() => {
                    const top = document.querySelector('#detail').getBoundingClientRect().top;
                    return top >= document.querySelector('.zen-site-header').getBoundingClientRect().bottom && top < innerHeight;
                }'''))
                page.locator('#header-toc-btn').click()
                page.wait_for_timeout(350)
                long_link = page.locator('#drawer-toc-nav a[href="#long-heading"]')
                record('unbroken heading wraps within the drawer without clipping', long_link.evaluate('''link=>{
                    const text = document.createRange();
                    text.selectNodeContents(link);
                    const lines = [...text.getClientRects()];
                    const box = link.getBoundingClientRect();
                    return lines.length > 1 && lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1);
                }'''))
                page.locator('#drawer-toc-nav a[href="#middle"]').focus()
                page.keyboard.press('Enter')
                page.wait_for_timeout(400)
                record('chapter selection focuses destination', page.evaluate('location.hash==="#middle" && document.activeElement.id==="middle"'))
                page.keyboard.press('Tab')
                record('next Tab follows selected chapter', page.evaluate('document.activeElement.id==="middle-link"'))
                page.locator('#header-toc-btn').click()
                page.wait_for_timeout(350)
                page.keyboard.press('Escape')
                page.wait_for_timeout(350)
                record('Escape restores directory trigger', page.evaluate('document.activeElement.id==="header-toc-btn"'))
            else:
                button = page.locator('#native-audio + .zen-audio-player .zen-audio-btn')
                button.click()
                page.wait_for_timeout(80)
                pending = page.locator('#native-audio').evaluate('e=>!e.paused&&e.readyState===0')
                button.click()
                page.wait_for_timeout(120)
                record('pending native play was cancelled', pending and page.locator('#native-audio').evaluate('e=>e.paused'))
                record('AbortError keeps one custom player', page.locator('#native-audio').evaluate('e=>getComputedStyle(e).display==="none"&&e.nextElementSibling.getBoundingClientRect().height>0'))
                for route in held:
                    route.fulfill(status=200, content_type='audio/wav', body=media.read_bytes())
                # A separate real format failure must leave only the native fallback.
                page.evaluate('''()=>{const a=document.querySelector('#native-audio');a.src='data:audio/wav;base64,bm90LWF1ZGlv';a.load();}''')
                # The native error event itself may already remove the custom owner.
                page.wait_for_function('getComputedStyle(document.querySelector("#native-audio")).display!=="none"')
                record('real media failure has one native fallback', page.locator('#native-audio').evaluate('e=>getComputedStyle(e).display!=="none"&&(!e.nextElementSibling||!e.nextElementSibling.classList.contains("zen-audio-player")||e.nextElementSibling.getBoundingClientRect().height===0)'))
            browser.close()
finally:
    wp('post', 'delete', post, '--force')
record('no unexpected script errors', not errors, errors)
(root / ('evidence/native-interaction-' + selection + '.json')).write_text(json.dumps(rows, indent=2))
print(json.dumps(rows))
assert rows and all(row['passed'] for row in rows), 'Native interaction regression'
print('NATIVE_INTERACTION_COMPLETE', len(rows))
