<?php
/** Before replacement, invoke with C767_NETWORK_MIGRATION_SEED set to true. Run again after upgrade. */
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL) {
    throw new RuntimeException('The migration fixture requires offline local WordPress.');
}

if (defined('C767_NETWORK_MIGRATION_SEED') && C767_NETWORK_MIGRATION_SEED) {
    if (class_exists('C767_Network')) {
        throw new RuntimeException('Seed the fixture on the pre-network CMS.');
    }
    $buyer = wp_insert_user(['user_login' => 'migration-buyer', 'user_email' => 'migration-buyer@example.test', 'user_pass' => wp_generate_password(), 'role' => 'subscriber']);
    $owner = wp_insert_user(['user_login' => 'migration-owner', 'user_email' => 'migration-owner@example.test', 'user_pass' => wp_generate_password(), 'role' => 'subscriber']);
    if (is_wp_error($buyer) || is_wp_error($owner)) {
        throw new RuntimeException('Could not create migration fixture accounts.');
    }
    $public_id = wp_insert_post(['post_type' => 'listing', 'post_status' => 'publish', 'post_author' => $owner, 'post_title' => 'Migration public listing']);
    $draft_id = wp_insert_post(['post_type' => 'listing', 'post_status' => 'draft', 'post_author' => $owner, 'post_title' => 'Migration draft listing']);
    C767_Social_Database::toggle_follow($buyer, 'listing', $public_id);
    C767_Social_Database::toggle_follow($buyer, 'listing', $draft_id);
    C767_Social_Database::toggle_follow($owner, 'listing', $public_id);
    update_option('c767_network_migration_fixture', compact('buyer', 'owner', 'public_id', 'draft_id'));
    echo 'PASS seeded legacy public, draft, and self follows before upgrade' . PHP_EOL;
    return;
}

$fixture = get_option('c767_network_migration_fixture');
if (!class_exists('C767_Network') || !is_array($fixture)) {
    throw new RuntimeException('Run the pre-upgrade seed in the same local database first.');
}
global $wpdb;
$follows = C767_Network_Storage::table('follows');
$rows = $wpdb->get_results($wpdb->prepare("SELECT follower_user_id, follower_listing_id, subject_id FROM $follows WHERE subject_id IN (%d, %d)", $fixture['public_id'], $fixture['draft_id']), ARRAY_A);
if (count($rows) !== 1 || (int) $rows[0]['follower_user_id'] !== $fixture['buyer'] || (int) $rows[0]['follower_listing_id'] !== 0 || (int) $rows[0]['subject_id'] !== $fixture['public_id']) {
    throw new RuntimeException('Legacy follow migration did not preserve only the eligible private-account relationship.');
}
if (get_posts(['post_type' => 'listing', 'author' => $fixture['buyer'], 'post_status' => 'any'])) {
    throw new RuntimeException('Migration unexpectedly created a buyer profile.');
}
C767_Network_Storage::install();
if ((int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $follows WHERE subject_id = %d", $fixture['public_id'])) !== 1) {
    throw new RuntimeException('A repeated migration duplicated the existing follow.');
}
echo 'PASS eligible legacy follow migrated once, buyer stayed private, and orphaned/self relationships were omitted' . PHP_EOL;
