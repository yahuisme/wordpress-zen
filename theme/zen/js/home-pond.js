// Zen's homepage adapter for the locally vendored ascii-pond engine.
const canvas = document.getElementById('zen-home-pond');
const toggle = document.getElementById('zen-home-pond-toggle');

if (canvas && toggle && 'ResizeObserver' in window && 'IntersectionObserver' in window) {
    const root = document.documentElement;
    const forcedColors = matchMedia('(forced-colors: active)');
    const icon = toggle.querySelector('i');
    let enabled = true;
    const canRun = () => enabled && !forcedColors.matches;
    const isLight = () => !root.classList.contains('dark');
    const density = new Map([
        ['few', { count: 2, young: 0 }],
        ['many', { count: 6, young: 3 }],
    ]);
    // Match Zen's light and dark page backgrounds (--zen-bg).
    const light = [245, 244, 237], dark = [20, 20, 19];
    let instance, loading;
    const appearance = new MutationObserver(() => instance?.setTheme(isLight()));

    async function update() {
        if (!canRun()) {
            appearance.disconnect();
            instance?.destroy();
            instance = null;
            canvas.hidden = true;
            document.body.classList.remove('zen-pond-active');
            return;
        }
        if (instance || loading || document.hidden || !canvas.getContext('2d')) return;

        loading = true;
        try {
            const { mount } = await import(canvas.dataset.engine || '../assets/js/ascii-pond/pond.js');
            if (!canRun() || document.hidden) return;
            // The engine measures the canvas during mount; keep it hidden until the import resolves.
            canvas.hidden = false;
            instance = mount(canvas, {
                species: [{ type: 'koi', ...density.get(canvas.dataset.density) }],
                theme: isLight() ? 'light' : 'dark',
                palette: { light: { page: light, bg: light }, dark: { page: dark, bg: dark } },
                feed: canvas.dataset.feed === '1',
                avoid: '.zen-masthead, .zen-index-heading, .zen-latest-label, .zen-post-title, .zen-post-meta, .zen-post-excerpt, .zen-article-header, .entry-content, .zen-site-footer > div',
                ignore: 'a, button, input, textarea, select, label, summary, img, picture, audio, video, iframe, .zen-audio-player, [role="slider"], [role="button"], [contenteditable], [data-pond-ignore], .zen-site-header, #wpadminbar, #search-modal, #lightbox, [role="dialog"]',
            });
            document.body.classList.add('zen-pond-active');
            appearance.observe(root, { attributeFilter: ['class'] });
            toggle.hidden = false;
        } catch {
            // If mounting fails after revealing the canvas, leave the page in its original state.
            canvas.hidden = true;
        } finally {
            loading = false;
        }
    }

    // An unavailable decorative asset must not affect navigation or content.
    const refresh = () => update().catch(() => {});
    toggle.addEventListener('click', () => {
        enabled = !enabled;
        toggle.setAttribute('aria-pressed', String(enabled));
        icon?.classList.toggle('ph-pause', enabled);
        icon?.classList.toggle('ph-play', !enabled);
        refresh();
    });
    const start = () => {
        forcedColors.addEventListener('change', refresh);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) refresh();
        });
        refresh();
    };
    // Do not compete with the homepage's first load for a decorative effect.
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
}
