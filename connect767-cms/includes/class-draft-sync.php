<?php
/** One durable idempotency key per account draft. No form contents in this table. */
defined('ABSPATH') || exit;

final class C767_Draft_Sync
{
    private static $ready = false;
    private static $invalidate = [];
    private static $writing = false;

    private static function table()
    {
        global $wpdb;
        return $wpdb->prefix . 'c767_draft_sync';
    }

    private static function sqlite()
    {
        return defined('DB_ENGINE') && DB_ENGINE === 'sqlite';
    }

    // Never run DDL inside a save: it implicitly commits an InnoDB transaction.
    public static function install()
    {
        global $wpdb;
        $table = self::table();
        if (self::$ready === $table) {
            return true;
        }
        if (get_option('c767_draft_schema') !== '1') {
            $ok = $wpdb->query("CREATE TABLE IF NOT EXISTS $table (
                owner_id bigint unsigned NOT NULL,
                client_id varchar(36) NOT NULL,
                listing_id bigint unsigned DEFAULT NULL,
                revision bigint unsigned NOT NULL DEFAULT 0,
                state varchar(16) NOT NULL DEFAULT 'open',
                operation_id varchar(36) NOT NULL DEFAULT '',
                digest char(64) NOT NULL DEFAULT '',
                PRIMARY KEY (owner_id, client_id),
                UNIQUE KEY listing_identity (listing_id)
            ) ENGINE=InnoDB " . $wpdb->get_charset_collate());
            if ($ok === false) {
                return false;
            }
            update_option('c767_draft_schema', '1', false);
        }
        if (!self::sqlite()) {
            $tables = [$table, $wpdb->posts, $wpdb->postmeta, $wpdb->terms,
                $wpdb->term_taxonomy, $wpdb->term_relationships, $wpdb->usermeta, $wpdb->users, $wpdb->options];
            $placeholders = implode(',', array_fill(0, count($tables), '%s'));
            $count = $wpdb->get_var($wpdb->prepare(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()
                 AND engine='InnoDB' AND table_name IN ($placeholders)", $tables
            ));
            if ((int) $count !== count($tables)) {
                return false;
            }
        }
        self::$ready = $table;
        return true;
    }

    public static function failure()
    {
        return new WP_Error('c767_draft_storage', 'Your changes could not be confirmed. Please try again.', ['status' => 503]);
    }

    public static function unavailable()
    {
        return new WP_Error('c767_listing_not_draft', 'This draft is no longer editable. Check your dashboard.', ['status' => 409]);
    }

    public static function forget_cache($id)
    {
        self::$invalidate[(int) $id] = true;
        wp_cache_delete($id, 'posts');
        wp_cache_delete($id, 'post_meta');
        wp_cache_delete($id, 'listing_category_relationships');
    }

    public static function transaction(callable $work)
    {
        global $wpdb;
        // Read committed avoids stale snapshots after waiting for a different
        // registration route's email lease. All draft writes take explicit locks.
        if (self::$writing || !self::install()
            || (!self::sqlite() && false === $wpdb->query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'))
            || false === $wpdb->query('START TRANSACTION')) {
            return self::failure();
        }
        self::$writing = true;
        $committed = false;
        try {
            $result = $work();
            if (is_wp_error($result)) {
                return $result;
            }
            if ($wpdb->last_error || false === $wpdb->query('COMMIT')) {
                return self::failure();
            }
            $committed = true;
            return $result;
        } catch (Throwable $error) {
            // Exceptions can contain form data, filenames and SQL. Never log them.
            return self::failure();
        } finally {
            if (!$committed) {
                $wpdb->query('ROLLBACK');
            }
            self::$writing = false;
            C767_Listing_Draft_Media::finish($committed);
            foreach (array_keys(self::$invalidate) as $id) {
                self::forget_cache($id);
            }
            self::$invalidate = [];
        }
    }

    /** Must run inside transaction(). The unique insert locks even a previously absent key. */
    public static function lock($owner, $client)
    {
        global $wpdb;
        $table = self::table();
        // An InnoDB duplicate-key update takes an exclusive lock, avoiding the
        // shared-to-exclusive upgrade deadlock of INSERT IGNORE + FOR UPDATE.
        $insert = self::sqlite()
            ? "INSERT IGNORE INTO $table (owner_id,client_id) VALUES (%d,%s)"
            : "INSERT INTO $table (owner_id,client_id) VALUES (%d,%s) ON DUPLICATE KEY UPDATE owner_id=owner_id";
        if (false === $wpdb->query($wpdb->prepare($insert, $owner, $client))) {
            return self::failure();
        }
        $row = $wpdb->get_row($wpdb->prepare(
            "SELECT * FROM $table WHERE owner_id=%d AND client_id=%s" . self::lock_suffix(), $owner, $client
        ));
        if (!$row) {
            return self::failure();
        }
        // Search *all* stages, including trash. Old duplicates must never be silently picked or deleted.
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT DISTINCT p.ID FROM {$wpdb->posts} p JOIN {$wpdb->postmeta} m ON p.ID=m.post_id
             WHERE p.post_type='listing' AND p.post_author=%d AND m.meta_key='_c767_listing_client_draft_id'
             AND m.meta_value=%s LIMIT 2", $owner, $client
        ));
        if ($wpdb->last_error) {
            return self::failure();
        }
        if (count($ids) > 1 || ($ids && $row->listing_id && (int) $row->listing_id !== (int) $ids[0])) {
            return new WP_Error('c767_duplicate_draft', 'More than one listing uses this draft ID. Contact support for review.', ['status' => 409]);
        }
        if (!$row->listing_id && $ids) {
            $row->listing_id = (int) $ids[0];
        }
        return $row;
    }

    private static function lock_suffix()
    {
        return self::sqlite() ? '' : ' FOR UPDATE';
    }

    public static function owned_post($owner, $id)
    {
        global $wpdb;
        $post = $wpdb->get_row($wpdb->prepare(
            "SELECT * FROM {$wpdb->posts} WHERE ID=%d AND post_type='listing'" . self::lock_suffix(), $id
        ));
        if (!$post || !$id) {
            return new WP_Error('c767_listing_not_found', 'Listing not found.', ['status' => 404]);
        }
        if ((int) $post->post_author !== (int) $owner) {
            return new WP_Error('c767_not_owner', 'This listing does not belong to you.', ['status' => 403]);
        }
        self::forget_cache($id);
        return new WP_Post($post);
    }

    /** A second CAS at commit protects against a detached or stale writer. */
    public static function advance($row, $id, $state, $operation = '', $digest = '')
    {
        global $wpdb;
        $next = (int) $row->revision + 1;
        $saved = $wpdb->update(self::table(), [
            'listing_id' => $id, 'revision' => $next, 'state' => $state,
            'operation_id' => $operation, 'digest' => $digest,
        ], ['owner_id' => $row->owner_id, 'client_id' => $row->client_id, 'revision' => $row->revision, 'state' => $row->state]);
        if ($saved !== 1) {
            return self::failure();
        }
        $row->listing_id = $id;
        $row->revision = $next;
        $row->state = $state;
        $row->operation_id = $operation;
        $row->digest = $digest;
        return true;
    }

    public static function write_meta($id, $key, $value)
    {
        if (self::$writing) {
            self::put_meta($id, $key, $value);
        } else {
            update_post_meta($id, $key, wp_slash($value));
        }
    }

    public static function put_meta($id, $key, $value)
    {
        if (!update_post_meta($id, $key, wp_slash($value)) && (string) get_post_meta($id, $key, true) !== (string) $value) {
            throw new RuntimeException('Draft metadata could not be saved.');
        }
    }
}
