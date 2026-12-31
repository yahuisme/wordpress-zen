<?php
/** Focused, dependency-free tests: php tests/seo-regression.php. No WordPress writes. */
define('ABSPATH', dirname(__DIR__) . '/theme/zen/');
$GLOBALS['seo_hooks'] = array();
$GLOBALS['seo_filters'] = array();
$GLOBALS['seo_context'] = array();
$GLOBALS['seo_checks'] = 0;
$GLOBALS['seo_failures'] = 0;

function add_action($hook, $callback, $priority = 10) {
    $GLOBALS['seo_hooks'][$hook][$priority][] = $callback;
}
function add_filter($hook, $callback) {
    $GLOBALS['seo_registered_filters'][$hook][] = $callback;
}
function apply_filters($hook, $value, ...$args) {
    foreach ($GLOBALS['seo_registered_filters'][$hook] ?? array() as $callback) {
        $value = $callback($value, ...$args);
    }
    foreach ($GLOBALS['seo_filters'][$hook] ?? array() as $callback) {
        $value = $callback($value, ...$args);
    }
    return $value;
}
function wp_head() {
    $hooks = $GLOBALS['seo_hooks']['wp_head'] ?? array();
    ksort($hooks);
    foreach ($hooks as $callbacks) {
        foreach ($callbacks as $callback) {
            $callback();
        }
    }
}
function seo_context($kind = 'post', $overrides = array()) {
    $GLOBALS['seo_filters'] = array();
    $GLOBALS['seo_context'] = array_merge(array(
        'kind' => $kind, 'protected' => false, 'password' => '', 'status' => 'publish', 'excerpt' => 'An editorial excerpt.',
        'content' => 'Article body.', 'term' => '', 'bio' => '', 'archive_title' => '',
        'name' => 'Quiet Site', 'description' => 'A reading journal', 'language' => 'zh-Hans',
    ), $overrides);
    $GLOBALS['seo_queried_post'] = $GLOBALS['post'] = (object) array(
        'ID' => 17, 'post_author' => 42, 'post_status' => $GLOBALS['seo_context']['status'],
        'post_password' => $GLOBALS['seo_context']['password'],
        'post_excerpt' => $GLOBALS['seo_context']['excerpt'],
        'post_content' => $GLOBALS['seo_context']['content'],
    );
}
function is_singular($type = '') {
    $kind = $GLOBALS['seo_context']['kind'];
    return '' === $type ? in_array($kind, array('post', 'page'), true) : $kind === $type;
}
function is_single() { return is_singular('post'); }
function is_page() { return is_singular('page'); }
function is_category() { return 'category' === $GLOBALS['seo_context']['kind']; }
function is_tag() { return 'tag' === $GLOBALS['seo_context']['kind']; }
function is_tax() { return 'tax' === $GLOBALS['seo_context']['kind']; }
function is_author() { return 'author' === $GLOBALS['seo_context']['kind']; }
function is_date() { return 'date' === $GLOBALS['seo_context']['kind']; }
function is_archive() { return is_category() || is_tag() || is_tax() || is_author() || is_date(); }
function is_search() { return 'search' === $GLOBALS['seo_context']['kind']; }
function is_home() { return 'home' === $GLOBALS['seo_context']['kind']; }
function is_preview() { return $GLOBALS['seo_context']['preview'] ?? false; }
function is_front_page() { return is_home(); }
function is_404() { return '404' === $GLOBALS['seo_context']['kind']; }
function get_post($id = null) { return $GLOBALS['post']; }
function get_queried_object_id() { return is_author() ? 42 : 17; }
function get_queried_object() { return is_author() ? (object) array('ID' => 42) : $GLOBALS['seo_queried_post']; }
function get_the_excerpt($post = null) { return $GLOBALS['seo_context']['excerpt']; }
function is_post_publicly_viewable($post) { return 'publish' === $post->post_status; }
function post_password_required($post = null) { return $GLOBALS['seo_context']['protected']; }
function get_bloginfo($key) { return $GLOBALS['seo_context'][$key] ?? 'UTF-8'; }
function term_description() { return $GLOBALS['seo_context']['term']; }
function get_the_archive_description() { return is_author() ? $GLOBALS['seo_context']['bio'] : term_description(); }
function get_the_archive_title() { return $GLOBALS['seo_context']['archive_title']; }
function get_search_query($escaped = true) { return $GLOBALS['seo_context']['search_query'] ?? 'a "quote"'; }
function get_the_author_meta($key, $id = null) { return 'description' === $key ? $GLOBALS['seo_context']['bio'] : ($GLOBALS['seo_context']['author'] ?? 'An Author'); }
function get_author_posts_url($id) { return $GLOBALS['seo_context']['author_url'] ?? 'https://example.test/writers/' . $id . '/'; }
function get_the_title($post = null) { return ($post ?? get_post())->ID !== 17 ? 'Unrelated post title' : ($GLOBALS['seo_context']['title'] ?? 'A <test> "title"'); }
function get_the_date($format, $post = null) { return ($post ?? get_post())->ID === 17 ? '2026-09-01T12:00:00+00:00' : '2026-10-01T12:00:00+00:00'; }
function get_the_modified_date($format, $post = null) { return ($post ?? get_post())->ID === 17 ? '2026-09-02T12:00:00+00:00' : '2026-10-02T12:00:00+00:00'; }
function get_permalink($post = null) { return ($post ?? get_post())->ID === 17 ? 'https://example.test/article/' : 'https://example.test/unrelated/'; }
function wp_get_canonical_url($post) { return get_permalink($post); }
function has_post_thumbnail($post = null) { return !empty($GLOBALS['seo_context']['thumbnail']); }
function get_the_post_thumbnail_url($post, $size) { return $GLOBALS['seo_context']['thumbnail_url'] ?? false; }
function get_site_icon_url($size) { return ''; }
function strip_shortcodes($text) { return preg_replace('/\[sample(?:[^\]]*)\](?:.*?\[\/sample\])?/s', '', $text); }
function wp_strip_all_tags($text) {
    return strip_tags(preg_replace('@<(script|style)[^>]*?>.*?</\1>@si', '', $text));
}
function wp_html_excerpt($text, $length, $more = null) {
    $text = wp_strip_all_tags($text);
    $excerpt = mb_substr($text, 0, $length);
    return $excerpt . ($excerpt !== $text ? $more : '');
}
function esc_attr($text) { return htmlspecialchars($text, ENT_QUOTES, 'UTF-8', false); }
function __($text, $domain = '') { return $text; }
function esc_html__($text, $domain = '') { return esc_attr($text); }
function wp_json_encode($value, $flags = 0) { return json_encode($value, $flags); }
function seo_output() {
    ob_start();
    wp_head();
    return ob_get_clean();
}
function seo_meta($output) {
    preg_match('/<meta name="description" content="([^"]*)"\s*\/?>/', $output, $match);
    return isset($match[1]) ? html_entity_decode($match[1], ENT_QUOTES, 'UTF-8') : null;
}
function seo_schema($output) {
    preg_match('@<script type="application/ld\+json">(.*?)</script>@s', $output, $match);
    return isset($match[1]) ? json_decode($match[1], true, 512, JSON_THROW_ON_ERROR) : null;
}
function seo_check($condition, $message) {
    $GLOBALS['seo_checks']++;
    if (!$condition) {
        $GLOBALS['seo_failures']++;
        fwrite(STDERR, "FAIL: $message\n");
    }
}

function get_query_var($key) { return $GLOBALS['seo_context'][$key] ?? ''; }
function has_blocks($content) { return str_contains($content, '<!-- wp:'); }
function has_filter($hook) { return false; }
function zen_get_option($key) { return $GLOBALS['seo_context'][$key] ?? true; }
function get_the_category($id) { return array(); }
function get_the_tags($id) { return $GLOBALS['seo_context']['tags'] ?? false; }
require ABSPATH . 'inc/template-tags.php';

// Constants cannot be undefined: each simulated plugin gets a fresh PHP process.
if (isset($argv[1])) {
    define($argv[1], 'test-version');
    require dirname(__DIR__) . '/theme/zen/inc/schema.php';
    seo_context('post');
    $outputs = array('default' => seo_output());
    $GLOBALS['seo_filters']['zen_meta_description_enabled'][] = static fn() => true;
    $outputs['description'] = seo_output();
    seo_context('post');
    $GLOBALS['seo_filters']['zen_json_ld_enabled'][] = static fn() => true;
    $outputs['schema'] = seo_output();
    seo_context('post');
    $GLOBALS['seo_filters']['zen_seo_plugin_active'][] = static fn() => false;
    $outputs['common'] = seo_output();
    echo json_encode($outputs);
    exit;
}

require dirname(__DIR__) . '/theme/zen/inc/schema.php';
$header = file_get_contents(dirname(__DIR__) . '/theme/zen/header.php');
seo_check(!str_contains($header, 'name="robots"'), 'header delegates robots to native WordPress');
seo_check(str_contains($header, 'wp_head();'), 'header preserves the native head/canonical entrypoint');

seo_context('post', array('title' => '<b>A &#038; B</b> &#8220;quote&#8221; &quot;double&quot; &#039;single&#039;'));
$output = seo_output();
seo_check('A & B “quote” "double" \'single\'' === (seo_schema($output)['headline'] ?? null), 'schema headline strips HTML and decodes native title entities');
seo_check(str_contains($output, '\\u0026') && str_contains($output, '\\u0022') && str_contains($output, '\\u0027'), 'headline retains JSON_HEX_AMP QUOT and APOS serialization');
seo_context('post', array('title' => '<script>alert(1)</script><em>中文标题</em> &lt;/script&gt;&lt;script&gt;alert(2)&lt;/script&gt; &amp;lt;'));
$output = seo_output();
seo_check('中文标题 </script><script>alert(2)</script> &lt;' === (seo_schema($output)['headline'] ?? null), 'headline decodes only one entity layer after removing actual HTML');
seo_check(substr_count($output, '</script>') === 1 && str_contains($output, '\\u003C/script\\u003E'), 'encoded title markup cannot terminate the JSON-LD script');

seo_context('post', array('excerpt' => " <p>A &amp; B</p>\n [sample]hidden[/sample]\t excerpt&nbsp; text "));
$output = seo_output();
seo_check('A & B excerpt text' === seo_meta($output), 'hook emits a cleaned singular description');
seo_check(seo_meta($output) === (seo_schema($output)['description'] ?? null), 'meta and schema share a clean description');
seo_context('post', array('excerpt' => '<p>First paragraph.</p><p>Second paragraph. Literal &amp;copy;</p>'));
$output = seo_output();
seo_check('First paragraph. Second paragraph. Literal &copy;' === seo_meta($output), 'HTML metadata preserves paragraph boundaries and literal entity-like text');
seo_check(seo_meta($output) === (seo_schema($output)['description'] ?? null), 'literal entity-like text matches HTML metadata and JSON-LD');
foreach (array(
    '<p>First<p>Second</p>' => 'First Second',
    '<section>First</section><section>Second</section>' => 'First Second',
    '<details><summary>Topic</summary>Answer</details><figure>Image<figcaption>Caption</figcaption></figure>' => 'Topic Answer Image Caption',
    '<ul><li>first<li>second</ul>' => 'first second',
    '<table><tr><td>First</td><td>Second</td></tr></table>' => 'First Second',
    '<dl><dt>Term<dd>Meaning</dl>' => 'Term Meaning',
    '<p>inter<em>national</em><br />news</p>' => 'international news',
    '<p>&lt;br&gt;<p>literal</p>' => '<br> literal',
) as $source => $expected) {
    seo_context('post', array('excerpt' => $source));
    $output = seo_output();
    seo_check(seo_meta($output) === $expected, 'description preserves visible block boundaries: ' . $source);
    seo_check((seo_schema($output)['description'] ?? null) === $expected, 'JSON-LD shares visible block boundaries: ' . $source);
}
seo_context('post', array('excerpt' => 'Notes &amp;'));
$output = seo_output();
seo_check(seo_meta($output) === 'Notes &' && (seo_schema($output)['description'] ?? null) === 'Notes &', 'text truncation does not drop a literal trailing ampersand');
seo_context('post', array('title' => 'Queried article', 'thumbnail' => true));
$GLOBALS['post'] = (object) array('ID' => 100);
$data = seo_schema(seo_output());
seo_check(($data['headline'] ?? null) === 'Queried article', 'schema follows the queried article even when a plugin changes the global post');
seo_check(($data['url'] ?? '') === 'https://example.test/article/' && ($data['@id'] ?? '') === 'https://example.test/article/#post-content', 'article identity resolves to its visible body');
seo_check(($data['mainEntityOfPage']['@id'] ?? null) === 'https://example.test/article/' && ($data['datePublished'] ?? null) === '2026-09-01T12:00:00+00:00' && ($data['dateModified'] ?? null) === '2026-09-02T12:00:00+00:00', 'queried article supplies its own URL and dates');
seo_check(!array_key_exists('image', $data ?? array()), 'missing or stale attachment URL does not emit a false schema image');
seo_context('post', array('author' => '  '));
seo_check(!isset(seo_schema(seo_output())['author']), 'no empty author or orphan archive URL');
seo_context('post', array('name' => ''));
seo_check(!isset(seo_schema(seo_output())['publisher']), 'no organization without a site name');
seo_context('post', array('author_url' => ''));
$author = seo_schema(seo_output())['author'];
seo_check($author['name'] === 'An Author' && !isset($author['url']), 'a disabled archive does not remove the author name');
seo_context('post', array('author' => 'Ink &amp; paper'));
seo_check((seo_schema(seo_output())['author']['name'] ?? '') === 'Ink & paper', 'author name matches the visible byline without encoded entities');
seo_context('post', array('thumbnail' => true, 'thumbnail_url' => 'https://example.test/image.jpg'));
seo_check((seo_schema(seo_output())['image'] ?? null) === 'https://example.test/image.jpg', 'schema includes a valid featured-image URL');
seo_context('post', array('name' => 'A &amp; B &#039;Journal&#039;'));
seo_check((seo_schema(seo_output())['publisher']['name'] ?? null) === "A & B 'Journal'", 'publisher name decodes native site-name entities for JSON-LD');
seo_check(!str_contains($header, 'name="description"'), 'description no longer hardcoded in header');
seo_context('page', array('excerpt' => ' [sample]hidden[/sample] <b> </b> ', 'content' => "<p>Fallback</p>\n body [sample]hidden[/sample] text"));
seo_check('Fallback body text' === seo_meta(seo_output()), 'empty cleaned excerpt falls back to cleaned content');
seo_context('post', array('excerpt' => '', 'content' => ' [sample]hidden[/sample] <p> </p> '));
$output = seo_output();
seo_check(null === seo_meta($output), 'empty descriptions do not emit a meta tag');
seo_check(!array_key_exists('description', seo_schema($output) ?? array()), 'empty schema description omitted');
foreach (array("e\u{0301}", '👩‍💻') as $cluster) {
    $prefix = str_repeat('文', 159) . $cluster;
    seo_context('post', array('excerpt' => $prefix . '继续'));
    $output = seo_output();
    seo_check($prefix . '…' === seo_meta($output) && seo_meta($output) === seo_schema($output)['description'], 'description preserves the final grapheme in both formats');
}
seo_context('post', array('excerpt' => str_repeat('文', 170)));
seo_check(str_repeat('文', 160) . '…' === seo_meta(seo_output()), 'description length remains bounded in Unicode characters');

foreach (array('post', 'page') as $kind) {
    seo_context($kind, array('protected' => true, 'password' => 'example', 'excerpt' => 'Password excerpt', 'content' => 'Password body'));
    $output = seo_output();
    seo_check(null === seo_meta($output), "$kind password content emits no description");
    seo_check(null === seo_schema($output), "$kind password content emits no BlogPosting");
}
foreach (array(
    'unlocked password post' => array('password' => 'example'),
    'private post' => array('status' => 'private'),
    'draft preview' => array('status' => 'draft', 'preview' => true),
    'preview of a published post' => array('preview' => true),
) as $label => $context) {
    seo_context('post', $context);
    $output = seo_output();
    seo_check(null === seo_meta($output) && null === seo_schema($output), "$label emits no public metadata");
}
seo_context('post');
seo_check('zh-Hans' === (seo_schema(seo_output())['inLanguage'] ?? null), 'schema uses the native site language');
seo_check('https://example.test/writers/42/' === (seo_schema(seo_output())['author']['url'] ?? null), 'schema uses the native author archive URL');
foreach (array('category', 'tag', 'tax') as $kind) {
    seo_context($kind, array('term' => "<p>Real\n term biography [sample]hidden[/sample]</p>"));
    seo_check('Real term biography' === seo_meta(seo_output()), "$kind uses the actual term description");
    seo_context($kind);
    seo_check(null === seo_meta(seo_output()), "$kind without a description emits no invented text");
}
seo_context('author', array('bio' => "<p>Actual\n author biography.</p>"));
seo_check('Actual author biography.' === seo_meta(seo_output()), 'author archive uses queried author biography');
seo_context('author');
seo_check(null === seo_meta(seo_output()), 'author without biography emits no invented copy');
seo_context('date', array('archive_title' => '<span>月份：</span>2026年9月'));
seo_check('月份：2026年9月' === seo_meta(seo_output()), 'date archive uses its native localized archive title');
seo_context('404');
seo_check(null === seo_meta(seo_output()), '404 omits unrelated site description');
seo_context('home');
seo_check('Quiet Site - A reading journal' === seo_meta(seo_output()), 'home retains actual site name and tagline');
foreach (array('home', 'category', 'author', 'date') as $kind) {
    seo_context($kind, array('term' => 'Topic', 'bio' => 'Writer', 'archive_title' => 'March', 'paged' => 3));
    seo_check(str_starts_with((string) seo_meta(seo_output()), '第 3 页 · '), "$kind paged description identifies the current page");
}
seo_context('category', array('paged' => 2));
seo_check(null === seo_meta(seo_output()), 'pagination alone is not a description');
seo_context('home', array('name' => '', 'description' => ''));
seo_check(null === seo_meta(seo_output()), 'empty site metadata emits no empty meta');
$tags = array(5 => (object) array('name' => 'Ink &amp; paper'));
seo_context('post', array('tags' => $tags));
seo_check((seo_schema(seo_output())['keywords'] ?? null) === array('Ink & paper'), 'tag names are plain text in a JSON list');
seo_context('post', array('tags' => $tags, 'zen_show_tags' => false));
seo_check(!isset(seo_schema(seo_output())['keywords']), 'hidden tags are omitted');
seo_context('search');
seo_check('关于“a "quote"”的搜索结果 - Quiet Site' === seo_meta(seo_output()), 'search description safely escapes the query');
$title_parts = array('title' => 'Core result title', 'site' => 'Quiet Site');
seo_check(apply_filters('document_title_parts', $title_parts) === $title_parts, 'a nonblank search keeps the native result title');
foreach (array('', '  ', "\u{3000}\u{00A0}") as $query) {
    seo_context('search', array('search_query' => $query));
    seo_check(null === seo_meta(seo_output()), 'blank search form does not claim to have results');
    seo_check(apply_filters('document_title_parts', $title_parts) === array('title' => '搜索', 'site' => 'Quiet Site'), 'blank search form has a meaningful title and keeps the site name');
}
seo_context('search', array('search_query' => '0'));
seo_check('关于“0”的搜索结果 - Quiet Site' === seo_meta(seo_output()) && apply_filters('document_title_parts', $title_parts) === $title_parts, 'literal zero remains a search term');
seo_context('search', array('search_query' => 'HTML <figure> &copy; [sample]example[/sample]', 'name' => 'A &amp; B'));
$output = seo_output();
seo_check('关于“HTML <figure> &copy; [sample]example[/sample]”的搜索结果 - A & B' === seo_meta($output), 'search description preserves literal query text and decodes site-name markup');
seo_check(!str_contains($output, '<figure>') && str_contains($output, '&amp;copy;'), 'literal query text stays escaped in the attribute');

foreach (array('WPSEO_VERSION', 'RANK_MATH_VERSION', 'AIOSEO_VERSION', 'SEOPRESS_VERSION') as $constant) {
    $command = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' ' . escapeshellarg($constant);
    $result = array();
    exec($command, $result, $status);
    seo_check(0 === $status, "$constant simulation process succeeds");
    $outputs = json_decode(implode("\n", $result), true, 512, JSON_THROW_ON_ERROR);
    seo_check('' === $outputs['default'], "$constant owns description and schema by default");
    seo_check(null !== seo_meta($outputs['description']) && null === seo_schema($outputs['description']), "$constant description can be independently re-enabled");
    seo_check(null === seo_meta($outputs['schema']) && null !== seo_schema($outputs['schema']), "$constant schema can be independently re-enabled");
    seo_check(null !== seo_meta($outputs['common']) && null !== seo_schema($outputs['common']), "$constant common ownership can be overridden");
}
seo_context('post');
$GLOBALS['seo_filters']['zen_seo_plugin_active'][] = static fn() => true;
seo_check('' === seo_output(), 'other plugins can claim common metadata ownership');
seo_context('post');
$GLOBALS['seo_filters']['zen_meta_description_enabled'][] = static fn() => false;
$output = seo_output();
seo_check(null === seo_meta($output) && null !== seo_schema($output), 'description can be independently disabled');
seo_context('post');
$GLOBALS['seo_filters']['zen_json_ld_enabled'][] = static fn() => false;
$output = seo_output();
seo_check(null !== seo_meta($output) && null === seo_schema($output), 'schema can be independently disabled');

seo_context('post', array('excerpt' => '<em>Use</em> &lt;picture&gt; for responsive images'));
$output = seo_output();
seo_check('Use <picture> for responsive images' === seo_meta($output) && seo_meta($output) === (seo_schema($output)['description'] ?? null), 'escaped code stays readable in both metadata formats');
seo_context('post', array('title' => '   '));
seo_check((seo_schema(seo_output())['headline'] ?? null) === '无标题', 'an untitled post has a usable article headline');
seo_context('post', array('excerpt' => '<script>alert(1)</script><p>Safe "text" &amp; value</p>'));
$output = seo_output();
seo_check('Safe "text" & value' === seo_meta($output), 'description removes scripts and preserves escaped text');
seo_check('Safe "text" & value' === (seo_schema($output)['description'] ?? null), 'JSON-LD description matches escaped metadata');

echo "SEO: {$GLOBALS['seo_checks']} checks, {$GLOBALS['seo_failures']} failures\n";
exit($GLOBALS['seo_failures'] ? 1 : 0);
