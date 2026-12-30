<?php
/**
 * Durable outbox for the notifications on the listing submission path.
 * Rows are private, non-autoloaded and accessed directly for atomic claims.
 * Only IDs and event metadata are stored. Recipients are resolved at delivery.
 */
if (!defined('ABSPATH')) {
    exit;
}

trait C767_Listing_Mail
{
    private static function init_listing_mail()
    {
        add_filter('cron_schedules', static function ($schedules) {
            $schedules['c767_listing_mail_minute'] = [
                'interval' => MINUTE_IN_SECONDS,
                'display' => 'Connect767 listing mail (every minute)',
            ];
            return $schedules;
        });
        add_action('init', [__CLASS__, 'ensure_listing_mail_schedule']);
        add_action(self::LISTING_MAIL_HOOK, [__CLASS__, 'deliver_listing_mail']);
        add_action('wp_scheduled_delete', [__CLASS__, 'purge_listing_mail_receipts']);
    }

    public static function ensure_listing_mail_schedule()
    {
        return wp_next_scheduled(self::LISTING_MAIL_HOOK)
            || wp_schedule_event(time() + MINUTE_IN_SECONDS, 'c767_listing_mail_minute', self::LISTING_MAIL_HOOK);
    }

    private static function queue_listing_mail($event, $user_id, $post_id = 0, $tier = '', $recipient = '', $payment = '', $due = 0)
    {
        global $wpdb;
        $job = [
            'event' => $event,
            'user' => (int) $user_id,
            'post' => (int) $post_id,
            'tier' => (string) $tier,
            'recipient' => $recipient ? hash('sha256', $recipient) : '',
            'payment' => $payment,
        ];
        $key = self::LISTING_MAIL_PREFIX . hash('sha256', wp_json_encode($job));
        $value = self::listing_mail_value($due ?: time(), 0, $job);
        // Unique option_name prevents duplicate jobs even for concurrent hooks.
        $inserted = $wpdb->query($wpdb->prepare(
            "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')",
            $key, $value
        ));
        if ($inserted === false) {
            // Keep the original synchronous handoff if the outbox is unavailable.
            error_log('Connect767 listing mail storage unavailable for ' . $key);
            if ($due) {
                // Never turn a delayed welcome into an immediate payment-path send.
                return;
            }
            try {
                if (self::send_listing_job($job) === false) {
                    error_log('Connect767 listing mail fallback failed for ' . $key);
                }
            } catch (Throwable $error) {
                error_log('Connect767 listing mail fallback outcome unknown for ' . $key);
            }
        } elseif ($inserted && !self::ensure_listing_mail_schedule() && !$due) {
            // Cron disabled by a scheduling filter. Claim this job only; any
            // failed handoff remains available for the next healthy sweep.
            self::claim_listing_mail($key, $value);
        }
    }

    // Fixed-width due time sorts pending work before non-numeric terminal
    // states, and lets a later sweep recover missed or interrupted cron runs.
    private static function listing_mail_value($time, $attempt, $job)
    {
        return sprintf('%010d:', $time) . wp_json_encode(['attempt' => $attempt, 'job' => $job]);
    }

    public static function deliver_listing_mail()
    {
        global $wpdb;
        $rows = $wpdb->get_results($wpdb->prepare(
            "SELECT option_name, option_value FROM {$wpdb->options}
             WHERE option_name LIKE %s AND option_value < %s
             ORDER BY option_value LIMIT 10",
            $wpdb->esc_like(self::LISTING_MAIL_PREFIX) . '%', sprintf('%010d:', time() + 1)
        ));
        $start = microtime(true);
        foreach ((array) $rows as $row) {
            // Leave the rest pending when SMTP is slow, without claiming them.
            if (microtime(true) - $start > 15) {
                break;
            }
            self::claim_listing_mail($row->option_name, $row->option_value);
        }
    }

    private static function claim_listing_mail($key, $value)
    {
        global $wpdb;
        $data = json_decode(substr($value, 11), true);
        if (!is_array($data['job'] ?? null) || !isset($data['attempt'])) {
            return;
        }
        // Never reclaim an in-flight SMTP handoff automatically. A terminated
        // worker could already have transferred the message to the provider.
        $claim = 'sending:' . time() . ':' . $value;
        if (1 !== $wpdb->update($wpdb->options, ['option_value' => $claim], [
            'option_name' => $key, 'option_value' => $value,
        ])) {
            return;
        }
        try {
            $result = self::send_listing_job($data['job']);
            $delays = [60, 300, 1800];
            $attempt = $data['attempt'];
            if ($result === null) {
                // Do not block a later legitimate approval or resubmission.
                $wpdb->delete($wpdb->options, ['option_name' => $key, 'option_value' => $claim]);
                return;
            }
            if ($result) {
                $next = 'sent:' . time();
            } elseif (isset($delays[$attempt])) {
                $next = self::listing_mail_value(time() + $delays[$attempt], $attempt + 1, $data['job']);
            } else {
                $next = 'failed:' . $value;
                error_log('Connect767 listing mail retries exhausted for ' . $key);
            }
        } catch (Throwable $error) {
            $next = 'unknown:' . $value;
            error_log('Connect767 listing mail outcome unknown for ' . $key);
        }
        if (1 !== $wpdb->update($wpdb->options, ['option_value' => $next], [
            'option_name' => $key, 'option_value' => $claim,
        ])) {
            error_log('Connect767 listing mail outcome could not be recorded for ' . $key);
        }
    }

    public static function purge_listing_mail_receipts()
    {
        global $wpdb;
        $wpdb->query($wpdb->prepare(
            "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s AND option_value LIKE %s AND option_value < %s",
            $wpdb->esc_like(self::LISTING_MAIL_PREFIX) . '%', 'sent:%', 'sent:' . (time() - 30 * DAY_IN_SECONDS)
        ));
    }

    /** True for a handoff, false for failure, null when an event is obsolete. */
    private static function send_listing_job($job)
    {
        $user = get_userdata($job['user']);
        if ($job['event'] === 'welcome') {
            return $user && get_user_meta($user->ID, 'c767_account_type', true) === 'business'
                ? self::send_welcome($user, true) : null;
        }
        $post = get_post($job['post']);
        if (!$post || $post->post_type !== 'listing' || (int) $post->post_author !== $job['user']
            || $post->post_status === 'trash') {
            return null; // Includes ownership transfers.
        }
        // Receipt details go only to the payment inbox, independent of listing review recipients.
        if ($job['event'] === 'classified_receipt') {
            return $job['recipient'] === hash('sha256', self::CLASSIFIED_PAYMENT_INBOX)
                ? self::send_classified_receipt($post, $user, $job['payment']) : null;
        }
        $recipient = '';
        if ($job['recipient']) {
            foreach (self::listing_notification_recipients() as $email) {
                if (hash('sha256', $email) === $job['recipient']) {
                    $recipient = $email;
                    break;
                }
            }
            if (!$recipient) {
                return null;
            }
        } elseif (!$user) {
            return null;
        }

        switch ($job['event']) {
            case 'approved':
                return $post->post_status === 'publish' ? self::send_listing_approval($post, $user) : null;
            case 'pending':
                return $post->post_status === 'pending' ? self::send_listing_pending($post, $user, $job['tier']) : null;
            case 'submitted':
                return in_array($post->post_status, ['pending', 'publish'], true)
                    ? self::send_listing_submission($post, $user, $job['tier'], $recipient) : null;
            case 'classified_welcome':
                return self::send_classified_welcome($post, $user, $job['payment']);
            case 'payment':
                return self::send_listing_payment($post, $user, $job['tier'], $recipient);
        }
        return false;
    }
}
