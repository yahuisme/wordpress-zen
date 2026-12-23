<?php
// Buffer only the prefix so Core still processes header/featured media before body media.
$zen_show_toc = zen_get_option('zen_show_toc');
if ($zen_show_toc) ob_start();
get_header(null, array('zen_show_toc' => $zen_show_toc));
?>
<?php if (have_posts()) : while (have_posts()) : the_post(); ?>
<?php $zen_locked = post_password_required(); ?>

<div class="zen-reading-shell">
    <header class="zen-article-header">
        <h1 id="zen-article-title" class="zen-article-title"><?php echo esc_html(zen_post_title()); ?></h1>
        <?php $zen_deck = !$zen_locked && has_excerpt() ? zen_display_excerpt(get_the_excerpt()) : ''; ?>
        <?php if ($zen_deck !== '') : ?><p class="zen-article-deck"><?php echo $zen_deck; // Escaped by zen_display_excerpt(). ?></p><?php endif; ?>
        <div class="zen-post-meta">
            <?php zen_posted_on_link(); ?>
            <?php $cat = zen_get_primary_category(); ?>
            <?php if ($cat) : ?>
            <a href="<?php echo esc_url(get_category_link($cat->term_id)); ?>" class="zen-meta-field zen-meta-category zen-ui-link"><?php echo esc_html($cat->name); ?></a>
            <?php endif; ?>
            <?php if (zen_show_reading_count()) : ?>
            <span class="zen-meta-field">浏览次数 <span id="zen-reading-count" class="zen-reading-count" data-post-id="<?php echo esc_attr(get_the_ID()); ?>"><?php echo esc_html(number_format_i18n(zen_get_reading_count())); ?></span></span>
            <?php endif; ?>
            <?php if (!$zen_locked && zen_get_option('zen_show_reading_time')) : ?>
            <span class="zen-meta-field">预计阅读 <?php echo esc_html(zen_get_reading_time()); ?> 分钟</span>
            <?php endif; ?>
        </div>
    </header>

    <?php if ($zen_show_toc) : ?>
    <aside id="toc-container" class="zen-desktop-toc hidden xl:block opacity-0 transition-opacity duration-500" aria-label="文章目录">
        <h2 class="zen-toc-title">目录</h2>
        <nav id="toc-nav" class="custom-scrollbar" aria-label="桌面端目录导航"></nav>
    </aside>
    <div id="toc-overlay" class="fixed inset-0 bg-black/20 dark:bg-black/50 z-[60] hidden transition-opacity opacity-0" aria-hidden="true"></div>
    <aside id="drawer-toc" class="zen-toc-drawer fixed top-0 right-0 w-80 max-w-full z-[70] transform translate-x-full transition-transform duration-300 flex flex-col" role="dialog" aria-modal="true" aria-labelledby="drawer-toc-title" inert>
        <div class="zen-toc-drawer-header flex items-center justify-between p-6">
            <h2 id="drawer-toc-title" class="font-bold">目录</h2>
            <button id="drawer-toc-close" type="button" class="zen-icon-btn" aria-label="关闭目录"><i class="ph ph-x text-xl" aria-hidden="true"></i></button>
        </div>
        <div class="flex-1 overflow-y-auto p-6 custom-scrollbar">
            <nav id="drawer-toc-nav" aria-label="移动端目录导航"></nav>
        </div>
    </aside>
    <?php endif; ?>

    <?php if (!$zen_locked && zen_get_option('zen_show_featured_image') && has_post_thumbnail()) : ?>
    <div class="zen-featured-media">
        <?php
        $zen_reading_width = zen_reading_width();
        $zen_featured_sizes = '(max-width: 639.98px) min(calc(100vw - 56px), ' . $zen_reading_width . 'px), min(calc(100vw - 64px), ' . $zen_reading_width . 'px)';
        the_post_thumbnail('large', array('class' => 'zen-featured-image', 'sizes' => $zen_featured_sizes));
        ?>
    </div>
    <?php endif; ?>

    <?php
    if ($zen_show_toc) {
        $zen_prefix = ob_get_clean();
        ob_start();
        the_content();
        $zen_content = ob_get_clean();
        // Skip tokenizing long articles with no candidate headings. Verify matches with Core.
        $zen_tags = stripos($zen_content, '<h2') !== false || stripos($zen_content, '<h3') !== false
            ? new WP_HTML_Tag_Processor($zen_content) : null;
        while ($zen_tags && $zen_tags->next_tag()) {
            if (in_array($zen_tags->get_tag(), array('H2', 'H3'), true)) {
                $zen_header_tags = new WP_HTML_Tag_Processor($zen_prefix);
                while ($zen_header_tags->next_tag('BUTTON')) {
                    if ('header-toc-btn' !== $zen_header_tags->get_attribute('id')) continue;
                    $zen_header_tags->add_class('zen-toc-pending');
                    $zen_prefix = $zen_header_tags->get_updated_html();
                    break;
                }
                break;
            }
        }
        echo $zen_prefix; // Already rendered by the native template pipeline.
    }
    ?>
    <article id="post-content" aria-labelledby="zen-article-title" class="focus:outline-none entry-content<?php if (zen_get_option('zen_grayscale_images')) echo ' zen-grayscale-images'; ?>">
        <?php if ($zen_show_toc) echo $zen_content; else the_content(); ?>
    </article>
    <?php zen_content_page_links(); ?>

    <?php
    $zen_author = get_the_author();
    $zen_license = zen_get_option('zen_copyright_license');
    $zen_license_info = is_string($zen_license) && 'none' !== $zen_license ? (zen_copyright_licenses()[$zen_license] ?? null) : null;
    ?>
    <?php if (zen_get_option('zen_show_updated_date') || $zen_author !== '' || $zen_license_info) : ?>
    <aside class="zen-article-notes text-sm text-gray-600 dark:text-gray-400" aria-label="文章说明">
        <?php if (zen_get_option('zen_show_updated_date')) : ?>
        <div>最后更新：<time class="zen-post-date" datetime="<?php echo esc_attr(get_the_modified_date('c')); ?>"><?php echo esc_html(get_the_modified_date(zen_post_date_format())); ?></time></div>
        <?php endif; ?>
        <?php if ($zen_author !== '') : ?><div>本文作者：<?php echo esc_html($zen_author); ?></div><?php endif; ?>
        <?php if ($zen_license_info) : ?>
        <div>本文链接：<a href="<?php echo esc_url(get_permalink()); ?>" class="zen-ui-link zen-permalink"><?php echo esc_html(get_permalink()); ?></a></div>
        <div>版权声明：除特别声明外，本站文章<?php if ($zen_license_info[1]) : ?>采用 <a href="<?php echo esc_url($zen_license_info[1]); ?>" target="_blank" rel="license noopener noreferrer" class="zen-ui-link" aria-label="<?php echo esc_attr($zen_license_info[0] . ' (在新窗口打开)'); ?>"><?php echo esc_html($zen_license_info[0]); ?></a> 许可协议。<?php else : ?><?php echo esc_html($zen_license_info[0]); ?>。<?php endif; ?></div>
        <?php endif; ?>
    </aside>
    <?php endif; ?>

    <?php $tags = zen_get_option('zen_show_tags') ? get_the_tags() : false; ?>
    <?php if (is_array($tags) && $tags) : ?>
    <div class="zen-post-taxonomy">
        <div class="zen-taxonomy-row">
            <span class="zen-meta-label">标签</span>
            <div class="zen-tag-list">
                <?php foreach ($tags as $tag) : ?>
                <a href="<?php echo esc_url(get_tag_link($tag->term_id)); ?>" rel="tag" class="zen-tag-pill">#<?php echo esc_html($tag->name); ?></a>
                <?php endforeach; ?>
            </div>
        </div>
    </div>
    <?php endif; ?>

    <?php if (zen_get_option('zen_show_post_navigation')) : ?>
    <?php $previous_post = get_previous_post(); $next_post = get_next_post(); ?>
    <?php if ($previous_post || $next_post) : ?>
    <nav class="zen-post-navigation" aria-label="文章导航">
        <div class="zen-post-nav-previous">
            <?php if ($previous_post) : ?>
            <a href="<?php echo esc_url(get_permalink($previous_post)); ?>" rel="prev" class="zen-ui-link">
                <span class="zen-post-nav-label">上一篇</span>
                <span class="zen-post-nav-title"><?php echo esc_html(zen_post_title($previous_post)); ?></span>
            </a>
            <?php endif; ?>
        </div>
        <div class="zen-post-nav-next">
            <?php if ($next_post) : ?>
            <a href="<?php echo esc_url(get_permalink($next_post)); ?>" rel="next" class="zen-ui-link">
                <span class="zen-post-nav-label">下一篇</span>
                <span class="zen-post-nav-title"><?php echo esc_html(zen_post_title($next_post)); ?></span>
            </a>
            <?php endif; ?>
        </div>
    </nav>
    <?php endif; endif; ?>
    <?php if (comments_open() || get_comments_number()) comments_template(); ?>
</div>
<?php endwhile; elseif ($zen_show_toc) : echo ob_get_clean(); endif; ?>
<?php get_footer(); ?>
