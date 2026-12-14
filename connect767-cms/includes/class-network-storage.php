<?php

if (!defined('ABSPATH')) {
    exit;
}

/** Persist network relationships independently of checkout, listing plans and community reactions. */
class C767_Network_Storage
{
    const VERSION = '1.0.0';
    const OPTION = 'c767_network_database_version';
    const SUSPENSION_META = '_c767_network_suspended';

    public static function table($name)
    {
        return C767_Social_Database::table('network_' . $name);
    }

    public static function install()
    {
        if (get_option(self::OPTION) === self::VERSION) {
            return;
        }

        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $charset = $wpdb->get_charset_collate();
        $follows = self::table('follows');
        $connections = self::table('connections');
        $pairs = self::table('pairs');
        $limits = self::table('limits');

        dbDelta("CREATE TABLE $follows (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            follower_user_id BIGINT UNSIGNED NOT NULL,
            follower_listing_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
            subject_id BIGINT UNSIGNED NOT NULL,
            subject_user_id BIGINT UNSIGNED NOT NULL,
            created_at DATETIME NOT NULL,
            PRIMARY KEY  (id),
            UNIQUE KEY actor_subject (follower_user_id, follower_listing_id, subject_id),
            KEY follower_listing (follower_listing_id, subject_id),
            KEY subject_actor (subject_id, follower_listing_id),
            KEY subject_user (subject_user_id, follower_user_id)
        ) ENGINE=InnoDB $charset;");

        dbDelta("CREATE TABLE $connections (
            profile_low BIGINT UNSIGNED NOT NULL,
            profile_high BIGINT UNSIGNED NOT NULL,
            user_low BIGINT UNSIGNED NOT NULL,
            user_high BIGINT UNSIGNED NOT NULL,
            requested_by BIGINT UNSIGNED NOT NULL,
            state VARCHAR(16) NOT NULL,
            updated_at DATETIME NOT NULL,
            PRIMARY KEY  (profile_low, profile_high),
            KEY high_state (profile_high, state),
            KEY low_state (profile_low, state),
            KEY user_low (user_low, user_high),
            KEY user_high (user_high, user_low)
        ) ENGINE=InnoDB $charset;");

        // The canonical account pair also serializes writes that can race with blocking.
        dbDelta("CREATE TABLE $pairs (
            user_low BIGINT UNSIGNED NOT NULL,
            user_high BIGINT UNSIGNED NOT NULL,
            low_blocked_profile BIGINT UNSIGNED NOT NULL DEFAULT 0,
            high_blocked_profile BIGINT UNSIGNED NOT NULL DEFAULT 0,
            PRIMARY KEY  (user_low, user_high),
            KEY user_high (user_high, user_low)
        ) ENGINE=InnoDB $charset;");

        dbDelta("CREATE TABLE $limits (
            user_id BIGINT UNSIGNED NOT NULL,
            action_kind VARCHAR(16) NOT NULL,
            window_started BIGINT UNSIGNED NOT NULL,
            attempts INT UNSIGNED NOT NULL,
            PRIMARY KEY  (user_id, action_kind)
        ) ENGINE=InnoDB $charset;");

        $legacy = C767_Social_Database::table('follows');
        $public = self::public_clause('p');
        $active_follower = self::active_user_clause('f.follower_user_id');
        // Preserve existing account follows without attributing them to a public profile.
        $migrated = $wpdb->query("INSERT IGNORE INTO $follows (follower_user_id, follower_listing_id, subject_id, subject_user_id, created_at)
            SELECT f.follower_user_id, 0, p.ID, p.post_author, f.created_at
            FROM $legacy f INNER JOIN $wpdb->posts p ON p.ID = f.subject_id
            WHERE f.subject_type = 'listing' AND f.follower_user_id <> p.post_author AND $public AND $active_follower");
        if ($migrated !== false) {
            update_option(self::OPTION, self::VERSION, false);
        }
    }

    public static function active_user_clause($expression)
    {
        global $wpdb;
        $meta = self::SUSPENSION_META;
        $multisite = is_multisite() ? ' AND nu.spam = 0 AND nu.deleted = 0' : '';
        return "EXISTS (SELECT 1 FROM $wpdb->users nu WHERE nu.ID = $expression AND nu.user_status = 0$multisite)
            AND NOT EXISTS (SELECT 1 FROM $wpdb->usermeta nsu WHERE nsu.user_id = $expression
                AND nsu.meta_key = '$meta' AND nsu.meta_value IN ('1', 'yes', 'true'))";
    }

    public static function public_clause($alias)
    {
        global $wpdb;
        $meta = self::SUSPENSION_META;
        return "$alias.post_type = 'listing' AND $alias.post_status = 'publish' AND $alias.post_password = ''
            AND $alias.post_name <> '' AND " . self::active_user_clause("$alias.post_author") . "
            AND NOT EXISTS (SELECT 1 FROM $wpdb->postmeta nsp WHERE nsp.post_id = $alias.ID
                AND nsp.meta_key = '$meta' AND nsp.meta_value IN ('1', 'yes', 'true'))";
    }

    public static function visible_to_clause($viewer_id, $owner_expression)
    {
        $viewer_id = (int) $viewer_id;
        if (!$viewer_id) {
            return '1 = 1';
        }
        $table = self::table('pairs');
        return "NOT EXISTS (SELECT 1 FROM $table nb WHERE
            ((nb.user_low = $viewer_id AND nb.user_high = $owner_expression) OR
             (nb.user_high = $viewer_id AND nb.user_low = $owner_expression))
            AND (nb.low_blocked_profile > 0 OR nb.high_blocked_profile > 0))";
    }

    public static function pair($user_id, $other_id)
    {
        global $wpdb;
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::table('pairs') . ' WHERE user_low = %d AND user_high = %d', min($user_id, $other_id), max($user_id, $other_id)), ARRAY_A);
    }

    public static function blocked_column($user_id, $other_id)
    {
        return $user_id < $other_id ? 'low_blocked_profile' : 'high_blocked_profile';
    }

    public static function pair_transaction($user_id, $other_id, $callback)
    {
        global $wpdb;
        $table = self::table('pairs');
        try {
            self::write('START TRANSACTION');
            // The duplicate-key update locks the existing InnoDB row until COMMIT.
            self::write($wpdb->prepare("INSERT INTO $table (user_low, user_high) VALUES (%d, %d)
                ON DUPLICATE KEY UPDATE user_low = VALUES(user_low)", min($user_id, $other_id), max($user_id, $other_id)));
            $result = $callback(self::pair($user_id, $other_id));
            self::write(is_wp_error($result) ? 'ROLLBACK' : 'COMMIT');
            return $result;
        } catch (RuntimeException $error) {
            $wpdb->query('ROLLBACK');
            return new WP_Error('c767_network_write_failed', 'The relationship could not be updated. Please try again.', ['status' => 503]);
        }
    }

    public static function write($query)
    {
        global $wpdb;
        $result = $wpdb->query($query);
        if ($result === false) {
            throw new RuntimeException('Network database write failed.');
        }
        return $result;
    }

    public static function increment_limit($user_id, $kind, $seconds)
    {
        global $wpdb;
        $table = self::table('limits');
        $window = intdiv(time(), $seconds) * $seconds;
        self::write($wpdb->prepare("INSERT INTO $table (user_id, action_kind, window_started, attempts) VALUES (%d, %s, %d, 1)
            ON DUPLICATE KEY UPDATE attempts = CASE WHEN window_started = VALUES(window_started) THEN attempts + 1 ELSE 1 END,
            window_started = VALUES(window_started)", $user_id, $kind, $window));
        return (int) $wpdb->get_var($wpdb->prepare("SELECT attempts FROM $table WHERE user_id = %d AND action_kind = %s", $user_id, $kind));
    }

    public static function remove_account_relationships($user_id, $other_id)
    {
        global $wpdb;
        $follows = self::table('follows');
        $connections = self::table('connections');
        $notifications = C767_Social_Database::table('notifications');
        $legacy = C767_Social_Database::table('follows');
        self::write($wpdb->prepare("DELETE FROM $follows WHERE (follower_user_id = %d AND subject_user_id = %d) OR (follower_user_id = %d AND subject_user_id = %d)", $user_id, $other_id, $other_id, $user_id));
        self::write($wpdb->prepare("DELETE FROM $connections WHERE (user_low = %d AND user_high = %d) OR (user_low = %d AND user_high = %d)", $user_id, $other_id, $other_id, $user_id));
        self::write($wpdb->prepare("DELETE FROM $notifications WHERE notification_type IN ('network_follow', 'network_request', 'network_accepted', 'follow')
            AND ((user_id = %d AND actor_user_id = %d) OR (user_id = %d AND actor_user_id = %d))", $user_id, $other_id, $other_id, $user_id));
        self::write($wpdb->prepare("DELETE FROM $legacy WHERE subject_type = 'listing' AND
            ((follower_user_id = %d AND subject_id IN (SELECT ID FROM $wpdb->posts WHERE post_author = %d AND post_type = 'listing')) OR
             (follower_user_id = %d AND subject_id IN (SELECT ID FROM $wpdb->posts WHERE post_author = %d AND post_type = 'listing')))", $user_id, $other_id, $other_id, $user_id));
    }

    public static function remove_profile($profile_id, $connections_only = false)
    {
        global $wpdb;
        $connections = self::table('connections');
        $wpdb->query($wpdb->prepare("DELETE FROM $connections WHERE profile_low = %d OR profile_high = %d", $profile_id, $profile_id));
        if (!$connections_only) {
            $follows = self::table('follows');
            $legacy = C767_Social_Database::table('follows');
            $notifications = C767_Social_Database::table('notifications');
            $wpdb->query($wpdb->prepare("DELETE FROM $follows WHERE follower_listing_id = %d OR subject_id = %d", $profile_id, $profile_id));
            $wpdb->delete($legacy, ['subject_type' => 'listing', 'subject_id' => $profile_id], ['%s', '%d']);
            $wpdb->delete($notifications, ['object_type' => 'network_profile', 'object_id' => $profile_id], ['%s', '%d']);
        }
    }

    public static function remove_account($user_id, $deleted = false)
    {
        global $wpdb;
        $follows = self::table('follows');
        $connections = self::table('connections');
        $notifications = C767_Social_Database::table('notifications');
        $wpdb->query($wpdb->prepare("DELETE FROM $follows WHERE follower_user_id = %d OR subject_user_id = %d", $user_id, $user_id));
        $wpdb->query($wpdb->prepare("DELETE FROM $connections WHERE user_low = %d OR user_high = %d", $user_id, $user_id));
        $wpdb->query($wpdb->prepare("DELETE FROM $notifications WHERE object_type = 'network_profile' AND (user_id = %d OR actor_user_id = %d)", $user_id, $user_id));
        $wpdb->delete(C767_Social_Database::table('follows'), ['follower_user_id' => $user_id], ['%d']);
        if ($deleted) {
            $pairs = self::table('pairs');
            $wpdb->query($wpdb->prepare("DELETE FROM $pairs WHERE user_low = %d OR user_high = %d", $user_id, $user_id));
            $wpdb->delete(self::table('limits'), ['user_id' => $user_id], ['%d']);
        }
    }
}
