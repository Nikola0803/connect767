<?php

if (!defined('ABSPATH')) {
    exit;
}

final class C767_Booking_Notifications
{
    const OPTION = 'c767_booking_notification_settings';
    private const META = '_c767_booking_reminder_preferences';
    private const INTERVALS = [10080, 4320, 2880, 1440, 720, 360, 120, 60, 30, 15];
    private const EVENTS = [
        'requested' => 'Booking request received',
        'awaiting_payment' => 'Paid request awaiting payment',
        'confirmed' => 'Booking confirmed',
        'rescheduled' => 'Booking rescheduled',
        'canceled' => 'Booking canceled',
        'rejected' => 'Booking declined',
        'completed' => 'Booking completed',
        'payment_received' => 'Payment received',
    ];

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
        add_action('c767_booking_event', [__CLASS__, 'on_event'], 10, 2);
        add_action('c767_booking_notification_reconcile', [__CLASS__, 'reconcile_batch'], 10, 4);
    }

    public static function settings()
    {
        $saved = (array) get_option(self::OPTION, []);
        return [
            'maxIntervals' => min(10, max(1, (int) ($saved['maxIntervals'] ?? 5))),
            'dailyLimit' => min(100, max(1, (int) ($saved['dailyLimit'] ?? 20))),
            'listingDailyLimit' => min(1000, max(1, (int) ($saved['listingDailyLimit'] ?? 100))),
            'defaultIntervals' => self::sanitize_intervals($saved['defaultIntervals'] ?? [1440, 60], 10),
            'inApp' => !isset($saved['inApp']) || (bool) $saved['inApp'],
        ];
    }

    /**
     * A third-party provider must register availability, consent/destination
     * validation, and send handlers before the channel is offered.
     */
    private static function providers()
    {
        $providers = [
            'email' => ['label' => 'Email', 'account' => false],
        ];
        if (self::settings()['inApp'] && class_exists('C767_Social_Database')) {
            $providers['in_app'] = ['label' => 'Connect767 in-app', 'account' => true];
        }
        $addons = (array) apply_filters('c767_booking_notification_providers', []);
        foreach ($addons as $id => $provider) {
            if (in_array($id, ['sms', 'whatsapp', 'push'], true)
                && is_callable($provider['available'] ?? null)
                && is_callable($provider['recipient'] ?? null)
                && is_callable($provider['send'] ?? null)
                && call_user_func($provider['available'])) {
                $providers[$id] = $provider + ['label' => ucfirst($id), 'account' => true];
            }
        }
        return $providers;
    }

    public static function config()
    {
        $channels = [];
        foreach (self::providers() as $id => $provider) {
            $channels[] = ['id' => $id, 'label' => $provider['label'], 'requiresAccount' => $provider['account']];
        }
        $events = [];
        foreach (self::EVENTS as $id => $label) {
            $events[] = ['id' => $id, 'label' => $label];
        }
        return [
            'channels' => $channels,
            'intervals' => self::INTERVALS,
            'maxIntervals' => self::settings()['maxIntervals'],
            'siteTimezone' => wp_timezone_string(),
            'defaults' => self::preferences([]),
            'eventOptions' => $events,
        ];
    }

    public static function sanitize_intervals($input, $limit)
    {
        $intervals = [];
        foreach ((array) $input as $value) {
            if (is_scalar($value) && preg_match('/^\d{1,5}$/D', (string) $value)) {
                $minutes = (int) $value;
                if ($minutes > 0 && $minutes <= 43200) {
                    $intervals[$minutes] = $minutes;
                }
            }
        }
        return array_slice(array_values($intervals), 0, $limit);
    }

    private static function valid_clock($value)
    {
        return is_string($value) && preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $value);
    }

    public static function preferences($input)
    {
        $input = is_array($input) ? $input : [];
        $settings = self::settings();
        $quiet = is_array($input['quietHours'] ?? null) ? $input['quietHours'] : [];
        $start = $quiet['start'] ?? '';
        $end = $quiet['end'] ?? '';
        $timezone = is_string($input['timezone'] ?? null) ? $input['timezone'] : '';
        if (!in_array($timezone, timezone_identifiers_list(DateTimeZone::ALL_WITH_BC), true)) {
            $timezone = '';
        }
        return [
            'enabled' => rest_sanitize_boolean($input['enabled'] ?? false),
            'channels' => array_values(array_intersect(array_keys(self::providers()), array_filter((array) ($input['channels'] ?? ['email']), 'is_string'))),
            'intervals' => self::sanitize_intervals($input['intervals'] ?? $settings['defaultIntervals'], $settings['maxIntervals']),
            'quietHours' => self::valid_clock($start) && self::valid_clock($end) && $start !== $end ? ['start' => $start, 'end' => $end] : null,
            'timezone' => $timezone,
            'events' => array_values(array_intersect(
                array_keys(self::EVENTS),
                array_filter((array) ($input['events'] ?? array_diff(array_keys(self::EVENTS), ['awaiting_payment'])), 'is_string')
            )),
        ];
    }

    public static function save_initial($booking_id, $initial)
    {
        if (is_array($initial)) {
            update_post_meta($booking_id, self::META . '_customer', self::preferences($initial));
            self::audit($booking_id, 'customer', 'initial_preferences');
        }
    }

    public static function register_routes()
    {
        $ns = 'connect767/v1';
        $public = '__return_true';
        register_rest_route($ns, '/booking-notifications/config', [
            'methods' => 'GET', 'callback' => [__CLASS__, 'config'], 'permission_callback' => $public,
        ]);
        register_rest_route($ns, '/booking-notifications/preferences', [
            'methods' => ['GET', 'POST'], 'callback' => [__CLASS__, 'account_preferences'], 'permission_callback' => $public,
        ]);
        register_rest_route($ns, '/listings/(?P<id>\d+)/booking-notifications', [
            'methods' => ['GET', 'POST'], 'callback' => [__CLASS__, 'listing_preferences'], 'permission_callback' => $public,
        ]);
        register_rest_route($ns, '/bookings/(?P<id>\d+)/notifications', [
            'methods' => ['GET', 'POST'], 'callback' => [__CLASS__, 'booking_preferences'], 'permission_callback' => $public,
        ]);
        register_rest_route($ns, '/bookings/(?P<id>\d+)/notifications/(?P<reminderId>\d+)', [
            'methods' => 'DELETE', 'callback' => [__CLASS__, 'booking_preferences'], 'permission_callback' => $public,
        ]);
    }

    private static function private_response($data)
    {
        $response = rest_ensure_response($data);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    public static function account_preferences(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        if ($request->get_method() === 'POST') {
            update_user_meta($user->ID, self::META, self::preferences($request->get_param('preferences')));
            self::audit(0, 'customer', 'account_defaults_updated', $user->ID);
            self::reconcile_matching('_c767_customer_id', $user->ID, 'customer');
        }
        return self::private_response(['preferences' => self::preferences(get_user_meta($user->ID, self::META, true))]);
    }

    public static function listing_preferences(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        $listing = get_post(absint($request->get_url_params()['id'] ?? 0));
        if (!$listing || $listing->post_type !== 'listing' || (int) $listing->post_author !== (int) $user->ID) {
            return new WP_Error('c767_notification_listing_forbidden', 'Listing not available.', ['status' => 403]);
        }
        if ($request->get_method() === 'POST') {
            $timezone = $request->get_param('bookingTimezone');
            if ($timezone !== null) {
                if (!is_string($timezone) || ($timezone !== '' && !in_array($timezone, timezone_identifiers_list(DateTimeZone::ALL_WITH_BC), true))) {
                    return new WP_Error('c767_booking_timezone_invalid', 'Select a valid booking time zone.', ['status' => 400]);
                }
                if ($timezone === '') {
                    delete_post_meta($listing->ID, '_c767_booking_timezone');
                } else {
                    update_post_meta($listing->ID, '_c767_booking_timezone', $timezone);
                }
            }
            update_post_meta($listing->ID, self::META, self::preferences($request->get_param('preferences')));
            self::audit($listing->ID, 'owner', 'listing_defaults_updated', $user->ID);
            self::reconcile_matching('listing_id', $listing->ID, 'owner');
        }
        return self::private_response([
            'preferences' => self::preferences(get_post_meta($listing->ID, self::META, true)),
            'bookingTimezone' => (string) get_post_meta($listing->ID, '_c767_booking_timezone', true),
            'siteTimezone' => wp_timezone_string(),
        ]);
    }

    public static function booking_preferences(WP_REST_Request $request)
    {
        $audience = (string) ($request->get_param('audience') ?: 'customer');
        if (!in_array($audience, ['owner', 'customer'], true)) {
            return new WP_Error('c767_notification_audience', 'Invalid notification preference audience.', ['status' => 400]);
        }
        $booking = C767_REST_Bookings::notification_access($request, $audience);
        if (is_wp_error($booking)) {
            return $booking;
        }
        $id = (int) $booking->ID;
        $key = self::META . '_' . $audience;
        if ($request->get_method() === 'POST') {
            if (rest_sanitize_boolean($request->get_param('inherit'))) {
                delete_post_meta($id, $key);
            } else {
                update_post_meta($id, $key, self::preferences($request->get_param('preferences')));
            }
            self::audit($id, $audience, 'booking_preferences_updated');
            self::reconcile($id, $audience);
        } elseif ($request->get_method() === 'DELETE') {
            $reminder_id = absint($request->get_url_params()['reminderId'] ?? 0);
            if (!C767_Booking_Notification_Queue::cancel($reminder_id, $id, $audience, 'user_canceled')) {
                return new WP_Error('c767_reminder_not_scheduled', 'This reminder is no longer scheduled.', ['status' => 409]);
            }
            self::audit($id, $audience, 'reminder_canceled');
        }
        $contact = self::contact($id, $audience);
        $history = array_map(static function ($job) {
            return [
                'id' => (int) $job['id'], 'event' => $job['event'], 'channel' => $job['channel'],
                'status' => $job['status'], 'scheduledAt' => gmdate('c', (int) $job['ready_at']),
                'updatedAt' => gmdate('c', (int) $job['updated_at']), 'reason' => $job['reason'],
                'canCancel' => $job['event'] === 'reminder' && $job['status'] === 'scheduled',
            ];
        }, C767_Booking_Notification_Queue::history($id, $audience));
        return self::private_response([
            'preferences' => self::effective_preferences($id, $audience),
            'inherited' => !metadata_exists('post', $id, $key),
            'history' => $history,
            'contact' => ['email' => $contact['email'], 'emailVerified' => $contact['verified'], 'hasAccount' => $contact['user'] > 0],
        ]);
    }

    private static function audit($id, $audience, $action, $user_id = 0)
    {
        // Only IDs and actions belong in the audit trail. No email, token, or terms.
        $item = ['at' => time(), 'subject' => $id, 'audience' => $audience, 'action' => $action, 'user' => (int) ($user_id ?: get_current_user_id())];
        $audit = array_slice((array) get_option('c767_booking_notification_audit', []), -199);
        $audit[] = $item;
        update_option('c767_booking_notification_audit', $audit, false);
    }

    private static function reconcile_matching($key, $value, $audience)
    {
        // New defaults apply to future confirmations. Existing bookings that
        // inherit the defaults are reconciled in bounded background batches.
        $args = [$key, (int) $value, $audience, 0];
        wp_schedule_single_event(time() + 2, 'c767_booking_notification_reconcile', $args);
    }

    public static function reconcile_batch($key, $value, $audience, $after)
    {
        global $wpdb;
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT DISTINCT p.ID FROM $wpdb->posts p
             INNER JOIN $wpdb->postmeta relation ON relation.post_id=p.ID AND relation.meta_key=%s AND relation.meta_value=%s
             INNER JOIN $wpdb->postmeta state ON state.post_id=p.ID AND state.meta_key='status' AND state.meta_value='confirmed'
             WHERE p.ID > %d AND p.post_type='booking' AND p.post_status='publish' ORDER BY p.ID LIMIT 100",
            $key, (string) $value, $after
        ));
        foreach ($ids as $id) {
            if (!metadata_exists('post', $id, self::META . '_' . $audience)) {
                self::reconcile((int) $id, $audience);
            }
        }
        if (count($ids) === 100) {
            wp_schedule_single_event(time() + 5, 'c767_booking_notification_reconcile', [$key, $value, $audience, (int) end($ids)]);
        }
    }

    private static function effective_preferences($id, $audience)
    {
        $local = get_post_meta($id, self::META . '_' . $audience, true);
        if (is_array($local)) {
            return self::preferences($local);
        }
        $listing = (int) get_post_meta($id, 'listing_id', true);
        $customer = (int) get_post_meta($id, '_c767_customer_id', true);
        return self::preferences($audience === 'owner'
            ? get_post_meta($listing, self::META, true)
            : ($customer ? get_user_meta($customer, self::META, true) : []));
    }

    private static function contact($id, $audience)
    {
        if ($audience === 'owner') {
            $listing = get_post((int) get_post_meta($id, 'listing_id', true));
            $user = $listing ? get_userdata((int) $listing->post_author) : false;
            return ['user' => $user ? (int) $user->ID : 0, 'email' => $user ? sanitize_email($user->user_email) : '', 'verified' => (bool) $user];
        }
        return [
            'user' => (int) get_post_meta($id, '_c767_customer_id', true),
            'email' => sanitize_email((string) get_post_meta($id, 'email', true)),
            'verified' => (bool) get_post_meta($id, '_c767_booking_email_verified', true),
        ];
    }

    private static function recipient($contact, $channel, $id, $audience)
    {
        if ($channel === 'email') {
            return $contact['email'];
        }
        if ($channel === 'in_app') {
            return $contact['user'] ? (string) $contact['user'] : '';
        }
        $provider = self::providers()[$channel] ?? null;
        return $provider ? (string) call_user_func($provider['recipient'], $contact['user'], $id, $audience) : '';
    }

    private static function recipient_hash($recipient, $channel)
    {
        return hash_hmac('sha256', $channel . '|' . strtolower($recipient), wp_salt('auth'));
    }

    private static function revision($schedule)
    {
        return hash('sha256', wp_json_encode($schedule));
    }

    private static function confirmed($id)
    {
        return get_post_meta($id, 'status', true) === 'confirmed'
            && ((int) get_post_meta($id, 'amount_cents', true) <= 0 || get_post_meta($id, 'payment_status', true) === 'paid');
    }

    public static function due_time($due, $before, $quiet, $timezone)
    {
        if (!$quiet) {
            return $due;
        }
        $local = (new DateTimeImmutable('@' . $due))->setTimezone(new DateTimeZone($timezone));
        $clock = $local->format('H:i');
        $start = $quiet['start'];
        $end = $quiet['end'];
        $overnight = $start > $end;
        $inside = $overnight ? $clock >= $start || $clock < $end : $clock >= $start && $clock < $end;
        if (!$inside) {
            return $due;
        }
        if ($overnight && $clock >= $start) {
            $local = $local->modify('+1 day');
        }
        [$hour, $minute] = array_map('intval', explode(':', $end));
        $next = $local->setTime($hour, $minute)->getTimestamp();
        return $next < $before ? $next : 0;
    }

    private static function build_job($id, $audience, $event, $channel, $interval, $revision, $due, $ready, $recipient)
    {
        $recipient_hash = self::recipient_hash($recipient, $channel);
        return [
            'booking_id' => $id, 'audience' => $audience, 'event' => $event, 'channel' => $channel,
            'listing_id' => (int) get_post_meta($id, 'listing_id', true),
            'interval_minutes' => $interval, 'recipient_hash' => $recipient_hash,
            'revision' => $revision, 'due_at' => $due, 'ready_at' => $ready,
            'dedupe' => hash('sha256', implode('|', [
                $id, $audience, $event, $channel, $interval,
                in_array($event, ['reminder', 'rescheduled'], true) ? $revision : '',
                $recipient_hash,
            ])),
        ];
    }

    public static function reconcile($id, $audience)
    {
        $schedule = C767_REST_Bookings::notification_schedule($id);
        $preferences = self::effective_preferences($id, $audience);
        $contact = self::contact($id, $audience);
        $active = C767_Booking_Notification_Queue::active_reminders($id, $audience);
        $jobs = [];
        $now = time();
        if ($preferences['enabled'] && self::confirmed($id) && $schedule && $schedule['start'] > $now) {
            $timezone = $preferences['timezone'] ?: $schedule['timezone'];
            $revision = self::revision($schedule);
            foreach ($preferences['intervals'] as $interval) {
                $due = $schedule['start'] - $interval * MINUTE_IN_SECONDS;
                $ready = $due > $now ? self::due_time($due, $schedule['start'], $preferences['quietHours'], $timezone) : 0;
                if (!$ready) {
                    continue;
                }
                foreach ($preferences['channels'] as $channel) {
                    $recipient = self::recipient($contact, $channel, $id, $audience);
                    if ($recipient !== '') {
                        $job = self::build_job($id, $audience, 'reminder', $channel, $interval, $revision, $due, $ready, $recipient);
                        $jobs[$job['dedupe']] = $job;
                    }
                }
            }
        }
        foreach ($active as $job) {
            if (!isset($jobs[$job['dedupe']])) {
                C767_Booking_Notification_Queue::cancel((int) $job['id'], $id, $audience, 'settings_changed');
            }
        }
        foreach ($jobs as $job) {
            C767_Booking_Notification_Queue::enqueue($job);
        }
    }

    public static function on_event($id, $event)
    {
        if ($event === 'awaiting_approval') {
            $event = 'requested';
        }
        $id = (int) $id;
        $schedule = C767_REST_Bookings::notification_schedule($id);
        $revision = self::revision($schedule);
        $paid_booking = (int) get_post_meta($id, 'amount_cents', true) > 0;
        foreach (['owner', 'customer'] as $audience) {
            self::reconcile($id, $audience);
            if ($event === 'requested' && $paid_booking) {
                continue;
            }
            $contact = self::contact($id, $audience);
            $preferences = self::effective_preferences($id, $audience);
            $channels = $preferences['channels'];
            if ($audience === 'customer') {
                $channels = array_unique(array_merge(['email'], $channels));
            } elseif (!in_array($event, $preferences['events'], true)) {
                continue;
            }
            foreach ($channels as $channel) {
                // External channels are optional and never used without consent.
                // Their recipient handler vets explicit verified opt-in.
                $recipient = self::recipient($contact, $channel, $id, $audience);
                if ($recipient !== '') {
                    $now = time();
                    C767_Booking_Notification_Queue::enqueue(
                        self::build_job($id, $audience, $event, $channel, 0, $revision, $now, $now, $recipient)
                    );
                }
            }
        }
    }

    private static function event_is_current($id, $event)
    {
        $status = get_post_meta($id, 'status', true);
        $payment = get_post_meta($id, 'payment_status', true);
        switch ($event) {
            case 'reminder':
            case 'confirmed':
                return self::confirmed($id);
            case 'requested':
            case 'awaiting_approval':
                return $status === 'pending';
            case 'awaiting_payment':
                return $status === 'pending' && $payment === 'unpaid';
            case 'payment_received':
                return $payment === 'paid';
            case 'rescheduled':
                return in_array($status, ['pending', 'confirmed'], true);
            case 'rejected':
                return $status === 'declined';
            case 'canceled':
            case 'completed':
                return $status === $event;
            default:
                return false;
        }
    }

    public static function dispatch($job)
    {
        $id = (int) $job['booking_id'];
        $event = $job['event'];
        $audience = $job['audience'];
        $channel = $job['channel'];
        $now = time();
        wp_cache_delete($id, 'post_meta');
        $booking = get_post($id);
        $schedule = C767_REST_Bookings::notification_schedule($id);
        $date_sensitive = in_array($event, ['reminder', 'rescheduled'], true);
        if (!$booking || $booking->post_type !== 'booking' || $booking->post_status !== 'publish'
            || !self::event_is_current($id, $event)
            || ($date_sensitive && self::revision($schedule) !== $job['revision'])) {
            return 'booking_changed';
        }
        if ($event === 'reminder' && (!$schedule || $schedule['start'] <= $now)) {
            return 'booking_started';
        }
        if ($event !== 'reminder' && (int) $job['due_at'] + DAY_IN_SECONDS < $now) {
            return 'notification_expired';
        }
        $preferences = self::effective_preferences($id, $audience);
        $contact = self::contact($id, $audience);
        $recipient = self::recipient($contact, $channel, $id, $audience);
        if ($recipient === '' || !hash_equals($job['recipient_hash'], self::recipient_hash($recipient, $channel))) {
            return 'recipient_changed';
        }
        if ($event === 'reminder') {
            if (!$preferences['enabled'] || !in_array($channel, $preferences['channels'], true)
                || !in_array((int) $job['interval_minutes'], $preferences['intervals'], true)
                || ($channel === 'email' && !$contact['verified'])) {
                return 'consent_unavailable';
            }
            $timezone = $preferences['timezone'] ?: $schedule['timezone'];
            $planned = self::due_time((int) $job['due_at'], $schedule['start'], $preferences['quietHours'], $timezone);
            if (!$planned || $planned + HOUR_IN_SECONDS < $now) {
                return 'reminder_expired';
            }
            if (self::due_time($now, $schedule['start'], $preferences['quietHours'], $timezone) !== $now) {
                return 'quiet_hours';
            }
            $settings = self::settings();
            $listing = (int) get_post_meta($id, 'listing_id', true);
            if (C767_Booking_Notification_Queue::sent_today($job['recipient_hash'], $now, (int) $job['id']) >= $settings['dailyLimit']
                || C767_Booking_Notification_Queue::listing_sent_today($listing, $now, (int) $job['id']) >= $settings['listingDailyLimit']) {
                return 'frequency_limit';
            }
        } elseif (($audience === 'owner' && !in_array($event, $preferences['events'], true))
            || ($channel !== 'email' && !in_array($channel, $preferences['channels'], true))
            || ($audience === 'owner' && !in_array($channel, $preferences['channels'], true))) {
            return 'consent_unavailable';
        }
        if (!C767_Booking_Notification_Queue::has_claim((int) $job['id'])) {
            return 'job_canceled';
        }
        return C767_Booking_Notification_Messages::send($job, $recipient, $schedule, self::providers()[$channel] ?? []);
    }
}
