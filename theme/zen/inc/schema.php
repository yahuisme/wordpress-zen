<?php
if (!defined('ABSPATH')) exit;

/** Basic metadata shared by the head description and article JSON-LD. */
function zen_description_text($text) {
    $text = zen_space_excerpt_blocks(strip_shortcodes($text));
    return html_entity_decode(wp_strip_all_tags($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function zen_limit_description($text) {
    return zen_trim_visible_text($text, 160);
}

function zen_clean_description($text) {
    return zen_limit_description(zen_description_text($text));
}

/** Keep saved markup order, following public synced patterns without rendering dynamic blocks. */
function zen_visible_block_markup($block, $supports_visibility, $ancestors = array(), $overrides = array()) {
    if ($supports_visibility && false === ($block['attrs']['metadata']['blockVisibility'] ?? null)) return '';
    if ('core/block' === $block['blockName']) {
        $ref = $block['attrs']['ref'] ?? 0;
        if (!is_int($ref) || isset($ancestors[$ref]) || !($pattern = zen_get_published_block_pattern($ref))) return '';
        $ancestors[$ref] = true;
        $saved = $block['attrs']['content'] ?? null;
        if ($saved !== null || $overrides || isset($block['attrs']['overrides'])) {
            $type = WP_Block_Type_Registry::get_instance()->get_registered('core/block');
            $native_context = isset($type->provides_context['pattern/overrides']);
        } else {
            $native_context = true;
        }
        if (!$native_context) {
            // Older Core uses a render context filter and normalizes the legacy `values` map.
            if (is_array($saved)) {
                foreach ($saved as &$item) {
                    if (is_array($item['values'] ?? null) && !wp_is_numeric_array($item['values'])) $item = $item['values'];
                }
                unset($item);
            } else {
                $saved = $block['attrs']['overrides'] ?? $overrides;
            }
        }
        return zen_description_block_markup($pattern->post_content, $supports_visibility, $ancestors, is_array($saved) ? $saved : array());
    }

    $list_text = null;
    if ($overrides) {
        $name_of_block = $block['blockName'];
        $text_attribute = match ($name_of_block) {
            'core/paragraph', 'core/heading' => 'content',
            'core/button' => 'text',
            'core/list-item' => function_exists('get_block_bindings_supported_attributes')
                && in_array('content', get_block_bindings_supported_attributes($name_of_block), true) ? 'content' : null,
            default => null,
        };
        $metadata = $block['attrs']['metadata'] ?? array();
        $name = $metadata['name'] ?? null;
        if ($text_attribute && is_string($name) && $name !== '' && $name !== '0') {
            $source = $metadata['bindings'][$text_attribute]['source'] ?? null;
            if (!isset($metadata['bindings'][$text_attribute]) && version_compare($GLOBALS['wp_version'], '6.6', '>=')) {
                $source = $metadata['bindings']['__default']['source'] ?? null;
            }
            if ($source === 'core/pattern-overrides') {
                $text = $overrides[$name][$text_attribute] ?? null;
                if (is_string($text)) {
                    $text = wp_kses_post($text);
                    if ('core/list-item' !== $name_of_block) return '<p>' . $text . '</p>';
                    $list_text = $text;
                } elseif ($text !== null && 'core/list-item' !== $name_of_block) {
                    return '';
                }
            }
        }
    }

    // Core replaces the item's text before the first child block, not the nested list.
    if ($list_text !== null && !$block['innerBlocks']) return '<li>' . $list_text . '</li>';
    $html = $list_text === null ? '' : '<li>' . $list_text;
    $index = 0;
    foreach ($block['innerContent'] as $part) {
        if (is_string($part)) {
            if ($list_text === null || $index > 0) $html .= $part;
        } else {
            $html .= zen_visible_block_markup($block['innerBlocks'][$index++], $supports_visibility, $ancestors, $overrides);
        }
    }
    return $html;
}

function zen_description_block_markup($content, $supports_visibility, $ancestors = array(), $overrides = array()) {
    return implode('', array_map(static fn($block) => zen_visible_block_markup($block, $supports_visibility, $ancestors, $overrides), parse_blocks($content)));
}

/** Only public singular views should supply metadata to search engines. */
function zen_has_public_singular_metadata($post) {
    return $post && !is_preview() && is_post_publicly_viewable($post) && '' === $post->post_password
        && !post_password_required($post);
}

function zen_meta_description() {
    if (is_singular()) {
        static $last_post, $last_page, $description;
        $post = get_queried_object();
        if (!zen_has_public_singular_metadata($post)) {
            return '';
        }
        $page = (int) get_query_var('page');
        if ($last_post !== $post || $last_page !== $page) {
            $last_page = $page;
            $description = zen_clean_description($post->post_excerpt);
            if ('' === $description) {
                $content = zen_current_page_content($post);
                $supports_visibility = function_exists('wp_render_block_visibility_support');
                if (has_blocks($content) && ($supports_visibility || has_block('core/block', $content))) {
                    $blocks = is_singular('post') && zen_get_option('zen_show_reading_time')
                        ? zen_parse_block_root($content, 'description') : parse_blocks($content);
                    $content = zen_reading_block_text($blocks);
                }
                $description = zen_clean_description($content);
            }
            $last_post = $post;
        }
        return $description;
    }

    if (is_category() || is_tag() || is_tax()) {
        return zen_clean_description(term_description());
    }
    if (is_author()) {
        return zen_clean_description(get_the_author_meta('description', get_queried_object_id()));
    }
    if (is_date()) {
        return zen_clean_description(get_the_archive_title());
    }
    if (is_search()) {
        $query = get_search_query(false);
        if (zen_search_is_blank($query)) return '';
        // The query is plain text, not post markup. The output hook escapes it as an attribute.
        return zen_limit_description('关于“' . $query . '”的搜索结果 - ' . zen_description_text(get_bloginfo('name')));
    }

    if (!is_home() && !is_front_page()) {
        return '';
    }
    $name = get_bloginfo('name');
    $description = get_bloginfo('description');
    return zen_clean_description($name . ('' !== $description ? ' - ' . $description : ''));
}

/**
 * Let common SEO plugins own both outputs; integrations can override ownership.
 * Individual output filters can restore one feature if disabled in the plugin.
 */
function zen_seo_plugin_active() {
    $active = defined('WPSEO_VERSION') || defined('RANK_MATH_VERSION')
        || defined('AIOSEO_VERSION') || defined('SEOPRESS_VERSION');
    return (bool) apply_filters('zen_seo_plugin_active', $active);
}

function zen_output_meta_description() {
    if (!apply_filters('zen_meta_description_enabled', !zen_seo_plugin_active())) {
        return;
    }
    $description = zen_meta_description();
    if ('' !== $description) {
        $paged = (int) get_query_var('paged');
        if ($paged > 1 && (is_home() || is_archive())) {
            $description = zen_limit_description(sprintf(__('第 %d 页', 'zen'), $paged) . ' · ' . $description);
        }
        // Encode literal ampersands too, so the HTML and JSON-LD decode to the same text.
        echo '<meta name="description" content="' . htmlspecialchars($description, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '">' . "\n";
    }
}
add_action('wp_head', 'zen_output_meta_description');

add_filter('document_title_parts', static function ($parts) {
    if (!is_search()) return $parts;
    $query = get_search_query(false);
    if (zen_search_is_blank($query)) {
        // The landing page has a form, not a list of results.
        $parts['title'] = esc_html__('搜索', 'zen');
    } else {
        // Keep Core's translated format and any earlier replacement by plugins.
        $format = __('Search Results for &#8220;%s&#8221;');
        if (($parts['title'] ?? '') === sprintf($format, esc_attr($query))) {
            $parts['title'] = sprintf($format, htmlspecialchars($query, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'));
        }
    }
    return $parts;
});

/** Article JSON-LD. */
function zen_json_ld() {
    if (!apply_filters('zen_json_ld_enabled', !zen_seo_plugin_active())) {
        return;
    }
    if (is_singular('post') && zen_has_public_singular_metadata(get_queried_object())) {
        $post = get_queried_object();

        $author_id = $post->post_author;
        $canonical = wp_get_canonical_url($post) ?: get_permalink($post);
        $headline = trim(html_entity_decode(wp_strip_all_tags(get_the_title($post)), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        $payload = array(
            '@context' => 'https://schema.org',
            '@type' => 'BlogPosting',
            '@id' => explode('#', $canonical, 2)[0] . '#post-content',
            'url' => $canonical,
            'headline' => $headline !== '' ? $headline : __('无标题', 'zen'),
            'inLanguage' => get_bloginfo('language'),
            'datePublished' => get_the_date('c', $post),
            'dateModified' => get_the_modified_date('c', $post),
            'mainEntityOfPage' => array(
                '@type' => 'WebPage',
                '@id' => $canonical,
            ),
        );

        // A post imported without an author must not inherit the current Loop's user.
        $author = $author_id > 0 ? trim(html_entity_decode(get_the_author_meta('display_name', $author_id), ENT_QUOTES | ENT_HTML5, 'UTF-8')) : '';
        if ($author !== '') {
            $payload['author'] = array('@type' => 'Person', 'name' => $author);
            $url = get_author_posts_url($author_id);
            if ($url) $payload['author']['url'] = $url;
        }
        $publisher = trim(html_entity_decode(wp_strip_all_tags(get_bloginfo('name')), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        if ($publisher !== '') {
            $payload['publisher'] = array('@type' => 'Organization', 'name' => $publisher);
            $site_icon = get_site_icon_url(512);
            if ($site_icon) $payload['publisher']['logo'] = array('@type' => 'ImageObject', 'url' => $site_icon);
        }

        $description = zen_meta_description();
        if ('' !== $description) {
            $payload['description'] = $description;
        }

        $license = zen_get_option('zen_copyright_license');
        if (is_string($license) && $license !== 'none') {
            $license_url = zen_copyright_licenses()[$license][1] ?? '';
            if ($license_url !== '') $payload['license'] = $license_url;
        }

        $category = zen_get_primary_category($post);
        if ($category) {
            $payload['articleSection'] = html_entity_decode($category->name, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }
        $tags = zen_get_option('zen_show_tags') ? get_the_tags($post->ID) : false;
        if (is_array($tags) && $tags) {
            $payload['keywords'] = array_map(static fn($tag) => html_entity_decode($tag->name, ENT_QUOTES | ENT_HTML5, 'UTF-8'), array_values($tags));
        }

        $image = get_the_post_thumbnail_url($post, 'full');
        if ($image) {
            $payload['image'] = $image;
        }

        $json_options = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT;
        echo '<script type="application/ld+json">' . wp_json_encode($payload, $json_options) . '</script>';
    }
}
add_action('wp_head', 'zen_json_ld');
