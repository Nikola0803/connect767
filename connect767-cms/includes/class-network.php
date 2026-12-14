<?php

if (!defined('ABSPATH')) {
    exit;
}

class C767_Network
{
    const PROFILE_TYPE = 'network_profile_type';
    const SETTINGS = '_c767_network_settings';
    const PAGE_SIZE = 20;

    public static function init()
    {
        C767_Network_Storage::install();
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
        add_action('transition_post_status', [__CLASS__, 'profile_transition'], 10, 3);
        add_action('post_updated', [__CLASS__, 'profile_updated'], 10, 3);
        add_action('before_delete_post', [__CLASS__, 'profile_deleted'], 10, 2);
        add_action('delete_user', [__CLASS__, 'account_deleted']);
        add_action('wpmu_delete_user', [__CLASS__, 'account_deleted']);
        foreach (['added', 'updated'] as $action) {
            add_action($action . '_post_meta', [__CLASS__, 'profile_meta_changed'], 10, 4);
            add_action($action . '_user_meta', [__CLASS__, 'account_meta_changed'], 10, 4);
        }
    }

    public static function register_routes()
    {
        foreach (['identities', 'status', 'list', 'settings', 'action'] as $name) {
            $methods = ['settings' => 'GET, POST', 'action' => 'POST'][$name] ?? 'GET';
            $public = in_array($name, ['status', 'list'], true);
            register_rest_route('connect767/v1', '/network/' . $name, [
                'methods' => $methods,
                'callback' => [__CLASS__, 'rest_' . $name],
                'permission_callback' => $public ? '__return_true' : [__CLASS__, 'permission'],
            ]);
        }
    }

    public static function permission(WP_REST_Request $request)
    {
        $user_id = self::request_user($request);
        return is_wp_error($user_id) ? $user_id : ($user_id > 0 ? true : self::error('auth', 'Sign in to manage your network.', 401));
    }

    private static function request_user(WP_REST_Request $request)
    {
        if (!C767_JWT::bearer_token_from_request($request)) {
            return 0;
        }
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        return self::user_available($user) ? (int) $user->ID : self::error('suspended', 'Your network access is unavailable.', 403);
    }

    private static function error($code, $message, $status)
    {
        return new WP_Error('c767_network_' . $code, $message, ['status' => $status]);
    }

    private static function response($data)
    {
        $response = rest_ensure_response($data);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    private static function suspended($value)
    {
        return in_array((string) $value, ['1', 'yes', 'true'], true);
    }

    private static function user_available($user)
    {
        return $user instanceof WP_User && !(int) $user->user_status && empty($user->spam) && empty($user->deleted)
            && !self::suspended(get_user_meta($user->ID, C767_Network_Storage::SUSPENSION_META, true));
    }

    public static function public_clause($alias)
    {
        return C767_Network_Storage::public_clause($alias);
    }

    public static function public_profile($id)
    {
        if ((int) $id <= 0) {
            return null;
        }
        $post = get_post((int) $id);
        return $post instanceof WP_Post && $post->post_type === 'listing' && $post->post_status === 'publish'
            && $post->post_password === '' && $post->post_name !== ''
            && !self::suspended(get_post_meta($post->ID, C767_Network_Storage::SUSPENSION_META, true))
            && self::user_available(get_userdata((int) $post->post_author)) ? $post : null;
    }

    public static function validate_actor($user_id, $actor_id)
    {
        if (!$actor_id) {
            return null;
        }
        $actor = self::public_profile($actor_id);
        return $actor && (int) $actor->post_author === (int) $user_id && $user_id > 0
            ? $actor : self::error('identity', 'Choose one of your published profiles.', 403);
    }

    private static function request_identity(WP_REST_Request $request)
    {
        $user_id = self::request_user($request);
        if (is_wp_error($user_id)) {
            return $user_id;
        }
        $requested = $request->get_param('actorId');
        $actor_id = $requested === null ? 0 : filter_var($requested, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
        if ($actor_id === false) {
            return self::error('identity', 'The acting profile is invalid.', 400);
        }
        $actor = self::validate_actor($user_id, $actor_id);
        return is_wp_error($actor) ? $actor : [$user_id, (int) $actor_id, $actor];
    }

    public static function blocked_between($user_a, $user_b)
    {
        if (!$user_a || !$user_b || (int) $user_a === (int) $user_b) {
            return false;
        }
        $pair = C767_Network_Storage::pair((int) $user_a, (int) $user_b);
        return !empty($pair['low_blocked_profile']) || !empty($pair['high_blocked_profile']);
    }

    public static function blocked_user_ids($user_id)
    {
        if (!$user_id) {
            return [];
        }
        global $wpdb;
        $table = C767_Network_Storage::table('pairs');
        return array_map('intval', (array) $wpdb->get_col($wpdb->prepare("SELECT CASE WHEN user_low = %d THEN user_high ELSE user_low END
            FROM $table WHERE (user_low = %d OR user_high = %d) AND (low_blocked_profile > 0 OR high_blocked_profile > 0)", $user_id, $user_id, $user_id)));
    }

    public static function followed_profile_query($user_id, $actor_id)
    {
        global $wpdb;
        $table = C767_Network_Storage::table('follows');
        $public = self::public_clause('nft');
        $visible = C767_Network_Storage::visible_to_clause($user_id, 'nft.post_author');
        return $wpdb->prepare("SELECT nf.subject_id FROM $table nf INNER JOIN $wpdb->posts nft ON nft.ID = nf.subject_id AND nft.post_author = nf.subject_user_id
            WHERE nf.follower_user_id = %d AND nf.follower_listing_id = %d AND $public AND $visible", $user_id, $actor_id);
    }

    public static function followed_profile_ids($user_id, $actor_id)
    {
        global $wpdb;
        if (!$user_id || is_wp_error(self::validate_actor($user_id, $actor_id))) {
            return [];
        }
        return array_map('intval', (array) $wpdb->get_col(self::followed_profile_query($user_id, $actor_id)));
    }

    public static function is_following($user_id, $actor_id, $target_id)
    {
        if (!$user_id || !$target_id || is_wp_error(self::validate_actor($user_id, $actor_id))) {
            return false;
        }
        global $wpdb;
        $query = self::followed_profile_query($user_id, $actor_id);
        return (bool) $wpdb->get_var($wpdb->prepare("SELECT %d IN ($query)", $target_id));
    }

    public static function legacy_toggle_follow($user_id, $target_id)
    {
        $target = self::public_profile($target_id);
        if (!$target) {
            return self::error('profile', 'Profile not found.', 404);
        }
        return self::mutate((int) $user_id, 0, null, $target, 'toggle_follow');
    }

    private static function type($profile_id)
    {
        return $profile_id && get_post_meta($profile_id, self::PROFILE_TYPE, true) === 'personal' ? 'personal' : 'business';
    }

    private static function public_fields($profile)
    {
        $photo = (string) get_post_meta($profile->ID, 'logo', true);
        if ($photo === '') {
            $photo = (string) get_the_post_thumbnail_url($profile->ID, 'thumbnail');
        }
        return ['id' => (int) $profile->ID, 'title' => sanitize_text_field(get_the_title($profile)),
            'slug' => $profile->post_name, 'photo' => esc_url_raw($photo, ['http', 'https']), 'type' => self::type($profile->ID)];
    }

    public static function rest_identities(WP_REST_Request $request)
    {
        $user_id = self::request_user($request);
        if (is_wp_error($user_id)) {
            return $user_id;
        }
        $posts = get_posts(['post_type' => 'listing', 'post_status' => 'publish', 'author' => $user_id,
            'posts_per_page' => -1, 'orderby' => ['title' => 'ASC', 'ID' => 'ASC'], 'has_password' => false]);
        $profiles = array_filter($posts, static function ($post) { return (bool) self::public_profile($post->ID); });
        return self::response(['profiles' => array_values(array_map([__CLASS__, 'public_fields'], $profiles))]);
    }

    private static function settings($user_id, $profile_id)
    {
        $stored = $profile_id ? get_post_meta($profile_id, self::SETTINGS, true) : get_user_meta($user_id, self::SETTINGS, true);
        return array_merge(['requests' => 'everyone', 'lists' => 'public', 'notifyFollowers' => true,
            'notifyRequests' => true, 'notifyAccepted' => true], is_array($stored) ? $stored : []);
    }

    public static function rest_settings(WP_REST_Request $request)
    {
        $identity = self::request_identity($request);
        if (is_wp_error($identity)) {
            return $identity;
        }
        [$user_id, $actor_id] = $identity;
        $settings = self::settings($user_id, $actor_id);
        $current_type = self::type($actor_id);
        if ($request->get_method() === 'POST') {
            $choices = ['requests' => ['everyone', 'followers', 'nobody'], 'lists' => ['public', 'connections', 'only_me']];
            $update = [];
            foreach ($choices as $field => $options) {
                if ($request->has_param($field)) {
                    $value = $request->get_param($field);
                    if (!in_array($value, $options, true)) {
                        return self::error('settings', 'Choose a valid privacy option.', 400);
                    }
                    $update[$field] = $value;
                }
            }
            foreach (['notifyFollowers', 'notifyRequests', 'notifyAccepted'] as $field) {
                if ($request->has_param($field)) {
                    $value = $request->get_param($field);
                    if (!is_bool($value)) {
                        return self::error('settings', 'Choose a valid notification option.', 400);
                    }
                    $update[$field] = $value;
                }
            }
            $type = $request->get_param('type');
            if ($type !== null && $actor_id && !in_array($type, ['personal', 'business'], true)) {
                return self::error('settings', 'Choose a valid profile type.', 400);
            }
            $settings = array_merge($settings, $update);
            if ($actor_id) {
                update_post_meta($actor_id, self::SETTINGS, $settings);
                if ($type !== null && $type !== $current_type) {
                    update_post_meta($actor_id, self::PROFILE_TYPE, $type);
                    $current_type = $type;
                }
            } else {
                update_user_meta($user_id, self::SETTINGS, $settings);
            }
        }
        return self::response(array_merge($settings, ['type' => $actor_id ? $current_type : 'private', 'email' => false]));
    }

    private static function connection($actor_id, $profile_id)
    {
        if (!$actor_id || $actor_id === $profile_id) {
            return null;
        }
        global $wpdb;
        $table = C767_Network_Storage::table('connections');
        return $wpdb->get_row($wpdb->prepare("SELECT * FROM $table WHERE profile_low = %d AND profile_high = %d", min($actor_id, $profile_id), max($actor_id, $profile_id)), ARRAY_A);
    }

    private static function connection_state($row, $actor_id)
    {
        if (($row['state'] ?? '') === 'pending') {
            return (int) $row['requested_by'] === $actor_id ? 'pending' : 'incoming';
        }
        return ($row['state'] ?? '') === 'connected' ? 'connected' : 'none';
    }

    private static function list_visibility($user_id, $subject, $actor_id, $state = '')
    {
        if ((int) $subject->post_author === $user_id) {
            return true;
        }
        $visibility = self::settings((int) $subject->post_author, $subject->ID)['lists'];
        if ($visibility === 'public') {
            return true;
        }
        return $visibility === 'connections' && $actor_id > 0 && ($state === 'connected'
            || ($state === '' && self::type($actor_id) === 'personal' && self::type($subject->ID) === 'personal'
                && self::connection_state(self::connection($actor_id, $subject->ID), $actor_id) === 'connected'));
    }

    private static function ids_sql($ids)
    {
        return implode(',', array_map('intval', $ids ?: [0]));
    }

    private static function status($profiles, $user_id, $actor_id)
    {
        if (!$profiles) {
            return [];
        }
        global $wpdb;
        $ids = self::ids_sql(array_map(static function ($post) { return $post->ID; }, $profiles));
        $table = C767_Network_Storage::table('follows');
        $profile_visible = self::public_clause('np');
        $follower_active = C767_Network_Storage::active_user_clause('f.follower_user_id');
        $incoming = $wpdb->get_results("SELECT f.subject_id, COUNT(*) AS total FROM $table f
            WHERE f.subject_id IN ($ids) AND $follower_active AND (f.follower_listing_id = 0 OR EXISTS
                (SELECT 1 FROM $wpdb->posts np WHERE np.ID = f.follower_listing_id AND np.post_author = f.follower_user_id AND $profile_visible))
            GROUP BY f.subject_id", OBJECT_K);
        $outgoing = $wpdb->get_results("SELECT f.follower_listing_id, COUNT(*) AS total FROM $table f
            INNER JOIN $wpdb->posts np ON np.ID = f.subject_id AND np.post_author = f.subject_user_id
            WHERE f.follower_listing_id IN ($ids) AND $profile_visible GROUP BY f.follower_listing_id", OBJECT_K);

        $viewer_following = $connections = $pair_flags = $invited = [];
        if ($user_id) {
            $viewer_following = array_fill_keys((array) $wpdb->get_col($wpdb->prepare("SELECT subject_id FROM $table WHERE follower_user_id = %d AND follower_listing_id = %d AND subject_id IN ($ids)", $user_id, $actor_id)), true);
            $pairs = C767_Network_Storage::table('pairs');
            $authors = self::ids_sql(array_map(static function ($post) { return $post->post_author; }, $profiles));
            $pair_flags = $wpdb->get_results($wpdb->prepare("SELECT CASE WHEN user_low = %d THEN user_high ELSE user_low END AS other_id,
                low_blocked_profile, high_blocked_profile FROM $pairs WHERE (user_low = %d AND user_high IN ($authors))
                OR (user_high = %d AND user_low IN ($authors))", $user_id, $user_id, $user_id), OBJECT_K);
        }
        $personal_actor = $actor_id && self::type($actor_id) === 'personal';
        if ($personal_actor) {
            $connection_table = C767_Network_Storage::table('connections');
            $connections = $wpdb->get_results($wpdb->prepare("SELECT CASE WHEN profile_low = %d THEN profile_high ELSE profile_low END AS other_id, state, requested_by
                FROM $connection_table WHERE (profile_low = %d AND profile_high IN ($ids)) OR (profile_high = %d AND profile_low IN ($ids))", $actor_id, $actor_id, $actor_id), OBJECT_K);
            $invited = array_fill_keys((array) $wpdb->get_col($wpdb->prepare("SELECT follower_listing_id FROM $table WHERE follower_listing_id IN ($ids) AND subject_id = %d", $actor_id)), true);
        }

        $result = [];
        foreach ($profiles as $post) {
            $id = (int) $post->ID;
            $owner = (int) $post->post_author;
            $type = self::type($id);
            $pair = (array) ($pair_flags[$owner] ?? []);
            $blocked = !empty($pair['low_blocked_profile']) || !empty($pair['high_blocked_profile']);
            $my_block = !empty($pair[C767_Network_Storage::blocked_column($user_id, $owner)]);
            $self = $user_id === $owner;
            $personal_pair = $type === 'personal' && $personal_actor && !$self && !$blocked;
            $connection = $personal_pair ? self::connection_state((array) ($connections[$id] ?? []), $actor_id) : 'none';
            $policy = self::settings($owner, $id)['requests'];
            $result[$id] = ['id' => $id, 'type' => $type, 'followers' => (int) ($incoming[$id]->total ?? 0),
                'following' => (int) ($outgoing[$id]->total ?? 0), 'viewerFollowing' => !$blocked && isset($viewer_following[$id]),
                'connectionState' => $connection, 'owner' => $self, 'blocked' => $blocked, 'blockedByViewer' => $my_block,
                'canUnblock' => $my_block, 'canFollow' => !$self && !$blocked,
                'canConnect' => $personal_pair && ($policy === 'everyone' || ($policy === 'followers' && isset($invited[$id]))),
                'canViewLists' => !$blocked && self::list_visibility($user_id, $post, $actor_id, $connection)];
        }
        return $result;
    }

    public static function rest_status(WP_REST_Request $request)
    {
        $identity = self::request_identity($request);
        if (is_wp_error($identity)) {
            return $identity;
        }
        [$user_id, $actor_id] = $identity;
        $value = $request->get_param('ids');
        $ids = array_slice(array_unique(array_filter(array_map('absint', is_array($value) ? $value : explode(',', (string) $value)))), 0, 48);
        $profiles = $ids ? get_posts(['post_type' => 'listing', 'post_status' => 'publish', 'post__in' => $ids, 'posts_per_page' => 48, 'has_password' => false]) : [];
        $profiles = array_filter($profiles, static function ($post) { return (bool) self::public_profile($post->ID); });
        return self::response(['profiles' => (object) self::status($profiles, $user_id, $actor_id)]);
    }

    public static function rest_action(WP_REST_Request $request)
    {
        $identity = self::request_identity($request);
        if (is_wp_error($identity)) {
            return $identity;
        }
        [$user_id, $actor_id, $actor] = $identity;
        $id = filter_var($request->get_param('profileId'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        $action = $request->get_param('action');
        $allowed = ['follow', 'unfollow', 'connect', 'accept', 'decline', 'cancel', 'disconnect', 'block', 'unblock', 'report'];
        if (!$id || !in_array($action, $allowed, true)) {
            return self::error('action', 'Choose a valid profile and action.', 400);
        }

        $target = self::public_profile($id);
        if ($action === 'unblock') {
            $result = self::unblock($user_id, $id, $target);
        } elseif (!$target) {
            return self::error('profile', 'Profile not found.', 404);
        } else {
            $reason = $request->get_param('reason');
            if ($action === 'report' && !in_array($reason, ['spam', 'misleading', 'harassment', 'inappropriate', 'other'], true)) {
                return self::error('report', 'Choose a reason for the report.', 400);
            }
            $result = self::mutate($user_id, $actor_id, $actor, $target, $action, $reason);
        }
        if (is_wp_error($result)) {
            return $result;
        }
        $status = $target ? self::status([$target], $user_id, $actor_id)[$id] : ['id' => $id, 'canUnblock' => false];
        if ($action === 'report') {
            $status['reported'] = true;
        }
        return self::response($status);
    }

    private static function unblock($user_id, $id, $target)
    {
        global $wpdb;
        $table = C767_Network_Storage::table('pairs');
        $owner = (int) $wpdb->get_var($wpdb->prepare("SELECT CASE WHEN user_low = %d THEN user_high ELSE user_low END
            FROM $table WHERE (user_low = %d AND low_blocked_profile = %d) OR (user_high = %d AND high_blocked_profile = %d)", $user_id, $user_id, $id, $user_id, $id));
        if (!$owner && $target && (int) $target->post_author !== $user_id) {
            $candidate = (int) $target->post_author;
            $current = C767_Network_Storage::pair($user_id, $candidate);
            if (!empty($current[C767_Network_Storage::blocked_column($user_id, $candidate)])) {
                $owner = $candidate;
            }
        }
        if (!$owner) {
            return true;
        }
        return C767_Network_Storage::pair_transaction($user_id, $owner, static function () use ($user_id, $owner, $table, $wpdb) {
            $column = C767_Network_Storage::blocked_column($user_id, $owner);
            C767_Network_Storage::write($wpdb->prepare("UPDATE $table SET $column = 0 WHERE user_low = %d AND user_high = %d", min($user_id, $owner), max($user_id, $owner)));
            return true;
        });
    }

    private static function rate_limit($user_id, $kind, $seconds, $limit)
    {
        return C767_Network_Storage::increment_limit($user_id, $kind, $seconds) > $limit
            ? self::error('rate_limit', 'Too many network actions. Please try again later.', 429) : null;
    }

    private static function mutate($user_id, $actor_id, $actor, $target, $action, $reason = '')
    {
        $owner = (int) $target->post_author;
        if (!$user_id || $user_id === $owner || !self::user_available(get_userdata($user_id))) {
            return self::error('self', 'This action is unavailable for your own profiles.', 403);
        }
        return C767_Network_Storage::pair_transaction($user_id, $owner, static function ($pair) use ($user_id, $actor_id, $actor, $target, $action, $reason) {
            if (!self::current_identities($user_id, $actor_id, $target)) {
                return self::error('profile', 'The profile is no longer available.', 404);
            }
            if ($action === 'report') {
                return self::report($user_id, $target, $reason);
            }
            if ($action === 'block') {
                return self::block($user_id, $target, $pair);
            }
            if (!empty($pair['low_blocked_profile']) || !empty($pair['high_blocked_profile'])) {
                return self::error('blocked', 'This interaction is unavailable.', 403);
            }
            if (in_array($action, ['follow', 'unfollow', 'toggle_follow'], true)) {
                return self::follow($user_id, $actor_id, $actor, $target, $action);
            }
            return self::change_connection($user_id, $actor, $target, $action);
        });
    }

    private static function current_identities($user_id, $actor_id, $target)
    {
        global $wpdb;
        // Recheck inside the account-pair lock without reusing cached WP_Post data.
        $public = self::public_clause('p');
        $expected = $wpdb->prepare('(p.ID = %d AND p.post_author = %d)', $target->ID, $target->post_author);
        if ($actor_id) {
            $expected .= $wpdb->prepare(' OR (p.ID = %d AND p.post_author = %d)', $actor_id, $user_id);
        } else {
            $public .= ' AND ' . C767_Network_Storage::active_user_clause((string) (int) $user_id);
        }
        return (int) $wpdb->get_var("SELECT COUNT(*) FROM $wpdb->posts p WHERE ($expected) AND $public") === ($actor_id ? 2 : 1);
    }

    private static function block($user_id, $target, $pair)
    {
        global $wpdb;
        $table = C767_Network_Storage::table('pairs');
        $owner = (int) $target->post_author;
        $column = C767_Network_Storage::blocked_column($user_id, $owner);
        if (!empty($pair[$column])) {
            return true;
        }
        C767_Network_Storage::write($wpdb->prepare("UPDATE $table SET $column = %d WHERE user_low = %d AND user_high = %d", $target->ID, min($user_id, $owner), max($user_id, $owner)));
        C767_Network_Storage::remove_account_relationships($user_id, $owner);
        return true;
    }

    private static function follow($user_id, $actor_id, $actor, $target, $action)
    {
        global $wpdb;
        $table = C767_Network_Storage::table('follows');
        $where = $wpdb->prepare('follower_user_id = %d AND follower_listing_id = %d AND subject_id = %d', $user_id, $actor_id, $target->ID);
        $exists = (bool) $wpdb->get_var("SELECT id FROM $table WHERE $where");
        $desired = $action === 'toggle_follow' ? !$exists : $action === 'follow';
        if ($desired === $exists) {
            return $desired;
        }
        if (!$desired) {
            C767_Network_Storage::write("DELETE FROM $table WHERE $where");
            if (!$actor_id) {
                $legacy = C767_Social_Database::table('follows');
                C767_Network_Storage::write($wpdb->prepare("DELETE FROM $legacy WHERE follower_user_id = %d AND subject_type = 'listing' AND subject_id = %d", $user_id, $target->ID));
            }
            return false;
        }

        $limited = self::rate_limit($user_id, 'follow', 60, 40);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $created = C767_Network_Storage::write($wpdb->prepare("INSERT IGNORE INTO $table
            (follower_user_id, follower_listing_id, subject_id, subject_user_id, created_at) VALUES (%d, %d, %d, %d, %s)",
            $user_id, $actor_id, $target->ID, $target->post_author, current_time('mysql', true)));
        if ($created) {
            self::notify('network_follow', 'notifyFollowers', $user_id, $actor, $target);
        }
        return true;
    }

    private static function change_connection($user_id, $actor, $target, $action)
    {
        if (!$actor || self::type($actor->ID) !== 'personal' || self::type($target->ID) !== 'personal') {
            return self::error('personal', 'Connections are available between personal profiles.', 403);
        }
        $actor_id = (int) $actor->ID;
        $target_id = (int) $target->ID;
        $owner = (int) $target->post_author;
        $row = self::connection($actor_id, $target_id);
        $state = $row['state'] ?? '';
        $sent = (int) ($row['requested_by'] ?? 0) === $actor_id;

        if ($action === 'connect') {
            if (in_array($state, ['pending', 'connected'], true)) {
                return true;
            }
            $policy = self::settings($owner, $target_id)['requests'];
            if ($policy !== 'everyone' && ($policy !== 'followers' || !self::is_following($owner, $target_id, $actor_id))) {
                return self::error('requests_closed', 'This profile is not accepting requests from your identity.', 403);
            }
            $limited = self::rate_limit($user_id, 'connect', 900, 15);
            if (is_wp_error($limited)) {
                return $limited;
            }
            self::write_connection($actor, $target, 'pending', $actor_id);
            self::notify('network_request', 'notifyRequests', $user_id, $actor, $target);
            return true;
        }

        $next = ['accept' => 'connected', 'decline' => 'declined', 'cancel' => 'canceled', 'disconnect' => 'disconnected'][$action];
        $allowed_sender = $action === 'disconnect' || ($action === 'cancel' ? $sent : !$sent);
        if ($allowed_sender && $state === $next) {
            return true;
        }
        if (!$allowed_sender || $state !== ($action === 'disconnect' ? 'connected' : 'pending')) {
            return self::error('transition', 'This connection request has changed. Refresh your network and try again.', 409);
        }
        self::write_connection($actor, $target, $next, (int) $row['requested_by']);
        if ($action === 'accept') {
            self::notify('network_accepted', 'notifyAccepted', $user_id, $actor, $target);
        }
        return true;
    }

    private static function write_connection($actor, $target, $state, $requester)
    {
        global $wpdb;
        $table = C767_Network_Storage::table('connections');
        [$low, $high] = $actor->ID < $target->ID ? [$actor, $target] : [$target, $actor];
        C767_Network_Storage::write($wpdb->prepare("INSERT INTO $table
            (profile_low, profile_high, user_low, user_high, requested_by, state, updated_at) VALUES (%d, %d, %d, %d, %d, %s, %s)
            ON DUPLICATE KEY UPDATE requested_by = VALUES(requested_by), state = VALUES(state), updated_at = VALUES(updated_at)",
            $low->ID, $high->ID, $low->post_author, $high->post_author, $requester, $state, current_time('mysql', true)));
    }

    private static function notify($type, $preference, $user_id, $actor, $target)
    {
        global $wpdb;
        if (!self::settings((int) $target->post_author, $target->ID)[$preference]) {
            return;
        }
        $table = C767_Social_Database::table('notifications');
        $actor_id = $actor ? (int) $actor->ID : 0;
        $payload = ['actorId' => $actor_id, 'actorName' => $actor ? sanitize_text_field(get_the_title($actor)) : 'Connect767 member',
            'actorSlug' => $actor ? $actor->post_name : '', 'targetId' => (int) $target->ID, 'targetSlug' => $target->post_name,
            'targetTitle' => sanitize_text_field(get_the_title($target))];
        $key = hash('sha256', implode(':', [$type, $user_id, $actor_id, $target->ID]));
        C767_Network_Storage::write($wpdb->prepare("INSERT INTO $table
            (user_id, actor_user_id, notification_type, object_type, object_id, payload, dedupe_key, created_at)
                VALUES (%d, %d, %s, 'network_profile', %d, %s, %s, %s)
                ON DUPLICATE KEY UPDATE payload = VALUES(payload), created_at = VALUES(created_at), read_at = NULL",
            $target->post_author, $user_id, $type, $target->ID, wp_json_encode($payload), $key, current_time('mysql', true)));
    }

    private static function report($user_id, $target, $reason)
    {
        global $wpdb;
        $table = C767_Social_Database::table('reports');
        $exists = $wpdb->get_var($wpdb->prepare("SELECT id FROM $table WHERE object_type = 'listing' AND object_id = %d AND reporter_user_id = %d", $target->ID, $user_id));
        if ($exists) {
            return true;
        }
        $limited = self::rate_limit($user_id, 'report', 900, 12);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $now = current_time('mysql', true);
        C767_Network_Storage::write($wpdb->prepare("INSERT IGNORE INTO $table
            (object_type, object_id, reporter_user_id, reason, details, status, created_at, updated_at) VALUES ('listing', %d, %d, %s, '', 'open', %s, %s)",
            $target->ID, $user_id, $reason, $now, $now));
        return true;
    }

    public static function rest_list(WP_REST_Request $request)
    {
        $identity = self::request_identity($request);
        if (is_wp_error($identity)) {
            return $identity;
        }
        [$user_id, $actor_id, $actor] = $identity;
        $kind = $request->get_param('kind');
        if (!in_array($kind, ['followers', 'following', 'connections', 'incoming', 'sent', 'blocked'], true)) {
            return self::error('list', 'Choose a network list.', 400);
        }
        $page = min(5000, max(1, (int) $request->get_param('page')));
        $search_raw = $request->get_param('search');
        $search = is_string($search_raw) ? wp_html_excerpt(sanitize_text_field($search_raw), 120, '') : '';
        $has_public_subject = $request->has_param('profileId');
        $subject_id = $has_public_subject ? filter_var($request->get_param('profileId'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) : $actor_id;
        $subject = $has_public_subject ? self::public_profile($subject_id) : $actor;
        $private_kind = in_array($kind, ['incoming', 'sent', 'blocked'], true);
        if ($has_public_subject && !$subject) {
            return self::error('profile', 'Profile not found.', 404);
        }
        if (($private_kind || !$has_public_subject) && !$user_id) {
            return self::error('auth', 'Sign in to view your network.', 401);
        }
        if ($subject) {
            $owner = (int) $subject->post_author;
            if (($private_kind && ($owner !== $user_id || $subject_id !== $actor_id)) || self::blocked_between($user_id, $owner)
                || !self::list_visibility($user_id, $subject, $actor_id)) {
                return self::error('private', 'This network list is private.', 403);
            }
        }

        if ($kind === 'blocked') {
            $items = self::blocked_rows($user_id, $search, $page);
        } else {
            $items = self::relationship_rows($kind, (int) $subject_id, $subject ? (int) $subject->post_author : $user_id, $user_id, $search, $page);
        }
        return self::response(['items' => array_slice($items, 0, self::PAGE_SIZE), 'page' => $page, 'hasMore' => count($items) > self::PAGE_SIZE]);
    }

    private static function relationship_rows($kind, $profile_id, $owner, $viewer, $search, $page)
    {
        global $wpdb;
        $follows = C767_Network_Storage::table('follows');
        $connections = C767_Network_Storage::table('connections');
        $public = self::public_clause('p');
        $visible = C767_Network_Storage::visible_to_clause($viewer, 'p.post_author');
        $filters = [$public, $visible];
        $limit = self::PAGE_SIZE + 1;
        $offset = ($page - 1) * self::PAGE_SIZE;
        if ($kind === 'following') {
            $join = "INNER JOIN $follows r ON r.subject_id = p.ID AND r.subject_user_id = p.post_author";
            $filters[] = $wpdb->prepare('r.follower_user_id = %d AND r.follower_listing_id = %d', $owner, $profile_id);
        } elseif ($kind === 'followers' && $profile_id) {
            $join = "INNER JOIN $follows r ON r.follower_listing_id = p.ID AND r.follower_user_id = p.post_author";
            $filters[] = $wpdb->prepare('r.subject_id = %d AND r.subject_user_id = %d', $profile_id, $owner);
        } elseif ($profile_id && self::type($profile_id) === 'personal' && $kind !== 'followers') {
            $join = $wpdb->prepare("INNER JOIN $connections r ON ((r.profile_low = %d AND r.profile_high = p.ID AND r.user_high = p.post_author)
                OR (r.profile_high = %d AND r.profile_low = p.ID AND r.user_low = p.post_author))", $profile_id, $profile_id);
            $type_key = self::PROFILE_TYPE;
            $filters[] = "EXISTS (SELECT 1 FROM $wpdb->postmeta nt WHERE nt.post_id = p.ID AND nt.meta_key = '$type_key' AND nt.meta_value = 'personal')";
            if ($kind === 'connections') {
                $filters[] = "r.state = 'connected'";
            } else {
                $filters[] = "r.state = 'pending'";
                $filters[] = $kind === 'sent' ? $wpdb->prepare('r.requested_by = %d', $profile_id) : $wpdb->prepare('r.requested_by <> %d', $profile_id);
            }
        } else {
            return [];
        }

        if ($search !== '') {
            $filters[] = $wpdb->prepare('p.post_title LIKE %s', '%' . $wpdb->esc_like($search) . '%');
        }
        // Conditions are prepared before composition so a search wildcard is never reinterpreted as a placeholder.
        $where = implode(' AND ', $filters);
        $ids = (array) $wpdb->get_col("SELECT p.ID FROM $wpdb->posts p $join WHERE $where ORDER BY p.post_title ASC, p.ID ASC LIMIT $limit OFFSET $offset");
        _prime_post_caches(array_map('intval', $ids), false, true);
        $items = [];
        foreach ($ids as $id) {
            $profile = self::public_profile($id);
            if ($profile) {
                $items[] = self::public_fields($profile);
            }
        }
        return $items;
    }

    private static function blocked_rows($user_id, $search, $page)
    {
        global $wpdb;
        $table = C767_Network_Storage::table('pairs');
        $user_id = (int) $user_id;
        $subject = "CASE WHEN b.user_low = $user_id THEN b.low_blocked_profile ELSE b.high_blocked_profile END";
        $owner = "CASE WHEN b.user_low = $user_id THEN b.user_high ELSE b.user_low END";
        $public = self::public_clause('p');
        $filter = $search !== '' ? $wpdb->prepare(' AND p.post_title LIKE %s', '%' . $wpdb->esc_like($search) . '%') : '';
        $limit = self::PAGE_SIZE + 1;
        $offset = ($page - 1) * self::PAGE_SIZE;
        $rows = $wpdb->get_results("SELECT $subject AS subject_id, p.ID AS profile_id FROM $table b LEFT JOIN $wpdb->posts p
            ON p.ID = ($subject) AND p.post_author = ($owner) AND $public WHERE
            ((b.user_low = $user_id AND b.low_blocked_profile > 0) OR (b.user_high = $user_id AND b.high_blocked_profile > 0))$filter
            ORDER BY p.post_title ASC, subject_id ASC LIMIT $limit OFFSET $offset", ARRAY_A);
        $items = [];
        foreach ((array) $rows as $row) {
            $profile = self::public_profile($row['profile_id']);
            $items[] = $profile ? self::public_fields($profile)
                : ['id' => (int) $row['subject_id'], 'title' => 'Unavailable profile', 'slug' => '', 'photo' => '', 'type' => 'business'];
        }
        return $items;
    }

    public static function profile_transition($new, $old, $post)
    {
        if ($old === 'publish' && $new !== 'publish' && $post->post_type === 'listing') {
            C767_Network_Storage::remove_profile((int) $post->ID);
        }
    }

    public static function profile_updated($post_id, $after, $before)
    {
        if ($after->post_type === 'listing' && ($after->post_author !== $before->post_author
            || ($after->post_password !== '' && $before->post_password === ''))) {
            C767_Network_Storage::remove_profile((int) $post_id);
        }
    }

    public static function profile_deleted($post_id, $post)
    {
        if ($post->post_type === 'listing') {
            C767_Network_Storage::remove_profile((int) $post_id);
        }
    }

    public static function account_deleted($user_id)
    {
        C767_Network_Storage::remove_account((int) $user_id, true);
    }

    public static function profile_meta_changed($meta_id, $post_id, $key, $value)
    {
        if ($key === C767_Network_Storage::SUSPENSION_META && self::suspended($value) && get_post_type($post_id) === 'listing') {
            C767_Network_Storage::remove_profile((int) $post_id);
        } elseif ($key === self::PROFILE_TYPE && $value !== 'personal' && get_post_type($post_id) === 'listing') {
            C767_Network_Storage::remove_profile((int) $post_id, true);
        }
    }

    public static function account_meta_changed($meta_id, $user_id, $key, $value)
    {
        if ($key === C767_Network_Storage::SUSPENSION_META && self::suspended($value)) {
            C767_Network_Storage::remove_account((int) $user_id);
        }
    }
}
