<?php
/** php tests/archive-context-regression.php: real template, explicit WordPress boundaries. */
define('ABSPATH',dirname(__DIR__).'/theme/zen/');define('HOUR_IN_SECONDS',3600);
$cache=[];$language='zh';$locale='zh_CN';$queries=0;$hooks=[];
function add_action($hook,$callback,...$args){$GLOBALS['hooks'][$hook][]=$callback;}
function get_header(){}function get_footer(){}function the_title(){echo 'Archives';}
function __($value,$domain=''){return $value;}
function post_password_required(){return false;}
function have_posts(){return false;}
function get_the_ID(){return 1;}
function get_post_field(){return '';}
function get_locale(){return $GLOBALS['locale'];}
function home_url(){return 'https://example.test';}
function is_multisite(){return false;}
function pll_current_language(){return $GLOBALS['language'];}
function get_transient($key){return $GLOBALS['cache'][$key]??false;}
function set_transient($key,$value,$ttl){$GLOBALS['cache'][$key]=$value;}
function delete_transient($key){unset($GLOBALS['cache'][$key]);}
function get_option($key,$default=false){return $key==='permalink_structure'?'/%postname%/':($GLOBALS['opts'][$key]??$default);}
function update_option($key,$value,$autoload=null){$GLOBALS['opts'][$key]=$value;}
function wp_generate_uuid4(){return uniqid('generation-');}
function get_post_type($id){$GLOBALS['type_reads']=($GLOBALS['type_reads']??0)+1;return 'post';}
function get_post_status($id){return 'publish';}
function get_the_title($post=null){return $post ? $GLOBALS['language'].' '.$GLOBALS['locale'].' title' : 'Archives';}
function get_permalink($post){return '/'.$GLOBALS['language'].'/post/'.$post->ID;}
function get_the_date($format,$post){return $format==='Y'?'2026':'2026-10-19';}
function wp_reset_postdata(){}function esc_html($value){return htmlspecialchars((string)$value,ENT_QUOTES);}
function esc_url($value){return esc_html($value);}
function add_filter(...$args) {}
function remove_filter(...$args) {}
class WP_Query{public $posts;public $max_num_pages=1;function get($key){return $key==='posts_per_page'?500:'';}function query($args){$GLOBALS['queries']++;$this->posts=$GLOBALS['archive_fixture_posts']??[(object)['ID'=>7]];if($hook=$GLOBALS['query_hook']??null){unset($GLOBALS['query_hook']);$hook();}}}
function esc_attr($value){return esc_html($value);}
function zen_get_option($name){return $GLOBALS['date_style']??'editorial';}
require ABSPATH.'inc/template-tags.php';
function render_archive(){ob_start();include ABSPATH.'page-archives.php';return ob_get_clean();}
function check($ok,$label){echo ($ok?'PASS ':'FAIL ').$label.PHP_EOL;if(!$ok)$GLOBALS['failures']=($GLOBALS['failures']??0)+1;}
$zh=render_archive();$language='en';$locale='en_US';$en=render_archive();
check(str_contains($en,'en en_US title')&&!str_contains($en,'zh zh_CN title'),'archive language does not reuse another language');
$language='zh';$locale='zh_CN';$again=render_archive();check($again===$zh&&$queries===2,'each language reuses its own warm cache');
$date_style='classic';$legacy=render_archive();
check($legacy===$zh && str_contains($legacy,'datetime="2026-10-19">10月 19日</time>') && $queries===2,'retired date setting leaves the warm archive and ISO date unchanged');
$locale='zh_TW';$translated=render_archive();check(str_contains($translated,'zh zh_TW title'),'locale-specific filtered titles have independent cache');
$warm_key=zen_archive_cache_key();
check($warm_key==='zen_archives_v7_'.md5($locale.':'.$language.'::'.home_url()),'single-site keeps the existing archive key and does not inspect the post table');
$type_reads=0;
foreach(['post_tag','category'] as $taxonomy){foreach($hooks['deleted_term_relationships'] as $fn)$fn(7,[1],$taxonomy);}
check($type_reads===0 && zen_archive_cache_key()===$warm_key && is_array(get_transient($warm_key)), 'tag removal and category removal under non-category permalinks skip post lookups and keep the archive warm');
$type_reads=0;
foreach($hooks['deleted_term_relationships'] as $fn)$fn(7,[1],'language');
check($type_reads===1 && get_transient(zen_archive_cache_key())===false,'language relationship removal still checks the post and invalidates the archive');
$old_key=zen_archive_cache_key();
$query_hook=static function(){
    $GLOBALS['archive_fixture_posts']=[];
    zen_clear_archives_cache();
};
$stale=render_archive();
check(str_contains($stale,'zh zh_TW title') && is_array(get_transient($old_key)), 'late old snapshot reached the storage boundary');
check(!str_contains(render_archive(),'zh zh_TW title'), 'late old snapshot is no longer reachable after invalidation');
foreach(['timezone_string','gmt_offset'] as $key){$cache[zen_uptime_cache_key()]=['days'=>1];foreach($hooks['update_option_'.$key]??[] as $fn)$fn();check(!isset($cache[zen_uptime_cache_key()]),$key.' invalidates uptime');}
exit(empty($GLOBALS['failures'])?0:1);
