<?php

if (wp_get_environment_type() !== 'local' || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL) {
    throw new RuntimeException('Requires disposable local WordPress with outbound HTTP blocked.');
}

add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);

function c767_moderation_check($condition, $label)
{
    if (!$condition) throw new RuntimeException($label);
    echo 'PASS ' . $label . PHP_EOL;
}

function c767_report_page($query = [], $body = [])
{
    $original = [$_GET, $_POST, $_REQUEST];
    $_GET = $query;
    $_POST = $body;
    $_REQUEST = array_merge($query, $body);
    ob_start();
    try {
        C767_Admin_Dashboard::render_community_reports();
        return ob_get_contents();
    } finally {
        ob_end_clean();
        [$_GET, $_POST, $_REQUEST] = $original;
    }
}

global $wpdb;
$admin = 1;
$member = wp_insert_user([
    'user_login' => 'network-moderation-test-member',
    'user_email' => 'network-moderation-member@example.test',
    'user_pass' => wp_generate_password(24),
    'role' => 'subscriber',
]);
if (is_wp_error($member)) throw new RuntimeException($member->get_error_message());
$profile_id = wp_insert_post([
    'post_type' => 'listing', 'post_status' => 'publish', 'post_author' => $admin,
    'post_title' => 'Network moderation example',
]);
$reports = C767_Social_Database::table('reports');
$now = current_time('mysql', true);
$wpdb->insert($reports, [
    'object_type' => 'listing', 'object_id' => $profile_id, 'reporter_user_id' => $member,
    'reason' => 'harassment', 'details' => '', 'status' => 'open', 'created_at' => $now, 'updated_at' => $now,
]);
$report_id = (int) $wpdb->insert_id;
$status = static function () use ($wpdb, $reports, $report_id) {
    return $wpdb->get_var($wpdb->prepare("SELECT status FROM $reports WHERE id = %d", $report_id));
};

wp_set_current_user($admin);
$open_html = c767_report_page();
c767_moderation_check(strpos($open_html, 'Network moderation example') !== false
    && strpos($open_html, 'post=' . $profile_id) !== false && strpos($open_html, 'Harassment') !== false,
    'Administrators can read a profile report and open the existing listing editor');

$deny = static function () {
    return static function () { throw new DomainException('moderation_denied'); };
};
add_filter('wp_die_handler', $deny);
$attempt = static function () use ($report_id) {
    try {
        c767_report_page([], ['c767_report_id' => $report_id, 'c767_report_action' => 'resolved', '_wpnonce' => 'invalid']);
    } catch (DomainException $error) {
        return $error->getMessage() === 'moderation_denied';
    }
    return false;
};
c767_moderation_check($attempt() && $status() === 'open', 'A moderator requires a valid report-specific nonce');
wp_set_current_user($member);
c767_moderation_check($attempt() && $status() === 'open', 'Ordinary members cannot access or modify the moderation queue');
remove_filter('wp_die_handler', $deny);

wp_set_current_user($admin);
c767_report_page([], [
    'c767_report_id' => $report_id, 'c767_report_action' => 'resolved',
    '_wpnonce' => wp_create_nonce('c767_moderate_report_' . $report_id),
]);
c767_moderation_check($status() === 'resolved'
    && strpos(c767_report_page(), 'Network moderation example') === false
    && strpos(c767_report_page(['status' => 'resolved']), 'Network moderation example') !== false
    && get_post_status($profile_id) === 'publish', 'Resolving a report updates the queue while preserving the reported listing');
