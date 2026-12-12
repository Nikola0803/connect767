<?php
/** Run with wp eval-file in an isolated WordPress lab, with external HTTP blocked. */

if (!defined('ABSPATH') || wp_get_environment_type() !== 'local'
    || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL
    || !class_exists('C767_Marketing_Growth')) {
    throw new RuntimeException('Run only on local WordPress with Connect767 CMS active and external HTTP blocked.');
}

add_filter('pre_wp_mail', '__return_true', PHP_INT_MAX);

$assert = static function ($ok, $message) {
    if (!$ok) {
        throw new RuntimeException($message);
    }
    echo 'PASS: ' . $message . PHP_EOL;
};

$request = static function ($path, $user_id = 0, $body = []) {
    $request = new WP_REST_Request('POST', '/connect767/v1' . $path);
    if ($user_id) {
        $request->set_header('Authorization', 'Bearer ' . C767_JWT::issue(['user_id' => $user_id]));
    }
    $request->set_body_params($body);
    return rest_do_request($request);
};

$name = strtolower(wp_generate_password(12, false, false));
$owner = wp_create_user('listing-draft-' . $name, wp_generate_password(24), $name . '@example.test');
$guest = wp_create_user('listing-guest-' . $name, wp_generate_password(24), $name . '-guest@example.test');
$post_id = wp_insert_post([
    'post_type' => 'listing', 'post_status' => 'draft', 'post_author' => $owner,
    'post_title' => 'Fixture studio', 'post_content' => 'Existing profile details.',
], true);
update_post_meta($post_id, 'tier', 'Classified');
update_post_meta($post_id, 'payment_status', 'unpaid');
update_post_meta($post_id, 'logo', 'https://example.test/uploaded-logo.png');
update_post_meta($post_id, 'gallery', wp_json_encode([['url' => 'https://example.test/uploaded-photo.png', 'alt' => 'Existing upload']]));

global $wpdb;
$events = C767_Marketing_Growth::table();
$count = static function ($event, $column, $value) use ($wpdb, $events) {
    return (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $events WHERE event_name = %s AND $column = %d", $event, $value));
};

$resume_path = '/listings/' . $post_id . '/resume';
$assert($request($resume_path, $guest)->get_status() === 403, 'Only the owner can resume the private listing');
$resume = $request($resume_path, $owner);
$data = $resume->get_data();
$assert($resume->get_status() === 200 && ($data['stage'] ?? '') === 'payment', 'Unpaid Classified listing resumes at payment');
$assert(($data['form']['description'] ?? '') === 'Existing profile details.'
    && ($data['form']['logoPreview'] ?? '') === 'https://example.test/uploaded-logo.png'
    && ($data['form']['galleryPreviews'][0] ?? '') === 'https://example.test/uploaded-photo.png', 'Existing details and media are returned');
$request($resume_path, $owner);
$assert($count('listing_draft_resumed', 'object_id', $post_id) === 1, 'Resuming the same saved draft records one conversion event');

do_action('c767_listing_submitted', $post_id, $owner, 'Classified');
$assert($count('listing_published', 'object_id', $post_id) === 0, 'Saving and submitting a private draft do not count as publication');

do_action('c767_user_registered', $owner, 'business');
do_action('c767_user_registered', $owner, 'business');
$assert($count('registration_completed', 'user_id', $owner) === 1, 'Registration completion is deduplicated');

update_post_meta($post_id, 'payment_status', 'paid');
wp_update_post(['ID' => $post_id, 'post_status' => 'publish']);
$assert(get_post_status($post_id) === 'publish' && $count('listing_published', 'object_id', $post_id) === 1, 'Publication is counted after WordPress publishes the listing');
wp_update_post(['ID' => $post_id, 'post_status' => 'draft']);
wp_update_post(['ID' => $post_id, 'post_status' => 'publish']);
$assert($count('listing_published', 'object_id', $post_id) === 1, 'Re-publishing the same listing does not duplicate the conversion');

$private_query = $request('/marketing/events', 0, ['event' => 'page_view', 'path' => '/auth/reset-password?key=fixture-secret&login=fixture']);
$last_path = $wpdb->get_var("SELECT landing_path FROM $events ORDER BY id DESC LIMIT 1");
$assert($private_query->get_status() === 200 && $last_path === '/auth/reset-password', 'Analytics storage strips private query strings');
$assert($request('/marketing/events', 0, ['event' => 'listing_published'])->get_status() === 400, 'Public analytics cannot report a publication');
