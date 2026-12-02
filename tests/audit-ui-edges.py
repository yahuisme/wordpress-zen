"""Native narrow-screen media, comments, search text and modal regressions."""
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright

root = Path(sys.argv[1]).resolve()
origin = 'http://127.0.0.1:18765'
assert (root / '.zen-isolated-fixture').is_file()
assert (root / 'cookies.json').stat().st_mode & 0o077 == 0
group = Path('/proc/self/cgroup').read_text()
control = Path('/sys/fs/cgroup') / group.strip().split('::/', 1)[1]
assert (control / 'memory.max').read_text().strip() == '4294967296'
assert (control / 'memory.swap.max').read_text().strip() == '0'

def wp(*args):
    return subprocess.check_output(['php','/opt/test-tools/wordpress/wp-cli.phar','--allow-root',f'--path={root / "runtime"}',*args], text=True).strip()

assert json.loads(wp('eval','echo wp_json_encode([home_url(),site_url(),wp_get_environment_type(),realpath(FQDB),get_stylesheet()]);')) == [origin,origin,'local',str((root/'db/zen.sqlite').resolve(strict=True)),'zen']
assert (root / 'runtime/tone.wav').is_file(), 'Fixture needs a real WAV file'
image_id = int(json.loads((root / 'fixture.json').read_text())['media'][0])
image = wp('eval', f'echo wp_get_attachment_url({image_id});')
assert image.startswith(origin+'/')
post = wp('post','create','--post_status=publish','--post_title=Isolated mobile audit','--comment_status=open','--porcelain',
    '--post_content='+f'''<h2>Audit section</h2><p><img id="audit-image" style="width:100px;height:66px" src="{image}" alt="Sample"></p>
<!-- wp:cover {{"url":{json.dumps(image)}}} --><div class="wp-block-cover"><img id="audit-cover" class="wp-block-cover__image-background" alt="" src="{image}"/><span aria-hidden="true" class="wp-block-cover__background"></span><div class="wp-block-cover__inner-container"><p>Decorative cover</p></div></div><!-- /wp:cover -->
<!-- wp:audio --><figure class="wp-block-audio"><audio controls preload="none" src="/tone.wav"></audio></figure><!-- /wp:audio -->
<h2>Later section</h2>'''+ '<p>Extra text for scroll positioning.</p>'*26)
assert post.isdecimal()
options = {key:wp('option','get',key) for key in ('thread_comments','thread_comments_depth','page_comments')}
try:
    for key,val in dict(thread_comments='1',thread_comments_depth='10',page_comments='0').items():
        wp('option','update',key,val)
    ids = []
    for n in range(8):
        value=wp('comment','create','--comment_post_ID='+post,'--comment_parent='+(ids[-1] if ids else '0'),
                 '--comment_author=Local Reader','--comment_author_email=reader@example.invalid',
                 '--comment_content=Normal text at depth '+str(n+1),'--comment_approved=1','--porcelain')
        assert value.isdecimal()
        ids.append(value)
    wp('comment','create','--comment_post_ID='+post,'--comment_author=Following Reader',
       '--comment_content='+'<p>Text to preserve room for the browser to scroll.</p>'*25, '--comment_approved=1','--porcelain')
    results = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/lib/chromium/chromium',
            args=['--no-sandbox','--disable-dev-shm-usage','--single-process','--no-zygote'],
            env={**os.environ, 'DBUS_SESSION_BUS_ADDRESS':'disabled:', 'DBUS_SYSTEM_BUS_ADDRESS':'disabled:'})
        context=browser.new_context(viewport={'width':390,'height':844}, reduced_motion='reduce', has_touch=True)
        context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page=context.new_page()
        page.set_default_timeout(6000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        article=f'{origin}/?p={post}'
        def visit(url):
            response=page.goto(url,wait_until='networkidle')
            assert response and response.ok and page.url.startswith(origin+'/')
        visit(article)
        p=browser.new_browser_cdp_session().send('SystemInfo.getProcessInfo')['processInfo']
        assert p and all(Path(f'/proc/{i["id"]}/cgroup').read_text()==group for i in p)
        cover=page.locator('#audit-cover')
        assert cover.count()==1
        results['cover']={k:cover.get_attribute(k) for k in ('role','tabindex','aria-label')}
        cover.focus(); page.keyboard.press('Enter')
        results['cover']['opensLightbox']=page.locator('#lightbox').is_visible()
        page.keyboard.press('Escape')
        assert page.locator('#audit-image').get_attribute('role') == 'button'
        page.locator('#search-toggle').click()
        page.press('#search-input','Escape')
        results['reduced-motion-search']=page.evaluate('''() => ({overflow:document.body.style.overflow,
          ariaExpanded:document.querySelector('#search-toggle').getAttribute('aria-expanded'),
          transition:getComputedStyle(document.querySelector('.zen-search-shell')).transitionDuration,
          focus:document.activeElement.id})''')
        page.locator('#search-modal').wait_for(state='hidden')
        results['reduced-motion-search']['settledFocus']=page.evaluate('document.activeElement.id')
        page.locator('#header-toc-btn').click()
        page.press('#drawer-toc-close', 'Escape')
        results['reduced-motion-drawer'] = page.evaluate('''() => ({overflow:document.body.style.overflow,
            focus:document.activeElement.id, transition:getComputedStyle(document.querySelector('#toc-overlay')).transitionDuration})''')
        page.locator('#toc-overlay').wait_for(state='hidden')
        term='&amp;'
        visit(origin+'/?'+urlencode({'s':term}))
        results['search-literal']={'requested':term,'inline':page.locator('.zen-inline-search input[type=search]').input_value(),
            'dialog':page.locator('#search-input').input_value()}
        page.set_viewport_size({'width':320,'height':844})
        page.route('**/themes/zen/js/main.js?*',lambda r:r.abort())
        visit(article)
        results['audio-no-js']=page.locator('.wp-block-audio audio').evaluate('''e=>({audio:e.getBoundingClientRect().toJSON(),
            figure:e.parentElement.getBoundingClientRect().toJSON(),min:getComputedStyle(e).minWidth,
            viewport:innerWidth,doc:document.documentElement.scrollWidth,native:e.controls})''')
        page.unroute('**/themes/zen/js/main.js?*')
        for width in (320,390):
            page.set_viewport_size({'width':width,'height':844})
            visit(article)
            results[f'comments-{width}']=page.evaluate('''(ids)=>({doc:document.documentElement.scrollWidth, viewport:innerWidth,
              depths:ids.map(id=>{const card=document.querySelector('#div-comment-'+id), h=card.querySelector('.zen-comment-header'),
                 meta=card.querySelector('.zen-comment-meta'), reply=meta.querySelector('.comment-reply-link'), r=reply?.getBoundingClientRect(), b=card.querySelector('.zen-comment-text').getBoundingClientRect();
                 return {width:b.width, header:h.clientWidth, meta:meta.scrollWidth, replyLeft:r?.left,replyRight:r?.right};})})''',ids)
        if results['comments-320']['doc'] <= 320:
            page.set_viewport_size({'width':320,'height':844})
            visit(article)
            reply=page.locator('#div-comment-'+ids[-1]+' .comment-reply-link')
            reply.tap()
            assert page.locator('#comment_parent').input_value() == ids[-1]
            cancel=page.locator('#cancel-comment-reply-link')
            cancel.tap()
            assert page.locator('#comment_parent').input_value() == '0'
        page.set_viewport_size({'width':390,'height':844})
        visit(article+'#comment-'+ids[0]);page.wait_for_function('scrollY>0')
        results['comment-anchor']=page.evaluate('''id=>({anchor:document.getElementById('comment-'+id).getBoundingClientRect().top,
             header:document.querySelector('.zen-site-header').getBoundingClientRect().bottom, scroll:scrollY})''',ids[0])
        results['lightbox']=[]
        for logged,width in ((False,390),(True,390),(True,700)):
            if logged: context.add_cookies(json.loads((root/'cookies.json').read_text()))
            page.set_viewport_size({'width':width,'height':900})
            visit(article)
            assert bool(page.locator('#wpadminbar').count()) == logged
            trigger=page.locator('#audit-image')
            trigger.tap()
            page.locator('#lightbox').wait_for()
            sample=page.locator('#lightbox-close').evaluate('''e=>{const r=e.getBoundingClientRect(), a=document.getElementById('wpadminbar');
              const x=r.x+r.width/2,y=r.y+r.height/2,b=a?.getBoundingClientRect();
              return {x,y,barBottom:b?.bottom ?? null,barInert:a?.inert ?? null,
                hit:e.contains(document.elementFromPoint(x,y)),top:document.elementFromPoint(x,y)?.id ?? null};}''')
            page.touchscreen.tap(sample['x'],sample['y'])
            sample.update(logged=logged,width=width,stillOpen=page.locator('#lightbox').is_visible())
            if sample['stillOpen']:page.keyboard.press('Escape')
            else: assert not page.locator('#lightbox').is_visible()
            results['lightbox'].append(sample)
        assert not errors, errors
        browser.close()
    result=json.dumps(results,ensure_ascii=False,indent=2)
    (root/'evidence/ui-findings.json').write_text(result+'\n')
    checks = {
        'Cover background is not a keyboard control': results['cover']['role'] is None and results['cover']['tabindex'] is None and not results['cover']['opensLightbox'],
        'search immediately unlocks and restores focus without motion': results['reduced-motion-search']['overflow'] != 'hidden' and results['reduced-motion-search']['focus'] == 'search-toggle',
        'drawer immediately unlocks and restores focus without motion': results['reduced-motion-drawer'] == {'overflow':'','focus':'header-toc-btn','transition':'0s'},
        'both search forms preserve literal query': all(value == term for value in results['search-literal'].values()),
        'native audio fits its column without JS': results['audio-no-js']['native'] and results['audio-no-js']['audio']['right'] <= results['audio-no-js']['figure']['right'] + 1,
        'deep comment text and reply controls fit a narrow viewport': all(results[f'comments-{w}']['doc'] <= w+1 and all(c['width'] >= 120 and 0 <= c['replyLeft'] < c['replyRight'] <= w for c in results[f'comments-{w}']['depths']) for w in (320,390)),
        'native comment fragment lands below the sticky header': results['comment-anchor']['anchor'] >= results['comment-anchor']['header'],
        'image control remains usable with or without admin toolbar': all(s['hit'] and not s['stillOpen'] for s in results['lightbox']),
    }
    failed = [name for name, ok in checks.items() if not ok]
    for name, ok in checks.items():
        print(('PASS' if ok else 'FAIL') + ' ' + name)
    assert not failed, failed
finally:
    wp('post','delete',post,'--force')
    for key,val in options.items():wp('option','update',key,val)
