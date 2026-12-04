<?php
/** Local multisite only: Core's reassignment can run without loading Zen on the target site. */
if (getenv('ZEN_TEST_ISOLATED') !== '1' || empty($argv[1])) exit(2);
$done = false;
register_shutdown_function(static function () use (&$done) {
    if (!$done) { fwrite(STDERR, "NATIVE_MULTISITE_ARCHIVE_INCOMPLETE\n"); exit(1); }
});
if (!is_file(dirname(realpath($argv[1]) ?: '') . '/.zen-isolated-fixture')) throw new RuntimeException('Disposable fixture marker required');
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = '127.0.0.1:18765';
$_SERVER['REQUEST_URI'] = '/';
require $argv[1];
if (!is_multisite() || !is_main_site() || wp_get_environment_type() !== 'local' || wp_parse_url(home_url(), PHP_URL_HOST) !== '127.0.0.1' || get_template() !== 'zen') {
    throw new RuntimeException('Disposable local multisite with Zen required');
}
$theme = get_template_directory();
foreach (array('inc/template-tags.php', 'page-archives.php') as $file) {
    if (hash_file('sha256', "$theme/$file") !== hash_file('sha256', dirname(__DIR__) . "/theme/zen/$file")) throw new RuntimeException('Source mismatch');
}
require_once ABSPATH . 'wp-admin/includes/admin.php';
add_filter('pre_wp_mail', '__return_false', PHP_INT_MAX);
add_filter('pre_http_request', static fn() => new WP_Error('isolated'), PHP_INT_MAX);
$checks = $failed = 0;
$check = static function ($ok, $label) use (&$checks, &$failed) {
    $checks++;
    $failed += !$ok;
    echo ($ok ? 'PASS ' : 'FAIL ') . $label . PHP_EOL;
};
$render = static function ($page) use ($theme) {
    $query = $GLOBALS['wp_the_query'];
    $GLOBALS['wp_query'] = $GLOBALS['wp_the_query'] = new WP_Query(array('page_id' => $page));
    if (get_queried_object_id() !== $page) throw new RuntimeException('Archive page fixture query failed');
    ob_start();
    try { include "$theme/page-archives.php"; return ob_get_contents(); }
    finally { ob_end_clean(); $GLOBALS['wp_the_query'] = $query; wp_reset_query(); }
};
$expect_id = static function ($result) {
    if (!$result || is_wp_error($result)) throw new RuntimeException(is_wp_error($result) ? $result->get_error_message() : 'Fixture insert failed');
    return (int) $result;
};
$network = get_network();
$main = get_current_blog_id();
$persistent_l1 = ($argv[2] ?? '') === 'persistent-l1';
if (!$persistent_l1 && isset($argv[2])) throw new InvalidArgumentException('Unknown cache test mode');
$was_external = wp_using_ext_object_cache();
// Use the native cache API with a deliberately retained request-local post;
// no dependency on or writes to an actual persistent-cache service.
if ($persistent_l1) wp_using_ext_object_cache(true);
$main_key = zen_archive_cache_key();
$child = $old = $new = 0;
try {
    $child = $expect_id(wp_insert_site(array('domain' => $network->domain, 'path' => $network->path . 'zen-archive-' . wp_generate_password(8, false) . '/')));
    $suffix = strtolower(wp_generate_password(8, false));
    foreach (array('old', 'new') as $owner) {
        $name = 'archive-' . $owner . '-' . $suffix;
        $$owner = $expect_id(wp_insert_user(array('user_login' => $name, 'user_pass' => wp_generate_password(), 'user_email' => $name . '@example.test')));
        if (true !== add_user_to_blog($child, $$owner, 'author')) throw new RuntimeException('Could not add fixture author');
    }
    switch_to_blog($child);
    try {
        update_option('template', 'zen');
        update_option('stylesheet', 'zen');
        $wp_rewrite->set_permalink_structure('/%author%/%postname%/');
        foreach (get_posts(array('post_status' => 'publish', 'fields' => 'ids')) as $sample) wp_delete_post($sample, true);
        $archive_post_id = $expect_id(wp_insert_post(array('post_title' => 'Archive multisite author control', 'post_type' => 'post', 'post_status' => 'publish', 'post_author' => $old), true));
        $archive_page_id = $expect_id(wp_insert_post(array('post_title' => 'Archive', 'post_type' => 'page', 'post_status' => 'publish', 'page_template' => 'page-archives.php'), true));
        $old_post = get_post($archive_post_id);
        $old_url = get_permalink($old_post);
        $key = zen_archive_cache_key();
        $warm = $render($archive_page_id);
        $check(str_contains($old_url, '/archive-old-') && str_contains($warm, esc_url($old_url)) && is_array(get_transient($key)), 'child archive and old author link are warm');
        $check(str_contains($render($archive_page_id), esc_url($old_url)) && zen_archive_cache_key() === $key, 'warm reads retain the child key and author link');
        $uptime = zen_get_site_uptime();
        $uptime_key = function_exists('zen_uptime_cache_key') ? zen_uptime_cache_key() : 'zen_site_uptime';
    } finally { restore_current_blog(); }

    // A network profile save fires no invalidation hook on the child blog.
    $previous_slug = get_userdata($old)->user_nicename;
    $slug = 'archive-renamed-' . $suffix;
    $check(!is_wp_error(wp_update_user(array('ID' => $old, 'user_nicename' => $slug))) && zen_archive_cache_key() === $main_key, 'renaming a network user leaves the main archive warm');
    switch_to_blog($child);
    try {
        $renamed_url = get_permalink($archive_post_id);
        $check($renamed_url !== $old_url && str_contains($renamed_url, '/' . $slug . '/'), 'Core uses the new author slug');
        $new_key = zen_archive_cache_key();
        $check($new_key !== $key && get_transient($new_key) === false, 'child archive signature includes the current author slug');
        // Model an in-flight child request with the old user object already in its local cache.
        $fresh_user = get_userdata($old)->data;
        $stale_user = clone $fresh_user;
        $stale_user->user_nicename = $previous_slug;
        wp_cache_set($old, $stale_user, 'users');
        $check(get_permalink($archive_post_id) === $old_url, 'fixture exposes a stale author slug to Core');
        try {
            $render($archive_page_id);
            $rows = get_transient($new_key);
            $check($rows === false || (array_column($rows, 'url', 'id')[$archive_post_id] ?? null) === $renamed_url, 'in-flight archive cannot store stale slugs under the new signature');
        } finally {
            wp_cache_set($old, $fresh_user, 'users');
        }
        $html = $render($archive_page_id);
        $check(str_contains($html, esc_url($renamed_url)) && !str_contains($html, esc_url($old_url)), 'warm child archive replaces the stale author URL');
        $key = zen_archive_cache_key();
        $old_url = $renamed_url;
        $check(get_transient($uptime_key) === $uptime, 'renaming leaves unrelated child uptime warm');
    } finally { restore_current_blog(); }

    // Same Core call sequence as network/users.php, with the network request
    // not relying on callbacks supplied by the target site's theme.
    $check(remove_user_from_blog($old, $child, $new) === true, 'Core reassigns content on the switched child');
    $check(wpmu_delete_user($old) && get_current_blog_id() === $main && zen_archive_cache_key() === $main_key, 'Core deletes the old network user without invalidating the main site archive');
    switch_to_blog($child);
    try {
        $new_url = get_permalink($archive_post_id);
        $check((int) get_post($archive_post_id)->post_author === $new && str_contains($new_url, '/archive-new-'), 'Core post-cache cleanup exposes the new author link');
        $check(zen_archive_cache_key() !== $key && get_transient(zen_archive_cache_key()) === false, 'obsolete child archive key is unreachable after Core cleanup');
        // A separate request may have primed its local post cache before the
        // transfer. Model that input without writing stale data into a drop-in.
        wp_cache_set($archive_post_id, $old_post, 'posts');
        $check((int) get_post($archive_post_id)->post_author === $old, 'fixture exposes the earlier request-local author object');
        $html = $render($archive_page_id);
        $check(str_contains($html, esc_url($new_url)) && !str_contains($html, esc_url($old_url)), 'child archive now renders the reassigned author link');
        $cached = get_transient(zen_archive_cache_key());
        $urls = is_array($cached) ? array_column($cached, 'url', 'id') : array();
        $check(($urls[$archive_post_id] ?? null) === $new_url, 'warm current archive stores only the new author link');
        $check(get_transient($uptime_key) === $uptime, 'reassignment leaves unrelated site uptime warm');
    } finally { restore_current_blog(); }
} finally {
    $wp_rewrite->init();
    if ($child) wp_delete_site($child);
    foreach (array($old, $new) as $id) if ($id && get_userdata($id)) wpmu_delete_user($id);
    wp_using_ext_object_cache($was_external);
}
$done = true;
printf("NATIVE_MULTISITE_ARCHIVE_COMPLETE %d checks, %d failures\n", $checks, $failed);
exit($failed ? 1 : 0);
