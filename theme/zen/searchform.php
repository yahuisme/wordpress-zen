<?php
if (!defined('ABSPATH')) exit;
// Keep the query literal: existing entities in search text are not HTML markup.
$zen_search_value = htmlspecialchars(get_search_query(false), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
?>
<form role="search" method="get" class="search-form" action="<?php echo esc_url(home_url('/')); ?>"<?php if (!empty($args['aria_label'])) : ?> aria-label="<?php echo esc_attr($args['aria_label']); ?>"<?php endif; ?>>
    <label>
        <span class="screen-reader-text"><?php esc_html_e('输入关键词进行搜索', 'zen'); ?></span>
        <input type="search" class="search-field" placeholder="<?php esc_attr_e('输入关键词', 'zen'); ?>" value="<?php echo $zen_search_value; ?>" name="s">
    </label>
    <input type="submit" class="search-submit" value="<?php esc_attr_e('搜索', 'zen'); ?>">
</form>