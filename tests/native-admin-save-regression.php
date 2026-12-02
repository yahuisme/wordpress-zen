<?php
/** ZEN_TEST_ISOLATED=1 php tests/native-admin-save-regression.php /fixture/wp-load.php
 * Runs the native options.php controller with benign settings in disposable WordPress.
 */
if (getenv('ZEN_TEST_ISOLATED') !== '1' || empty($argv[1])) exit(2);
$complete = false;
register_shutdown_function(static function () use (&$complete) {
    if (!$complete) { fwrite(STDERR, "NATIVE_ADMIN_SAVE_INCOMPLETE\n"); exit(1); }
});

define('WP_ADMIN', true);
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = '127.0.0.1';
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/wp-admin/options.php';
$_SERVER['REQUEST_METHOD'] = 'POST';
require $argv[1];
if (wp_get_environment_type() !== 'local' || wp_parse_url(home_url(), PHP_URL_HOST) !== '127.0.0.1' || get_template() !== 'zen') {
    throw new RuntimeException('Isolated local Zen required');
}
if (hash_file('sha256', get_template_directory() . '/inc/options.php') !== hash_file('sha256', dirname(__DIR__) . '/theme/zen/inc/options.php')) {
    throw new RuntimeException('Installed options source mismatch');
}

class Zen_Test_Admin_Redirect extends RuntimeException {}
$admins = get_users(array('role' => 'administrator', 'number' => 1));
if (!$admins) throw new RuntimeException('Fixture administrator required');
$user = $admins[0]->ID;
wp_set_current_user($user);
$session = WP_Session_Tokens::get_instance($user);
$expiry = time() + 300;
$token = $session->create($expiry);
$_COOKIE[AUTH_COOKIE] = wp_generate_auth_cookie($user, $expiry, 'auth', $token);
$_COOKIE[LOGGED_IN_COOKIE] = wp_generate_auth_cookie($user, $expiry, 'logged_in', $token);
require_once ABSPATH . 'wp-admin/includes/admin.php';

$old_values = array();
foreach (array_keys(zen_get_option_defaults()) as $key) $old_values[$key] = get_option($key, null);
foreach (array('zen_category_ids', 'zen_content_width') as $key) $old_values[$key] = get_option($key, null);
$extension_key = 'zen_test_extension_option';
$old_values[$extension_key] = get_option($extension_key, null);
$old_errors = get_transient('settings_errors');
$failures = 0;
$checks = 0;
$check = static function ($ok, $label) use (&$failures, &$checks) {
    $checks++;
    $failures += !$ok;
    fwrite(STDOUT, ($ok ? 'PASS ' : 'FAIL ') . $label . "\n");
};
$redirect = static function ($status, $location) { throw new Zen_Test_Admin_Redirect($location); };
add_filter('wp_redirect_status', $redirect, PHP_INT_MAX, 2);

try {
    update_option('zen_reading_width', 720);
    update_option('zen_show_toc', 1);
    update_option('zen_show_back_to_top', 1);
    $case = $argv[2] ?? 'refused';
    $empty_route = $case === 'sparse-empty-route';
    if ($empty_route) $case = 'sparse';
    $notice_child = $case === 'notice-child';
    if ($notice_child) $case = 'unchanged';
    $relative_return = array(
        'relative-redirect' => './admin.php',
        'parent-relative-redirect' => '../wp-admin/admin.php',
        'root-relative-redirect' => '/wp-admin/./admin.php',
        'encoded-parent-redirect' => '.%2E/wp-admin/admin.php',
    )[$case] ?? null;
    if ($relative_return) $case = 'invalid';
    $alternate = in_array($case, array('alternate-referer', 'alternate-redirect'), true);
    if (!in_array($case, array('refused', 'invalid', 'unchanged', 'create', 'full', 'malformed-footer', 'invalid-date', 'invalid-choice', 'invalid-checkbox', 'decimal', 'sparse', 'literal-code', 'notice-refused', 'notice-overlap', 'denied-nonce', 'alternate-referer', 'alternate-redirect'), true)) throw new InvalidArgumentException('Unknown save case');
    if ($case === 'create') delete_option('zen_reading_width');
    $distinct = array(array('setting' => 'blogname', 'code' => 'fixture_other_form', 'message' => 'Unrelated settings form', 'type' => 'warning'));
    if (!$alternate) {
        set_transient('settings_errors', $distinct, MINUTE_IN_SECONDS);
        if (get_transient('settings_errors') !== $distinct) throw new RuntimeException('Shared notice fixture was not stored');
        $_GET['settings-updated'] = 'true';
    }
    $expected_width = in_array($case, array('refused', 'invalid', 'unchanged', 'notice-overlap'), true) ? 720 : 800;
    $refused_writes = 0;
    $refuse = static function ($query) use (&$refused_writes, $wpdb) {
        if (preg_match('/^UPDATE\s+`?' . preg_quote($wpdb->options, '/') . '`?\s+SET\s+.+\s+WHERE\s+`?option_name`?\s*=\s*\'zen_reading_width\'\s*$/is', $query)) {
            $refused_writes++;
            return "UPDATE $wpdb->options SET option_value = option_value WHERE 1 = 0";
        }
        return $query;
    };
    if ($case === 'refused') add_filter('query', $refuse);
    $input = array(
        'option_page' => 'zen_options',
        'action' => 'update',
        '_wpnonce' => wp_create_nonce('zen_options-options'),
        '_wp_http_referer' => '/wp-admin/admin.php?page=zen-options&zen_reset=1',
        'zen_reading_width' => in_array($case, array('invalid', 'notice-overlap'), true) ? '599' : ($case === 'unchanged' ? '720' : '800'),
        'zen_show_back_to_top' => '0',
    );
    if ($case === 'denied-nonce') {
        $input['_wpnonce'] = 'invalid-fixture-nonce';
        add_filter('wp_die_handler', static fn() => static function () { throw new DomainException('Core denied the nonce'); });
    } elseif ($case === 'notice-refused') {
        $refuse_notice = static function ($query) use ($wpdb) {
            if (preg_match('/^INSERT\s+INTO\s+`?' . preg_quote($wpdb->options, '/') . '`?\s/i', $query) && str_contains($query, "'_transient_zen_save_")) {
                return "UPDATE $wpdb->options SET option_value = option_value WHERE 1 = 0";
            }
            return $query;
        };
        add_filter('query', $refuse_notice);
    } elseif ($case === 'alternate-referer') {
        $input['_wp_http_referer'] = '/wp-admin/options-reading.php?zen_reset=stay';
    } elseif ($case === 'alternate-redirect') {
        add_filter('wp_redirect', static fn() => '/wp-admin/options-reading.php?zen_reset=stay&settings-updated=true');
    } elseif ($relative_return) {
        add_filter('wp_redirect', static fn() => $relative_return . '?page=zen-options&view=a%2fb&zen_reset=1&view=b+c&flag&%7Aen_save=old&zen_save%5Bx%5D=older&extra.empty=&settings-updated=false#zen-reading');
    } elseif ($case === 'refused') {
        // A complete normal form must not report success when only one write is refused.
        $input += zen_get_option_defaults();
        $input['zen_code_head'] = $old_values['zen_code_head'] ?? '';
    } elseif ($case === 'malformed-footer') {
        update_option('zen_footer_text', 'Saved footer');
        $input['zen_footer_text'] = array('unexpected');
    } elseif ($case === 'invalid-date') {
        update_option('zen_site_start_date', '2022-07-01');
        $input['zen_site_start_date'] = '<b>2026-02-28</b>';
    } elseif ($case === 'invalid-checkbox') {
        update_option('zen_show_reading_progress', 0);
        delete_option('zen_show_footer_rss');
        $input += array('zen_show_reading_progress' => array('unexpected'), 'zen_show_footer_rss' => 'unexpected');
    } elseif ($case === 'invalid-choice') {
        update_option('zen_theme_mode_default', 'dark');
        update_option('zen_copyright_license', 'cc-by-sa-4.0');
        delete_option('zen_list_style');
        $input += array('zen_theme_mode_default' => 'obsolete', 'zen_copyright_license' => array('unexpected'), 'zen_list_style' => '');
    } elseif ($case === 'decimal') {
        update_option('zen_excerpt_length', 75);
        $input['zen_reading_width'] = '800.0';
        $input['zen_excerpt_length'] = '6e1';
    } elseif ($case === 'sparse') {
        if (!current_user_can('unfiltered_html')) throw new RuntimeException('Fixture administrator needs unfiltered_html');
        $rejected = array('zen_excerpt_length' => '0', 'zen_site_start_date' => '2026-02-30', 'zen_footer_text' => array('unexpected'), 'zen_code_head' => array('unexpected'));
        foreach (array_keys($rejected) as $key) delete_option($key);
        $input += $rejected;
        // On WordPress 6.5, an absent or empty POST action falls back to the URL.
        $_GET['action'] = $input['action'];
        if ($empty_route) $input['action'] = '';
        else unset($input['action']);
    } elseif ($case === 'literal-code') {
        if (!current_user_can('unfiltered_html')) throw new RuntimeException('Fixture administrator needs unfiltered_html');
        $stored_head = "\n <!-- Fixture head C:\\saved --> \n";
        update_option('zen_code_head', $stored_head);
        update_option('zen_code_body', '<!-- Clear this value -->');
        delete_option('zen_code_footer');
        $input += array(
            'zen_code_head' => str_replace("\n", "\r\n", $stored_head),
            'zen_code_body' => '',
            'zen_code_footer' => "\r\n <!-- Fixture footer C:\\new --> \r\n",
        );
    } elseif ($case === 'full') {
        update_option('zen_footer_text', 'Saved footer');
        update_option('zen_category_ids', array(2));
        update_option('zen_content_width', 1080);
        $retired_values = array('zen_category_ids' => get_option('zen_category_ids'), 'zen_content_width' => get_option('zen_content_width'));
        add_action('admin_init', static function () use ($extension_key) {
            register_setting('zen_options', $extension_key, array('sanitize_callback' => 'sanitize_text_field'));
        });
        $input += array(
            'zen_footer_text' => '',
            'zen_category_ids' => array('9'),
            'zen_content_width' => '1200',
            'zen_code_head' => '<meta name="fixture" content="C:\fixture">',
            $extension_key => 'Plugin settings fixture',
        );
    }
    $_POST = wp_slash($input);
    $_REQUEST = array_merge($_GET ?? array(), $_POST);
    try {
        require ABSPATH . 'wp-admin/options.php';
        throw new RuntimeException('Core controller did not redirect');
    } catch (DomainException $result) {
        if ($case !== 'denied-nonce' || $result->getMessage() !== 'Core denied the nonce') throw $result;
        remove_filter('pre_transient_settings_errors', '__return_empty_array', PHP_INT_MAX);
        $check((int) get_option('zen_reading_width') === 720 && (int) get_option('zen_show_back_to_top') === 1, 'invalid nonce reaches Core denial before saving either field');
        $check(get_transient('settings_errors') === $distinct, 'nonce rejection does not consume or overwrite shared notices');
        if ($failures) throw new RuntimeException('Nonce denial assertions failed');
        $complete = true;
        printf("NATIVE_ADMIN_SAVE_COMPLETE %s: %d checks, 0 failures\n", $case, $checks);
        return;
    } catch (Zen_Test_Admin_Redirect $result) {
        if ($case === 'denied-nonce') throw new RuntimeException('Invalid nonce unexpectedly redirected');
        parse_str((string) parse_url($result->getMessage(), PHP_URL_QUERY), $params);
        if (($params['settings-updated'] ?? '') !== 'true' || (!$alternate && ($params['page'] ?? '') !== 'zen-options')) {
            throw new RuntimeException('Unexpected native save redirect');
        }
        if ($alternate) {
            $check(parse_url($result->getMessage(), PHP_URL_PATH) === '/wp-admin/options-reading.php' && ($params['zen_reset'] ?? '') === 'stay' && !isset($params['zen_save']), 'alternate redirect is unchanged by Zen');
        } else {
            $check(!isset($params['zen_reset']), 'save redirect discards the prior reset result');
            if ($relative_return) {
                $check(parse_url($result->getMessage(), PHP_URL_PATH) === $relative_return
                    && parse_url($result->getMessage(), PHP_URL_FRAGMENT) === 'zen-reading', 'same-screen redirect preserves path and fragment');
                $parts = explode('&', (string) parse_url($result->getMessage(), PHP_URL_QUERY));
                $token = $params['zen_save'] ?? '';
                $check(is_string($token) && $token !== '' && $parts === array('page=zen-options', 'view=a%2fb', 'view=b+c', 'flag', 'extra.empty=', 'settings-updated=true', 'zen_save=' . $token),
                    'same-screen redirect replaces Zen state without rewriting repeated, encoded or valueless plugin parameters');
            }
        }
    }
    $notice_token = $params['zen_save'] ?? '';
    $notice_key = 'zen_save_' . $user . '_' . $notice_token;
    $notices = $alternate ? get_transient('settings_errors') : ($notice_token && $notice_token !== 'unavailable' ? get_transient($notice_key) : false);
    if ($case !== 'notice-refused') $check(is_array($notices) && $notices !== array(), 'native controller persisted notices');
    if (!$alternate) {
        remove_filter('pre_transient_settings_errors', '__return_empty_array', PHP_INT_MAX);
        $check(get_transient('settings_errors') === $distinct, 'Zen POST does not consume or overwrite another form’s shared Core notice');
    }
    $codes = array_column((array) $notices, 'code');
    $check(!in_array('fixture_other_form', $codes, true), 'another form’s notice is not attached to this save');
    $check((int) get_option('zen_reading_width') === $expected_width, 'expected width persisted');
    if ($case === 'refused') {
        $row = $wpdb->get_var($wpdb->prepare("SELECT option_value FROM $wpdb->options WHERE option_name = %s", 'zen_reading_width'));
        $check($refused_writes === 1 && (string) $row === '720', 'real UPDATE refusal leaves the durable width intact');
    }
    $check((string) get_option('zen_show_back_to_top') === '0', 'explicit unchecked value persisted');
    $check((string) get_option('zen_show_toc') === '1', 'existing checked value retained');
    if ($case === 'full') {
        $check(get_option('zen_footer_text', null) === '', 'an explicit empty footer clears the saved text');
        foreach ($retired_values as $key => $value) $check(get_option($key, null) === $value, 'native save ignores stale retired input without changing ' . $key);
        $check(get_option('zen_code_head', null) === $input['zen_code_head'], 'authorized native save preserves literal backslashes');
        $check(get_option($extension_key, null) === $input[$extension_key], 'native save preserves the Settings API group extension');
    } elseif ($case === 'sparse') {
        foreach (array_keys($rejected) as $key) {
            $exists = $wpdb->get_var($wpdb->prepare("SELECT option_name FROM $wpdb->options WHERE option_name = %s", $key));
            $check($exists === null, 'rejected input leaves ' . $key . ' absent in the options table');
            $check(!in_array($key . '_not_saved', $codes, true), 'absent ' . $key . ' does not report a write failure');
        }
        foreach (array_keys($rejected) as $key) {
            $check(in_array($key . '_invalid', $codes, true), 'rejected input still reports the ' . $key . ' validation error');
        }
        $check(!in_array('settings_updated', $codes, true), 'validation errors suppress the success notice');
    } elseif ($case === 'literal-code') {
        foreach (array('zen_code_head' => $stored_head, 'zen_code_body' => '', 'zen_code_footer' => $input['zen_code_footer']) as $key => $expected) {
            // get_var() returns null for both a missing row and an empty value.
            $row = $wpdb->get_row($wpdb->prepare("SELECT option_value FROM $wpdb->options WHERE option_name = %s", $key), ARRAY_A);
            $check($row === array('option_value' => $expected), 'native save preserves exact intended bytes for ' . $key);
        }
    } elseif ($case !== 'refused') {
        $check(get_option('zen_code_head', null) === $old_values['zen_code_head'], 'omitted code preserves existing value or absence');
    }
    $field_errors = array(
        'refused' => array('zen_reading_width', '正文宽度', 'zen-reading', '_not_saved'),
        'invalid' => array('zen_reading_width', '正文宽度', 'zen-reading', '_invalid'),
        'notice-overlap' => array('zen_reading_width', '正文宽度', 'zen-reading', '_invalid'),
        'malformed-footer' => array('zen_footer_text', '自定义页脚', 'zen-footer', '_invalid'),
        'invalid-date' => array('zen_site_start_date', '博客起始日期', 'zen-footer', '_invalid'),
        'invalid-choice' => array('zen_theme_mode_default', '默认外观', 'zen-reading', '_invalid'),
        'invalid-checkbox' => array('zen_show_reading_progress', '阅读进度条', 'zen-reading', '_invalid'),
        'sparse' => array('zen_code_head', '头部代码', 'zen-code', '_invalid'),
    );
    if (isset($field_errors[$case])) {
        list($field, $label, $group, $suffix) = $field_errors[$case];
        $code = $field . $suffix;
        if ($case === 'malformed-footer') $check(get_option($field) === 'Saved footer', 'malformed footer preserves the previous text without aborting native save');
        if ($case === 'invalid-date') $check(get_option($field) === '2022-07-01', 'malformed date retains the previously saved date');
        if ($case === 'invalid-checkbox') {
            $check((string) get_option($field) === '0', 'array does not enable a disabled checkbox');
            $check(get_option('zen_show_footer_rss', null) === null, 'unknown checkbox value preserves the absent option row');
            $check(in_array('zen_show_footer_rss_invalid', $codes, true), 'absent checkbox still reports its validation error');
        }
        if ($case === 'invalid-choice') {
            $check(get_option('zen_theme_mode_default') === 'dark' && get_option('zen_copyright_license') === 'cc-by-sa-4.0', 'unknown or malformed choices preserve saved values');
            $check(get_option('zen_list_style', null) === null, 'a rejected choice does not write a previously absent option');
            foreach (array('zen_theme_mode_default', 'zen_copyright_license', 'zen_list_style') as $choice) {
                $check(in_array($choice . '_invalid', $codes, true) && !in_array($choice . '_not_saved', $codes, true), 'rejected choice reports only its validation error: ' . $choice);
            }
        }
        $check(in_array($code, $codes, true), 'native notices identify the unsaved field');
        $check(!in_array('settings_updated', $codes, true), 'native notices do not falsely claim success');
        if ($case === 'notice-overlap') {
            // Both saves complete before either result is consumed. A fresh PHP
            // process uses the same durable store and the same administrator.
            $task = proc_open(array(PHP_BINARY, __FILE__, $argv[1], 'notice-child'), array(1 => array('pipe', 'w'), 2 => STDERR), $pipes);
            if (!is_resource($task)) throw new RuntimeException('Could not start the second save');
            $child_output = stream_get_contents($pipes[1]);
            fclose($pipes[1]);
            $child_exit = proc_close($task);
            if ($child_exit || !preg_match('/^NOTICE_RESULT ([a-f0-9-]{36})$/m', $child_output, $match)) {
                throw new RuntimeException('Second native save did not persist a result: ' . $child_output);
            }
            $second_token = $match[1];
            $check($second_token !== $notice_token, 'two submissions by the same user receive distinct tokens');
        }
        // Render the settings callback without a script from the native redirect data.
        $GLOBALS['wp_settings_errors'] = array();
        $_GET = $params;
        do_action('load-toplevel_page_zen-options');
        $check(get_settings_errors() === array(), 'an early Core reader on the Zen screen does not consume the shared notice');
        ob_start();
        zen_options_page_html();
        $html = ob_get_clean();
        remove_filter('pre_transient_settings_errors', '__return_empty_array', PHP_INT_MAX);
        $check(get_transient('settings_errors') === $distinct && !str_contains($html, 'fixture_other_form'), 'Zen return neither renders nor consumes a distinct Core notice');
        $document = new DOMDocument();
        @$document->loadHTML('<?xml encoding="UTF-8">' . $html);
        $xpath = new DOMXPath($document);
        $summary = '//*[contains(concat(" ",normalize-space(@class)," ")," zen-settings-errors ")]';
        $check(trim($xpath->evaluate('string(' . $summary . '//a[@href="#' . $field . '"])')) === $label, 'error summary uses the visible label and links directly to its control');
        $check(str_contains($xpath->evaluate('string(' . $summary . ')'), '其他有效设置可能已保存'), 'summary explains partial save instead of suggesting rollback');
        $input_node = $xpath->query('//*[@id="' . $group . '" and @open]//*[@id="' . $field . '" and @aria-invalid="true"]')->item(0);
        $check($input_node !== null, 'no-script markup opens the affected group and identifies the invalid control');
        $inline_id = $field . '_save_error';
        $explanation = $case === 'refused' ? '此处显示当前保存值' : '已保留上次保存值';
        $check($input_node && in_array($inline_id, explode(' ', $input_node->getAttribute('aria-describedby')), true) && str_contains($xpath->evaluate('string(//*[@id="' . $inline_id . '"])'), $explanation), 'field-near explanation is connected to the control');
        if ($case === 'notice-overlap') {
            $_GET['zen_save'] = $second_token;
            ob_start();
            zen_options_page_html();
            $second_html = ob_get_clean();
            $check(str_contains($second_html, 'setting-error-settings_updated') && !str_contains($second_html, $inline_id), 'second return shows only its success after the first return showed its field error');
            ob_start();
            zen_options_page_html();
            $repeat_html = ob_get_clean();
            $check(!str_contains($repeat_html, 'setting-error-settings_updated'), 'reloading an already-consumed result does not replay success');
        }
    } elseif ($case === 'notice-refused') {
        $check($notice_token === 'unavailable' && !$notices, 'a failed notice write does not claim save success');
        $_GET = $params;
        $GLOBALS['wp_settings_errors'] = array();
        ob_start();
        zen_options_page_html();
        $html = ob_get_clean();
        $check(str_contains($html, 'setting-error-zen_save_unavailable') && !str_contains($html, 'setting-error-settings_updated'), 'return renders a neutral warning when feedback storage is unavailable');
    } elseif ($case !== 'sparse') {
        $check(in_array('settings_updated', $codes, true), 'a valid save/unchanged value is not reported as a failure');
        $check(!in_array('zen_reading_width_not_saved', $codes, true), 'native notices do not include spurious write failure');
        if ($case === 'decimal') $check((int) get_option('zen_excerpt_length') === 60, 'integral exponent persists as an integer');
    }
} finally {
    // Do not reuse form-specific raw code when restoring the fixture snapshot.
    $_POST = array();
    if (isset($refuse)) remove_filter('query', $refuse);
    if (isset($refuse_notice)) remove_filter('query', $refuse_notice);
    if (!empty($notice_token) && $notice_token !== 'unavailable' && (!$notice_child || $failures)) delete_transient($notice_key);
    if (isset($second_token)) delete_transient('zen_save_' . $user . '_' . $second_token);
    foreach ($old_values as $key => $value) {
        if ($value === null) delete_option($key); else update_option($key, $value);
    }
    if ($old_errors === false) delete_transient('settings_errors'); else set_transient('settings_errors', $old_errors, 30);
    $session->destroy($token);
}
$complete = true;
if ($notice_child && !$failures) printf("NOTICE_RESULT %s\n", $notice_token);
printf("NATIVE_ADMIN_SAVE_COMPLETE %s: %d checks, %d failures\n", $argv[2] ?? $case, $checks, $failures);
exit($failures ? 1 : 0);
