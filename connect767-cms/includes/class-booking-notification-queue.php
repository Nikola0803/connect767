<?php

if (!defined('ABSPATH')) {
    exit;
}

/** Owns the durable job ledger and the single-writer dispatch claim. */
final class C767_Booking_Notification_Queue
{
    const HOOK = 'c767_booking_notification_tick';
    const GROUP = 'connect767-booking-notifications';
    private const SCHEMA = '1';
    private const MAX_ATTEMPTS = 4;

    public static function table()
    {
        global $wpdb;
        return $wpdb->prefix . 'c767_booking_notification_jobs';
    }

    public static function init()
    {
        add_action('init', [__CLASS__, 'install'], 4);
        add_action('action_scheduler_init', [__CLASS__, 'ensure_scheduler']);
        add_action('action_scheduler_ensure_recurring_actions', [__CLASS__, 'ensure_scheduler']);
        add_action('init', [__CLASS__, 'ensure_scheduler'], 50);
        add_filter('cron_schedules', [__CLASS__, 'cron_intervals']);
        add_action(self::HOOK, [__CLASS__, 'run']);
        if (defined('WP_CLI') && WP_CLI) {
            WP_CLI::add_command('connect767 booking-notifications run', static function () {
                self::run();
                WP_CLI::success('Processed the next batch of due booking notifications.');
            });
        }
    }

    public static function install()
    {
        if (get_option('c767_booking_notification_schema') === self::SCHEMA) {
            return;
        }
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $table = self::table();
        $collation = $wpdb->get_charset_collate();
        dbDelta("CREATE TABLE $table (
            id bigint unsigned NOT NULL AUTO_INCREMENT,
            dedupe char(64) NOT NULL,
            booking_id bigint unsigned NOT NULL,
            listing_id bigint unsigned NOT NULL,
            audience varchar(10) NOT NULL,
            event varchar(24) NOT NULL,
            channel varchar(20) NOT NULL,
            recipient_hash char(64) NOT NULL,
            revision char(64) NOT NULL,
            interval_minutes int unsigned NOT NULL DEFAULT 0,
            due_at bigint unsigned NOT NULL,
            ready_at bigint unsigned NOT NULL,
            status varchar(12) NOT NULL DEFAULT 'scheduled',
            attempts smallint unsigned NOT NULL DEFAULT 0,
            updated_at bigint unsigned NOT NULL,
            reason varchar(64) NOT NULL DEFAULT '',
            PRIMARY KEY  (id),
            UNIQUE KEY dedupe (dedupe),
            KEY ready (status,ready_at),
            KEY booking (booking_id,audience,id),
            KEY listing (listing_id,status,updated_at),
            KEY recipient (recipient_hash,status,updated_at)
        ) $collation;");
        if ($wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($table))) === $table) {
            update_option('c767_booking_notification_schema', self::SCHEMA, false);
        }
    }

    public static function cron_intervals($schedules)
    {
        $schedules['c767_booking_minute'] = ['interval' => MINUTE_IN_SECONDS, 'display' => 'Connect767 booking notifications'];
        return $schedules;
    }

    public static function ensure_scheduler()
    {
        if (function_exists('as_next_scheduled_action') && did_action('action_scheduler_init')) {
            if (!as_next_scheduled_action(self::HOOK, [], self::GROUP)) {
                as_schedule_recurring_action(time() + 30, MINUTE_IN_SECONDS, self::HOOK, [], self::GROUP, true);
            }
            wp_clear_scheduled_hook(self::HOOK);
            return;
        }
        if (!function_exists('as_next_scheduled_action') && !wp_next_scheduled(self::HOOK)) {
            wp_schedule_event(time() + 30, 'c767_booking_minute', self::HOOK);
        }
    }

    public static function deactivate()
    {
        wp_clear_scheduled_hook(self::HOOK);
        if (function_exists('as_unschedule_all_actions') && did_action('action_scheduler_init')) {
            as_unschedule_all_actions(self::HOOK, [], self::GROUP);
        }
    }

    public static function enqueue($job)
    {
        global $wpdb;
        $table = self::table();
        // A settings change can reinstate a reminder. A user's cancellation,
        // a sent job, or an uncertain handoff may never be reinstated here.
        $wpdb->query($wpdb->prepare(
            "INSERT INTO $table
                (dedupe, booking_id, listing_id, audience, event, channel, recipient_hash, revision, interval_minutes, due_at, ready_at, updated_at)
             VALUES (%s, %d, %d, %s, %s, %s, %s, %s, %d, %d, %d, %d)
             ON DUPLICATE KEY UPDATE
                ready_at = IF((status = 'canceled' AND reason = 'settings_changed') OR (status = 'scheduled' AND attempts = 0), VALUES(ready_at), ready_at),
                status = IF(status = 'canceled' AND reason = 'settings_changed', 'scheduled', status)",
            $job['dedupe'], $job['booking_id'], $job['listing_id'], $job['audience'], $job['event'], $job['channel'],
            $job['recipient_hash'], $job['revision'], $job['interval_minutes'], $job['due_at'], $job['ready_at'], time()
        ));
    }

    public static function active_reminders($booking_id, $audience)
    {
        global $wpdb;
        $table = self::table();
        return (array) $wpdb->get_results($wpdb->prepare(
            "SELECT id, dedupe FROM $table WHERE booking_id = %d AND audience = %s
            AND event = 'reminder' AND status IN ('scheduled','processing')",
            $booking_id, $audience
        ), ARRAY_A);
    }

    public static function cancel($id, $booking_id, $audience, $reason)
    {
        global $wpdb;
        $table = self::table();
        return $wpdb->query($wpdb->prepare(
            "UPDATE $table SET status = 'canceled', reason = %s, updated_at = %d
             WHERE id = %d AND booking_id = %d AND audience = %s AND event = 'reminder'
             AND status IN ('scheduled','processing')",
            $reason, time(), $id, $booking_id, $audience
        )) === 1;
    }

    public static function history($booking_id, $audience)
    {
        global $wpdb;
        $table = self::table();
        return (array) $wpdb->get_results($wpdb->prepare(
            "SELECT id,event,channel,status,due_at,ready_at,updated_at,reason FROM $table
             WHERE booking_id = %d AND audience = %s
             ORDER BY CASE WHEN status = 'scheduled' THEN 0 ELSE 1 END, ready_at DESC, id DESC LIMIT 100",
            $booking_id, $audience
        ), ARRAY_A);
    }

    public static function sent_today($recipient, $now, $except_id)
    {
        global $wpdb;
        $table = self::table();
        return (int) $wpdb->get_var($wpdb->prepare(
            "SELECT COUNT(*) FROM $table WHERE recipient_hash = %s AND status IN ('sent','delivered','processing')
             AND updated_at >= %d AND event = 'reminder' AND id <> %d", $recipient, $now - DAY_IN_SECONDS, $except_id
        ));
    }

    public static function listing_sent_today($listing_id, $now, $except_id)
    {
        global $wpdb;
        $table = self::table();
        return (int) $wpdb->get_var($wpdb->prepare(
            "SELECT COUNT(*) FROM $table WHERE listing_id = %d AND status IN ('sent','delivered','processing')
             AND updated_at >= %d AND event = 'reminder' AND id <> %d", $listing_id, $now - DAY_IN_SECONDS, $except_id
        ));
    }

    private static function update_claim($id, $status, $reason = '', $ready_at = null)
    {
        global $wpdb;
        $data = ['status' => $status, 'reason' => $reason, 'updated_at' => time()];
        if ($ready_at !== null) {
            $data['ready_at'] = $ready_at;
        }
        $wpdb->update(self::table(), $data, ['id' => $id, 'status' => 'processing']);
    }

    public static function retry($id)
    {
        global $wpdb;
        $table = self::table();
        return $wpdb->query($wpdb->prepare(
            "UPDATE $table SET status = 'scheduled', attempts = 0, ready_at = %d, updated_at = %d, reason = ''
             WHERE id = %d AND status = 'failed' AND reason = 'provider_rejected'",
            time(), time(), $id
        )) === 1;
    }

    public static function run()
    {
        global $wpdb;
        if (get_option('c767_booking_notification_schema') !== self::SCHEMA) {
            return;
        }
        $table = self::table();
        $now = time();
        update_option('c767_booking_notification_last_run', $now, false);
        // The SMTP connection may have accepted a message right before a
        // worker died. Never retry that ambiguous handoff automatically.
        $wpdb->query($wpdb->prepare(
            "UPDATE $table SET status = 'failed', reason = 'handoff_unknown', updated_at = %d
             WHERE status = 'processing' AND updated_at < %d", $now, $now - 15 * MINUTE_IN_SECONDS
        ));
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT id FROM $table WHERE status = 'scheduled' AND ready_at <= %d ORDER BY ready_at,id LIMIT 25", $now
        ));
        $deadline = microtime(true) + 18;
        foreach ($ids as $id) {
            if (microtime(true) >= $deadline) {
                break;
            }
            $claimed = $wpdb->query($wpdb->prepare(
                "UPDATE $table SET status = 'processing', attempts = attempts + 1, updated_at = %d
                 WHERE id = %d AND status = 'scheduled' AND ready_at <= %d", time(), $id, time()
            ));
            if ($claimed !== 1) {
                continue;
            }
            $job = $wpdb->get_row($wpdb->prepare("SELECT * FROM $table WHERE id = %d AND status = 'processing'", $id), ARRAY_A);
            if (!$job) {
                continue;
            }
            try {
                $result = C767_Booking_Notifications::dispatch($job);
            } catch (Throwable $error) {
                self::update_claim($id, 'failed', 'handoff_unknown');
                continue;
            }
            if ($result === 'sent' || $result === 'delivered') {
                self::update_claim($id, $result);
            } elseif ($result === 'retry' && (int) $job['attempts'] < self::MAX_ATTEMPTS) {
                $delays = [60, 180, 600];
                self::update_claim($id, 'scheduled', 'provider_rejected', time() + $delays[(int) $job['attempts'] - 1]);
            } elseif ($result === 'retry') {
                self::update_claim($id, 'failed', 'provider_rejected');
            } elseif ($result === 'handoff_unknown') {
                self::update_claim($id, 'failed', 'handoff_unknown');
            } else {
                self::update_claim($id, 'canceled', $result);
            }
        }
    }

    public static function has_claim($id)
    {
        global $wpdb;
        $table = self::table();
        return $wpdb->get_var($wpdb->prepare("SELECT status FROM $table WHERE id = %d", $id)) === 'processing';
    }
}
