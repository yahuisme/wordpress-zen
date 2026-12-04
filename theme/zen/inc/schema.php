<?php
if (!defined('ABSPATH')) exit;

/** Basic metadata shared by the head description and article JSON-LD. */
function zen_description_substr($text, $length) {
    if (function_exists('mb_substr')) {
        return mb_substr($text, 0, $length, 'UTF-8');
    }
    // Keep just the prefix, not a PHP array entry for every character of the post.
    return preg_match('/\A.{0,' . $length . '}/us', $text, $match) ? $match[0] : substr($text, 0, $length);
}

function zen_description_text($text) {
    $text = strip_shortcodes($text);
    // Separate blocks even when HTML permits omitted closing tags; keep inline text intact.
    $text = preg_replace('~</?(?:br|p|div|li|h[1-6]|blockquote|pre|tr|td|th|dt|dd)(?=[\s/>])~i', ' $0', $text);
    return html_entity_decode(wp_strip_all_tags($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function zen_limit_description($text) {
    $text = trim(preg_replace('/[\s\p{Z}]+/u', ' ', $text) ?? '');
    // The string is already plain text. wp_html_excerpt can drop a literal trailing ampersand.
    $excerpt = zen_description_substr($text, 160);
    return $excerpt === $text ? $text : rtrim($excerpt) . '…';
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
        static $last_post, $description;
        $post = get_queried_object();
        if (!zen_has_public_singular_metadata($post)) {
            return '';
        }
        if ($last_post !== $post) {
            $description = zen_clean_description($post->post_excerpt);
            if ('' === $description) {
                $content = $post->post_content;
                $supports_visibility = function_exists('wp_render_block_visibility_support');
                if (str_contains($content, '<!--') && ($supports_visibility || has_block('core/block', $content))) {
                    $content = zen_description_block_markup($content, $supports_visibility);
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
        if ('' === trim($query)) return '';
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
        // Encode literal ampersands too, so the HTML and JSON-LD decode to the same text.
        echo '<meta name="description" content="' . htmlspecialchars($description, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '">' . "\n";
    }
}
add_action('wp_head', 'zen_output_meta_description');

add_filter('document_title_parts', static function ($parts) {
    if (!is_search()) return $parts;
    $query = get_search_query(false);
    if ('' === trim($query)) {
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
        $headline = trim(html_entity_decode(wp_strip_all_tags(get_the_title($post)), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        $payload = array(
            '@context' => 'https://schema.org',
            '@type' => 'BlogPosting',
            'headline' => $headline !== '' ? $headline : __('无标题', 'zen'),
            'datePublished' => get_the_date('c', $post),
            'dateModified' => get_the_modified_date('c', $post),
            'mainEntityOfPage' => array(
                '@type' => 'WebPage',
                '@id' => wp_get_canonical_url($post) ?: get_permalink($post),
            ),
            'author' => array(
                '@type' => 'Person',
                'name' => get_the_author_meta('display_name', $author_id),
                'url' => get_author_posts_url($author_id),
            ),
            'publisher' => array(
                '@type' => 'Organization',
                'name' => html_entity_decode(wp_strip_all_tags(get_bloginfo('name')), ENT_QUOTES | ENT_HTML5, 'UTF-8'),
            ),
        );

        $description = zen_meta_description();
        if ('' !== $description) {
            $payload['description'] = $description;
        }

        $image = get_the_post_thumbnail_url($post, 'full');
        if ($image) {
            $payload['image'] = $image;
        }

        $site_icon = get_site_icon_url(512);
        if ($site_icon) {
            $payload['publisher']['logo'] = array(
                '@type' => 'ImageObject',
                'url' => $site_icon,
            );
        }

        $json_options = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT;
        echo '<script type="application/ld+json">' . wp_json_encode($payload, $json_options) . '</script>';
    }
}
add_action('wp_head', 'zen_json_ld');
