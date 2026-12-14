<?php
/** Run only in a disposable, offline WordPress fixture. */
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL) {
    throw new RuntimeException('The profile network fixture requires offline local WordPress.');
}

$emails = 0;
add_filter('pre_wp_mail', static function () use (&$emails) {
    $emails++;
    return true;
}, PHP_INT_MIN);
add_filter('pre_http_request', static function () {
    return new WP_Error('network_test_offline', 'This fixture cannot make external requests.');
}, PHP_INT_MAX);

function network_check(bool $ok, string $label): void
{
    if (!$ok) {
        throw new RuntimeException($label);
    }
    echo 'PASS ' . $label . PHP_EOL;
}

function network_request(string $method, string $path, array $params = [], int $user = 0): WP_REST_Response
{
    wp_set_current_user(0);
    $request = new WP_REST_Request($method, '/connect767/v1' . $path);
    if ($method === 'GET') {
        $request->set_query_params($params);
    } else {
        $request->set_body_params($params);
    }
    if ($user) {
        $request->set_header('Authorization', 'Bearer ' . C767_JWT::issue(['user_id' => $user]));
    }
    return rest_do_request($request);
}

function network_ok(WP_REST_Response $response): bool
{
    return $response->get_status() >= 200 && $response->get_status() < 300;
}

function network_action(int $user, int $actor, int $target, string $action, array $extra = []): WP_REST_Response
{
    return network_request('POST', '/network/action', $extra + ['actorId' => $actor, 'profileId' => $target, 'action' => $action], $user);
}

function network_status(int $user, int $actor, int $target): array
{
    $response = network_request('GET', '/network/status', ['ids' => (string) $target, 'actorId' => $actor], $user);
    return (array) (((array) ($response->get_data()['profiles'] ?? []))[$target] ?? []);
}

function network_list(int $user, int $actor, string $kind, int $target = 0, array $params = []): array
{
    $query = $params + ['actorId' => $actor, 'kind' => $kind];
    if ($target) {
        $query['profileId'] = $target;
    }
    return (array) network_request('GET', '/network/list', $query, $user)->get_data();
}

function network_user(string $label): int
{
    $id = wp_insert_user([
        'user_login' => 'network-fixture-' . $label,
        'user_email' => 'network-fixture-' . $label . '@example.test',
        'display_name' => 'Private account ' . $label,
        'user_pass' => wp_generate_password(),
        'role' => 'subscriber',
    ]);
    if (is_wp_error($id)) {
        throw new RuntimeException($id->get_error_message());
    }
    return (int) $id;
}

function network_profile(int $user, string $title, bool $personal = false, string $status = 'publish'): int
{
    $id = wp_insert_post(['post_type' => 'listing', 'post_status' => $status, 'post_title' => $title, 'post_author' => $user], true);
    if (is_wp_error($id)) {
        throw new RuntimeException($id->get_error_message());
    }
    update_post_meta($id, 'contact_email', 'never-network@example.test');
    update_post_meta($id, 'phone', '+1 767 555 0198');
    if ($personal) {
        $response = network_request('POST', '/network/settings', ['actorId' => $id, 'type' => 'personal'], $user);
        network_check(network_ok($response), 'A published owner can explicitly set their identity to professional');
    }
    return $id;
}

$owner = network_user('owner');
$peer = network_user('peer');
$buyer = network_user('buyer');
$third = network_user('third');
$owner_profile = network_profile($owner, 'Avery Design Professional', true);
$owner_business = network_profile($owner, 'Island Design Business');
$peer_profile = network_profile($peer, 'Jordan Photography Professional', true);
$third_profile = network_profile($third, 'Morgan Studio Professional', true);
$draft = network_profile($peer, 'Unpublished directory profile', false, 'draft');

$identities = network_request('GET', '/network/identities', [], $owner)->get_data()['profiles'] ?? [];
network_check(count($identities) === 2 && in_array($owner_business, array_column($identities, 'id'), true), 'Multiple published profiles are listed only for their owner');
network_check((network_request('GET', '/network/identities', [], $buyer)->get_data()['profiles'] ?? null) === [], 'A buyer has no automatically created public identity');
network_check((network_status(0, 0, $owner_business)['type'] ?? '') === 'business', 'Existing public listings default to business identities');
network_check(!network_ok(network_action(0, 0, $owner_profile, 'follow')), 'A guest cannot follow');
network_check(!network_ok(network_action($buyer, $peer_profile, $owner_profile, 'follow')), 'An account cannot act as another member’s profile');
network_check(!network_ok(network_action($peer, $draft, $owner_profile, 'follow')), 'An unpublished profile cannot act');
network_check(!network_ok(network_action($owner, $owner_profile, $owner_business, 'follow')), 'An account cannot follow its own managed profiles');
network_check(!network_ok(network_action($owner, $owner_business, $peer_profile, 'connect')), 'Business identities cannot request professional connections');
network_check(!network_ok(network_action($buyer, 0, $owner_profile, 'connect')), 'Private accounts cannot request professional connections');

network_check(network_ok(network_action($buyer, 0, $owner_profile, 'follow')) && network_ok(network_action($buyer, 0, $owner_profile, 'follow')), 'A private member can follow and safely retry a follow');
network_check(network_ok(network_action($peer, $peer_profile, $owner_profile, 'follow')), 'A public professional identity can follow independently');
network_check((network_status(0, 0, $owner_profile)['followers'] ?? 0) === 2, 'Duplicate actions leave follower counts accurate');
$public_followers = network_list(0, 0, 'followers', $owner_profile);
$public_data = wp_json_encode($public_followers);
network_check(array_column($public_followers['items'] ?? [], 'id') === [$peer_profile] && !preg_match('/example\.test|555 0198|Private account/i', $public_data), 'Public lists omit buyers and private contact fields');
network_check((network_status($peer, $peer_profile, $owner_profile)['viewerFollowing'] ?? false) && !(network_status($peer, 0, $owner_profile)['viewerFollowing'] ?? true), 'Follow state belongs to the selected identity');

$owner_notifications = network_request('GET', '/community/notifications', ['group' => 'network'], $owner)->get_data();
network_check(count($owner_notifications['notifications'] ?? []) === 2 && strpos(wp_json_encode($owner_notifications), 'Private account') === false, 'Follow notifications deduplicate and preserve private actor data');
$event = $owner_notifications['notifications'][0]['id'];
network_request('POST', '/community/notifications/read', ['ids' => [$event]], $buyer);
network_check((network_request('GET', '/community/notifications', ['group' => 'network'], $owner)->get_data()['unread'] ?? 0) === 2, 'A different account cannot mark an alert as read');
network_request('POST', '/community/notifications/read', ['ids' => [$event]], $owner);
network_check((network_request('GET', '/community/notifications', ['group' => 'network'], $owner)->get_data()['unread'] ?? 0) === 1, 'Reading an alert updates the owner’s unread count');
network_request('POST', '/network/settings', ['actorId' => $owner_profile, 'notifyFollowers' => false], $owner);
network_action($third, $third_profile, $owner_profile, 'follow');
network_check(count(network_request('GET', '/community/notifications', ['group' => 'network'], $owner)->get_data()['notifications'] ?? []) === 2, 'A disabled follow preference suppresses new in-app notifications');

network_request('POST', '/network/settings', ['actorId' => $owner_profile, 'requests' => 'nobody', 'lists' => 'only_me'], $owner);
network_check(!network_ok(network_action($peer, $peer_profile, $owner_profile, 'connect')), 'Connection request privacy is enforced server-side');
network_check(empty(network_list(0, 0, 'followers', $owner_profile)['items']) && count(network_list($owner, $owner_profile, 'followers')['items'] ?? []) === 2, 'Private relationship lists are visible to the owner only');
network_request('POST', '/network/settings', ['actorId' => $owner_profile, 'requests' => 'everyone', 'lists' => 'public'], $owner);

network_check(network_ok(network_action($owner, $owner_profile, $peer_profile, 'connect')), 'A professional can send a request');
network_action($owner, $owner_profile, $peer_profile, 'connect');
network_action($peer, $peer_profile, $owner_profile, 'connect');
network_check((network_status($owner, $owner_profile, $peer_profile)['connectionState'] ?? '') === 'pending' && (network_status($peer, $peer_profile, $owner_profile)['connectionState'] ?? '') === 'incoming', 'Repeated and opposite requests preserve one canonical pending relationship');
network_check(array_column(network_list($peer, $peer_profile, 'incoming')['items'], 'id') === [$owner_profile] && array_column(network_list($owner, $owner_profile, 'sent')['items'], 'id') === [$peer_profile], 'The canonical request appears once in incoming and sent lists');
network_check(!network_ok(network_action($owner, $owner_profile, $peer_profile, 'accept')), 'Only the recipient may accept a pending request');
network_check(network_ok(network_action($peer, $peer_profile, $owner_profile, 'accept')) && network_ok(network_action($peer, $peer_profile, $owner_profile, 'accept')), 'A recipient can accept and retry without duplicate relationships');
network_check((network_status($owner, $owner_profile, $peer_profile)['connectionState'] ?? '') === 'connected' && !(network_status($owner, $owner_profile, $peer_profile)['viewerFollowing'] ?? true), 'Connection acceptance leaves follow settings unchanged');
$peer_alerts = network_request('GET', '/community/notifications', ['group' => 'network'], $peer)->get_data()['notifications'] ?? [];
$owner_alerts = network_request('GET', '/community/notifications', ['group' => 'network'], $owner)->get_data()['notifications'] ?? [];
network_check(count(array_filter($peer_alerts, static fn ($event) => $event['type'] === 'network_request')) === 1 && count(array_filter($owner_alerts, static fn ($event) => $event['type'] === 'network_accepted')) === 1, 'Connection request and acceptance notifications deduplicate');
network_check(network_ok(network_action($owner, $owner_profile, $peer_profile, 'disconnect')), 'Either member can remove a connection');
network_action($owner, $owner_profile, $peer_profile, 'connect');
network_check(network_ok(network_action($owner, $owner_profile, $peer_profile, 'cancel')) && empty(network_list($peer, $peer_profile, 'incoming')['items']), 'The sender can cancel and the incoming request disappears');
network_action($peer, $peer_profile, $owner_profile, 'connect');
network_check(network_ok(network_action($owner, $owner_profile, $peer_profile, 'decline')) && empty(network_list($peer, $peer_profile, 'sent')['items']), 'The recipient can decline a request');

$community_post = static function (string $title, string $status = 'publish', string $visibility = '') use ($owner, $owner_profile) {
    $id = wp_insert_post(['post_type' => 'community_update', 'post_status' => $status, 'post_title' => $title, 'post_content' => $title, 'post_author' => $owner]);
    update_post_meta($id, '_community_listing_id', $owner_profile);
    if ($visibility) {
        update_post_meta($id, '_community_visibility', $visibility);
    }
    return $id;
};
$public_post = $community_post('Public network fixture post');
$private_post = $community_post('Private network fixture post', 'publish', 'private');
$draft_post = $community_post('Draft network fixture post', 'draft');
$protected_post = $community_post('Protected network fixture post');
wp_update_post(['ID' => $protected_post, 'post_password' => 'local-fixture-only']);
$deleted_post = $community_post('Deleted network fixture post');
wp_delete_post($deleted_post, true);
$feed = network_request('GET', '/community/posts', ['tab' => 'following', 'actorId' => $peer_profile], $peer)->get_data();
network_check(array_column($feed['posts'] ?? [], 'id') === [$public_post], 'Following contains only permitted public posts of the acting identity');
network_check(empty(network_request('GET', '/community/posts', ['tab' => 'following'], 0)->get_data()['posts']), 'Guest Following is empty and keeps the public discovery feed available');

network_action($owner, $owner_profile, $peer_profile, 'follow');
network_action($owner, $owner_profile, $peer_profile, 'connect');
network_check(network_ok(network_action($peer, $peer_profile, $owner_profile, 'block')), 'Blocking is available to a signed-in member');
network_check(!network_ok(network_action($owner, $owner_profile, $peer_profile, 'follow')) && !network_ok(network_action($owner, $owner_profile, $peer_profile, 'connect')) && !network_ok(network_action($owner, $owner_business, $peer_profile, 'follow')), 'An account-wide block prevents new actions from every managed profile');
network_check(empty(network_list($owner, $owner_profile, 'sent')['items']) && empty(network_list($peer, $peer_profile, 'following')['items']), 'Blocking clears pending requests and follows in both directions');
network_check(!in_array($public_post, array_column(network_request('GET', '/community/posts', ['tab' => 'for-you'], $peer)->get_data()['posts'] ?? [], 'id'), true), 'Blocked accounts cannot expose their posts in discovery');
network_check(!network_ok(network_request('POST', "/community/posts/$public_post/reactions", ['type' => 'like'], $peer)), 'Blocked accounts cannot interact directly with a hidden post');
network_check(network_ok(network_action($peer, $peer_profile, $owner_profile, 'unblock')) && !(network_status($peer, $peer_profile, $owner_profile)['viewerFollowing'] ?? true), 'Unblocking does not silently rebuild a previous relationship');

network_check(network_ok(network_action($buyer, 0, $owner_profile, 'unfollow')) && network_ok(network_action($buyer, 0, $owner_profile, 'unfollow')), 'Unfollowing is safe to repeat');
$report = network_action($buyer, 0, $owner_profile, 'report', ['reason' => 'other']);
network_check(network_ok($report), 'Profile reporting goes through moderation');
global $wpdb;
$reports = C767_Social_Database::table('reports');
network_check((int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $reports WHERE object_id = %d AND reporter_user_id = %d", $owner_profile, $buyer)) === 1, 'The profile report is stored in the existing reports table');

$test_ids = [];
for ($i = 1; $i <= 25; $i++) {
    $list_owner = network_user('page-' . $i);
    $profile = network_profile($list_owner, sprintf('Network Example %02d', $i));
    $test_ids[] = $profile;
    network_action($list_owner, $profile, $owner_business, 'follow');
}
$page_one = network_list(0, 0, 'followers', $owner_business, ['page' => 1]);
$page_two = network_list(0, 0, 'followers', $owner_business, ['page' => 2]);
$shown = array_merge(array_column($page_one['items'] ?? [], 'id'), array_column($page_two['items'] ?? [], 'id'));
network_check(!empty($page_one['hasMore']) && count($shown) === 25 && count(array_unique($shown)) === 25, 'Network lists paginate without duplicates');
network_check(array_column(network_list(0, 0, 'followers', $owner_business, ['search' => 'Example 23'])['items'], 'id') === [$test_ids[22]], 'Profile search filters relationship results before pagination');

network_action($third, $third_profile, $owner_business, 'follow');
update_user_meta($third, '_c767_network_suspended', 'yes');
network_check(network_status(0, 0, $third_profile) === [] && !network_ok(network_action($third, 0, $owner_profile, 'follow')), 'A suspended account cannot appear or act in the network');
network_check((network_status(0, 0, $owner_business)['followers'] ?? 0) === 25, 'Suspension removes the account’s follows from counts');
delete_user_meta($third, '_c767_network_suspended');

network_action($peer, $peer_profile, $owner_profile, 'follow');
wp_update_post(['ID' => $owner_profile, 'post_status' => 'draft']);
network_check(network_status(0, 0, $owner_profile) === [] && empty(network_request('GET', '/community/posts', ['tab' => 'following', 'actorId' => $peer_profile], $peer)->get_data()['posts']), 'Unpublishing a directory profile hides its network status and feed content');
wp_delete_post($owner_profile, true);
network_check(empty(network_list($peer, $peer_profile, 'following')['items']), 'Deleting a profile removes it from network lists');
require_once ABSPATH . 'wp-admin/includes/user.php';
$deleted_account = (int) get_post_field('post_author', $test_ids[0]);
wp_delete_user($deleted_account);
network_check((network_status(0, 0, $owner_business)['followers'] ?? 0) === 24, 'Deleting an account clears its follows and updates counts');

$follows = C767_Network_Storage::table('follows');
$connections = C767_Network_Storage::table('connections');
$limits = C767_Network_Storage::table('limits');
$now = current_time('mysql', true);
network_action($buyer, 0, $owner_business, 'follow');
$duplicate = $wpdb->query($wpdb->prepare("INSERT IGNORE INTO $follows
    (follower_user_id, follower_listing_id, subject_id, subject_user_id, created_at) VALUES (%d, 0, %d, %d, %s)",
    $buyer, $owner_business, $owner, $now));
network_check($duplicate === 0 && (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $follows
    WHERE follower_user_id = %d AND follower_listing_id = 0 AND subject_id = %d", $buyer, $owner_business)) === 1,
    'The database rejects duplicate follow rows independently of the REST handler');

network_action($peer, $peer_profile, $third_profile, 'connect');
$duplicate = $wpdb->query($wpdb->prepare("INSERT IGNORE INTO $connections
    (profile_low, profile_high, user_low, user_high, requested_by, state, updated_at) VALUES (%d, %d, %d, %d, %d, 'pending', %s)",
    $peer_profile, $third_profile, $peer, $third, $third_profile, $now));
network_check($duplicate === 0 && (network_status($third, $third_profile, $peer_profile)['connectionState'] ?? '') === 'incoming',
    'The canonical profile-pair database key rejects a second connection row');

$request_alerts = static function () use ($third, $peer_profile) {
    $notifications = network_request('GET', '/community/notifications', ['group' => 'network'], $third)->get_data()['notifications'] ?? [];
    return array_values(array_filter($notifications, static fn ($item) => $item['type'] === 'network_request' && ($item['payload']['actorId'] ?? 0) === $peer_profile));
};
$request_alert = $request_alerts()[0];
network_request('POST', '/community/notifications/read', ['ids' => [$request_alert['id']]], $third);
network_action($peer, $peer_profile, $third_profile, 'cancel');
network_action($peer, $peer_profile, $third_profile, 'connect');
network_action($peer, $peer_profile, $third_profile, 'connect');
$retried_alerts = $request_alerts();
network_check(count($retried_alerts) === 1 && $retried_alerts[0]['id'] === $request_alert['id'] && !$retried_alerts[0]['read'],
    'A new request after cancellation refreshes one alert and identical retries leave it deduplicated');

$limit_user = network_user('rate-limit');
$limit_profile = network_profile($limit_user, 'Rate limit fixture professional', true);
$wpdb->insert($limits, ['user_id' => $limit_user, 'action_kind' => 'follow', 'window_started' => intdiv(time(), 60) * 60, 'attempts' => 39]);
network_check(network_ok(network_action($limit_user, $limit_profile, $owner_business, 'follow'))
    && network_ok(network_action($limit_user, $limit_profile, $owner_business, 'follow'))
    && network_action($limit_user, $limit_profile, $peer_profile, 'follow')->get_status() === 429,
    'The follow quota rejects excess writes without charging a harmless replay');
$wpdb->insert($limits, ['user_id' => $limit_user, 'action_kind' => 'connect', 'window_started' => intdiv(time(), 900) * 900, 'attempts' => 14]);
network_check(network_ok(network_action($limit_user, $limit_profile, $peer_profile, 'connect'))
    && network_ok(network_action($limit_user, $limit_profile, $peer_profile, 'connect'))
    && network_action($limit_user, $limit_profile, $third_profile, 'connect')->get_status() === 429,
    'The connection request quota rejects excess writes without charging a harmless replay');
network_check($emails === 0, 'Network actions and fixture feeds do not send email');
