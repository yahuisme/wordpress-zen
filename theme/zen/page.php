<?php get_header(); ?>

<?php if (have_posts()) : while (have_posts()) : the_post();
// Use a short, readable slug as the eyebrow, never an encoded URL or a duplicate title.
$zen_title = zen_post_title();
$zen_slug = (string) get_post_field('post_name', get_the_ID(), 'raw');
$zen_label = ucwords(str_replace('-', ' ', $zen_slug));
if (strlen($zen_slug) > 32 || !preg_match('/^[a-z]+(?:-[a-z]+)*$/i', $zen_slug) || strcasecmp($zen_label, $zen_title) === 0) {
    $zen_label = 'Page';
}
?>
<header class="zen-directory-heading">
    <p class="zen-directory-kicker" lang="en" aria-hidden="true"><?php echo esc_html($zen_label); ?></p>
    <h1 id="zen-page-title" class="zen-directory-title"><?php echo esc_html($zen_title); ?></h1>
</header>

<div class="zen-reading-shell zen-page-shell">
    <article aria-labelledby="zen-page-title" class="zen-page-body focus:outline-none entry-content">
        <?php the_content(); ?>
    </article>

    <?php zen_content_page_links(); ?>

    <?php
    if (comments_open() || get_comments_number()) :
        comments_template();
    endif;
    ?>
</div>

<?php endwhile; endif; ?>

<?php get_footer(); ?>
