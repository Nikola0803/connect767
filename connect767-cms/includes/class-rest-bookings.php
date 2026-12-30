<?php
/**
 * Booking requests. A listing owner switches booking on for their own
 * listing from the dashboard (POST /listings/{id}/booking — see
 * class-rest-listings.php::set_booking_enabled()); once on, visitors see a
 * "Request a booking" form on that listing's public profile
 * (ListingProfile.jsx) and submissions land here as a `booking` post,
 * exactly like listing submissions land as `pending` posts for moderation.
 *
 * Paid bookings use the site's existing Stripe/PayPal accounts. The price
 * always comes from private listing settings on the server, payment is
 * verified with the processor server-side, and the private meeting link is
 * only returned after payment (or owner confirmation for a free booking).
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_Rest_Bookings
{
    const NAMESPACE_ = 'connect767/v1';
    const PAID_TERMS_VERSION = '2026-10-23';
    const PLATFORM_FEE_PERCENT = 10;
    private const ARCHIVED_META_KEY = '_c767_booking_archived';
    private const CLIENT_LISTING_META_KEY = '_c767_booking_client_listing';
    private const CUSTOMER_META_KEY = '_c767_customer_id';
    private const EMAIL_VERIFIED_META_KEY = '_c767_booking_email_verified';
    private const SCHEDULE_META_KEY = '_c767_booking_schedule';
    const RENTAL_BOOKING_TYPES = [
        'rental', 'apartments', 'audio-equipment', 'boats', 'electronics',
        'heavy-equipment', 'hotels', 'jet-ski', 'long-term-rental-housing',
        'musical-equipment', 'short-term-rental-housing', 'tools', 'vehicles',
        'video-equipment', 'video-games', 'event-venues', 'tents-tables-and-chairs',
    ];

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/listings/(?P<slug>[a-zA-Z0-9-_]+)/bookings', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'submit'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/mine', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'mine'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/customer', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'customer_bookings'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/manage', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'manage_booking'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/cancel', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'cancel_booking'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/reschedule', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'reschedule_booking'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/status', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'set_status'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/archive', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'set_archived'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)', [
            'methods' => 'DELETE',
            'callback' => [__CLASS__, 'delete_rejected'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/cashout', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'request_cashout'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/checkout', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'create_checkout'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/confirm', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'confirm_checkout'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/paypal-order', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'create_paypal_checkout'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/bookings/(?P<id>\d+)/paypal-capture', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'confirm_paypal_checkout'],
            'permission_callback' => '__return_true',
        ]);
    }

    public static function check_auth(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        return is_wp_error($user) ? $user : true;
    }

    public static function notification_access(WP_REST_Request $request, $audience)
    {
        $booking_id = absint($request->get_url_params()['id'] ?? 0);
        $booking = $booking_id ? get_post($booking_id) : null;
        $user = C767_REST_Auth::user_from_request($request);
        if ($booking && $booking->post_type === 'booking' && $booking->post_status === 'publish') {
            if ($audience === 'owner' && !is_wp_error($user)) {
                $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
                $listing = $listing_id ? get_post($listing_id) : null;
                if ($listing && $listing->post_type === 'listing' && (int) $listing->post_author === (int) $user->ID) {
                    return $booking;
                }
            }

            if ($audience === 'customer') {
                $token = (string) $request->get_header('X-C767-Booking-Token');
                if (self::valid_management_token($booking_id, $token)) {
                    if (!get_post_meta($booking_id, self::EMAIL_VERIFIED_META_KEY, true)) {
                        update_post_meta($booking_id, self::EMAIL_VERIFIED_META_KEY, '1');
                    }
                    return $booking;
                }
                if (!is_wp_error($user) && (int) get_post_meta($booking_id, self::CUSTOMER_META_KEY, true) === (int) $user->ID) {
                    return $booking;
                }
            }
        }

        return new WP_Error('c767_booking_not_found', 'Booking not found or access has expired.', ['status' => 404]);
    }

    private static function management_signature($booking_id, $expires)
    {
        $email = strtolower((string) get_post_meta($booking_id, 'email', true));
        $booking_secret = (string) get_post_meta($booking_id, 'access_token', true);
        if (!is_email($email) || $booking_secret === '') {
            return '';
        }

        return hash_hmac('sha256', "c767-booking-manage:v1:{$booking_id}:{$expires}:{$email}:{$booking_secret}", wp_salt('auth'));
    }

    private static function valid_management_token($booking_id, $token)
    {
        if (!preg_match('/\A([0-9]{10})\.([a-f0-9]{64})\z/', $token, $matches) || (int) $matches[1] <= time()) {
            return false;
        }
        $signature = self::management_signature($booking_id, (int) $matches[1]);
        return $signature !== '' && hash_equals($signature, $matches[2]);
    }

    public static function customer_link($booking_id)
    {
        $booking_id = (int) $booking_id;
        $landing_page = c767_frontend_url('/my-bookings');
        if ((int) get_post_meta($booking_id, self::CUSTOMER_META_KEY, true) > 0
            && get_post_meta($booking_id, self::EMAIL_VERIFIED_META_KEY, true) === '1') {
            return $landing_page . '?booking=' . $booking_id;
        }

        $schedule = self::notification_schedule($booking_id);
        $now = time();
        $expires = min($now + YEAR_IN_SECONDS, max($now, $schedule['end'] ?? 0) + 30 * DAY_IN_SECONDS);
        $signature = self::management_signature($booking_id, $expires);
        return $signature === '' ? $landing_page : $landing_page . '#booking=' . $booking_id . '&token=' . $expires . '.' . $signature;
    }

    private static function public_listing_owned_by($listing_id, $owner_id)
    {
        if ($listing_id <= 0 || $owner_id <= 0) {
            return null;
        }

        $listing = get_post($listing_id);
        if (!$listing || $listing->post_type !== 'listing' || $listing->post_status !== 'publish'
            || (string) ($listing->post_password ?? '') !== '' || (string) ($listing->post_name ?? '') === ''
            || (int) $listing->post_author !== $owner_id) {
            return null;
        }

        return $listing;
    }

    private static function client_listing_reference(WP_REST_Request $request, $host_listing_id)
    {
        if (!$request->has_param('clientListingId')) {
            return null;
        }

        $value = $request->get_param('clientListingId');
        if (is_string($value) && preg_match('/^\d+$/D', $value)) {
            $value = filter_var(ltrim($value, '0'), FILTER_VALIDATE_INT);
        }
        if (!is_int($value) || $value <= 0) {
            return new WP_Error('c767_invalid_client_listing', 'Select a valid listing profile to share.', ['status' => 400]);
        }

        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $owner_id = (int) $user->ID;
        if ($value === (int) $host_listing_id || !self::public_listing_owned_by($value, $owner_id)) {
            return new WP_Error('c767_client_listing_unavailable', 'Choose another published listing you own, or continue without sharing a profile.', ['status' => 400]);
        }

        return ['id' => $value, 'owner_id' => $owner_id];
    }

    public static function shared_client_listing($booking_id)
    {
        $reference = get_post_meta($booking_id, self::CLIENT_LISTING_META_KEY, true);
        if (!is_array($reference)) {
            return null;
        }

        $listing_id = (int) ($reference['id'] ?? 0);
        $host_listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        if ($listing_id === $host_listing_id) {
            return null;
        }

        // The chosen listing may have been transferred or unpublished since
        // the client booked. Recheck before putting its profile in an email.
        return self::public_listing_owned_by($listing_id, (int) ($reference['owner_id'] ?? 0));
    }

    private static function valid_date($value)
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', (string) $value, $parts)) {
            return false;
        }
        return checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]);
    }

    private static function normalize_booking_type($value)
    {
        return C767_REST_Listings::sanitize_booking_type($value);
    }

    private static function is_rental($type)
    {
        return in_array($type, self::RENTAL_BOOKING_TYPES, true);
    }

    private static function booking_timezone($listing_id)
    {
        $name = (string) get_post_meta($listing_id, '_c767_booking_timezone', true);
        if (in_array($name, DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC), true)) {
            return new DateTimeZone($name);
        }
        return wp_timezone();
    }

    private static function local_booking_time($date, $time, DateTimeZone $timezone)
    {
        if (!self::valid_date($date) || !preg_match('/\A(?:[01]\d|2[0-3]):[0-5]\d\z/', $time)) {
            return null;
        }
        $value = $date . ' ' . $time;
        $local = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $value, $timezone);
        // PHP normalizes nonexistent wall-clock times when daylight saving begins.
        return $local && $local->format('Y-m-d H:i') === $value ? $local : null;
    }

    private static function build_schedule($date, $time, $duration, DateTimeZone $timezone, $check_out = '')
    {
        $all_day = $check_out !== '';
        $start = self::local_booking_time($date, $all_day ? '00:00' : $time, $timezone);
        if (!$start) {
            return null;
        }
        if ($all_day) {
            $end = self::local_booking_time($check_out, '00:00', $timezone);
            if (!$end || $end <= $start) {
                return null;
            }
            $end_timestamp = $end->getTimestamp();
        } else {
            $end_timestamp = $start->getTimestamp() + max(15, $duration) * MINUTE_IN_SECONDS;
        }
        return ['start' => $start->getTimestamp(), 'end' => $end_timestamp, 'timezone' => $timezone->getName(), 'allDay' => $all_day];
    }

    public static function notification_schedule($booking_id)
    {
        $stored = get_post_meta($booking_id, self::SCHEDULE_META_KEY, true);
        if (is_array($stored)) {
            return $stored;
        }

        // Bookings created before timezone snapshots were interpreted in the
        // WordPress site timezone. Later listing preference edits must not
        // reinterpret that historical wall-clock time.
        $timezone = wp_timezone();
        if (self::is_rental(self::normalize_booking_type(get_post_meta($booking_id, 'booking_type', true)))) {
            $out = (string) get_post_meta($booking_id, 'check_out', true);
            return $out === '' ? null : self::build_schedule((string) get_post_meta($booking_id, 'check_in', true), '', 0, $timezone, $out);
        }
        return self::build_schedule(
            (string) get_post_meta($booking_id, 'preferred_date', true),
            (string) get_post_meta($booking_id, 'preferred_time', true),
            (int) (get_post_meta($booking_id, 'duration_minutes', true) ?: 30),
            $timezone
        );
    }

    private static function is_archived($booking_id)
    {
        return (string) get_post_meta($booking_id, self::ARCHIVED_META_KEY, true) === '1';
    }

    private static function scheduled_end_has_passed($booking_id)
    {
        $schedule = self::notification_schedule($booking_id);
        if ($schedule && !$schedule['allDay']) {
            return time() >= $schedule['end'];
        }
        $type = self::normalize_booking_type(get_post_meta($booking_id, 'booking_type', true));
        $is_rental = self::is_rental($type);
        $date = (string) get_post_meta($booking_id, $is_rental ? 'check_out' : 'preferred_date', true);
        if (!self::valid_date($date)) {
            return false;
        }

        // Date-only rentals and older appointments with no time remain active
        // through the end of the scheduled day.
        $timezone = $schedule ? new DateTimeZone($schedule['timezone']) : wp_timezone();
        $end = self::local_booking_time($date, '00:00', $timezone);
        return $end && time() >= $end->modify('+1 day')->getTimestamp();
    }

    private static function rate_unit($type, $selected = '')
    {
        $selected = sanitize_key((string) $selected);
        if (in_array($selected, ['night', 'day', 'week', 'month', 'year'], true)) {
            return $selected;
        }
        if ($type === 'long-term-rental-housing') {
            return 'month';
        }
        if (in_array($type, ['rental', 'apartments', 'hotels', 'short-term-rental-housing'], true)) {
            return 'night';
        }
        return self::is_rental($type) ? 'day' : 'booking';
    }

    private static function rate_rules($listing_id)
    {
        $rules = json_decode((string) get_post_meta($listing_id, 'booking_rate_rules', true), true);
        return is_array($rules) ? array_slice($rules, 0, 100) : [];
    }

    private static function rate_for_date($date, $base_rate, $rules)
    {
        $priorities = ['season' => 1, 'month' => 2, 'week' => 3, 'day' => 4];
        $best = null;
        $best_priority = -1;
        foreach ($rules as $rule) {
            $start = (string) ($rule['startDate'] ?? '');
            $end = (string) ($rule['endDate'] ?? '');
            $period = (string) ($rule['period'] ?? 'day');
            $priority = $priorities[$period] ?? 0;
            if ($date >= $start && $date <= $end && $priority > $best_priority) {
                $best = max(0, min(10000000, (int) ($rule['priceCents'] ?? 0)));
                $best_priority = $priority;
            }
        }
        return $best === null ? $base_rate : $best;
    }

    private static function appointment_amount($date_rate_cents, $price_unit, $duration_minutes)
    {
        switch ($price_unit) {
            case 'free':
                return 0;
            case 'minute':
                return (int) round($date_rate_cents * $duration_minutes);
            case 'hour':
                return (int) round($date_rate_cents * ($duration_minutes / 60));
            default:
                return $date_rate_cents;
        }
    }

    private static function price_rental($check_in, $days, $rate_unit, $base_rate, $rules)
    {
        $amount = 0;
        $breakdown = [];
        $period_days = $rate_unit === 'week' ? 7 : ($rate_unit === 'month' ? 30 : ($rate_unit === 'year' ? 365 : 1));

        if ($period_days === 1) {
            $daily_rules = array_values(array_filter($rules, static function ($rule) {
                return !in_array((string) ($rule['period'] ?? 'day'), ['week', 'month'], true);
            }));
            $offset = 0;
            while ($offset < $days) {
                $date = gmdate('Y-m-d', strtotime($check_in . ' UTC +' . $offset . ' days'));
                $flat_rule = null;
                foreach ($rules as $rule) {
                    $period = (string) ($rule['period'] ?? 'day');
                    $start = (string) ($rule['startDate'] ?? '');
                    $end = (string) ($rule['endDate'] ?? '');
                    if (!in_array($period, ['week', 'month'], true) || $start !== $date) {
                        continue;
                    }
                    $rule_days = (int) ((strtotime($end . ' UTC') - strtotime($start . ' UTC')) / DAY_IN_SECONDS) + 1;
                    if ($rule_days > 0 && $offset + $rule_days <= $days) {
                        $flat_rule = $rule;
                        break;
                    }
                }
                if ($flat_rule !== null) {
                    $price = max(0, min(10000000, (int) ($flat_rule['priceCents'] ?? 0)));
                    $rule_days = (int) ((strtotime($flat_rule['endDate'] . ' UTC') - strtotime($flat_rule['startDate'] . ' UTC')) / DAY_IN_SECONDS) + 1;
                    $amount += $price;
                    $breakdown[] = [
                        'date' => $date,
                        'endDate' => (string) $flat_rule['endDate'],
                        'period' => (string) $flat_rule['period'],
                        'priceCents' => $price,
                    ];
                    $offset += $rule_days;
                    continue;
                }
                $price = self::rate_for_date($date, $base_rate, $daily_rules);
                $amount += $price;
                $breakdown[] = ['date' => $date, 'priceCents' => $price];
                $offset++;
            }
            return [min(100000000, $amount), $breakdown];
        }

        $unit_count = (int) ceil($days / $period_days);
        for ($index = 0; $index < $unit_count; $index++) {
            $offset = $index * $period_days;
            $date = gmdate('Y-m-d', strtotime($check_in . ' UTC +' . $offset . ' days'));
            $price = self::rate_for_date($date, $base_rate, $rules);
            $amount += $price;
            $breakdown[] = ['date' => $date, 'priceCents' => $price];
        }
        return [min(100000000, $amount), $breakdown];
    }

    private static function checkout_after_flat_rate_selection($check_in, $check_out, $rules)
    {
        foreach ($rules as $rule) {
            $period = (string) ($rule['period'] ?? 'day');
            if (!in_array($period, ['week', 'month'], true)) {
                continue;
            }
            if ((string) ($rule['startDate'] ?? '') === $check_in && (string) ($rule['endDate'] ?? '') === $check_out) {
                return gmdate('Y-m-d', strtotime($check_out . ' UTC +1 day'));
            }
        }
        return $check_out;
    }

    private static function rental_quote($check_in, $check_out, $rate_unit, $base_rate, $rules, DateTimeZone $timezone)
    {
        if (!self::valid_date($check_in) || !self::valid_date($check_out)
            || $check_in < (new DateTimeImmutable('now', $timezone))->format('Y-m-d')) {
            return new WP_Error('c767_bad_stay_dates', 'Choose valid check-in and check-out dates that are not in the past.', ['status' => 400]);
        }
        $check_out = self::checkout_after_flat_rate_selection($check_in, $check_out, $rules);
        $days = (int) ((strtotime($check_out . ' UTC') - strtotime($check_in . ' UTC')) / DAY_IN_SECONDS);
        if ($days < 1 || $days > 3650) {
            return new WP_Error('c767_bad_rental_length', 'The end date must be after the start date, with a maximum rental period of 10 years.', ['status' => 400]);
        }
        $schedule = self::build_schedule($check_in, '', 0, $timezone, $check_out);
        if (!$schedule) {
            return new WP_Error('c767_bad_stay_dates', 'Choose valid check-in and check-out dates.', ['status' => 400]);
        }
        $period_days = $rate_unit === 'week' ? 7 : ($rate_unit === 'month' ? 30 : ($rate_unit === 'year' ? 365 : 1));
        [$amount, $breakdown] = self::price_rental($check_in, $days, $rate_unit, $base_rate, $rules);
        return [
            'schedule' => $schedule,
            'checkOut' => $check_out,
            'units' => (int) ceil($days / $period_days),
            'amount' => $amount,
            'breakdown' => $breakdown,
        ];
    }

    private static function rental_conflict($listing_id, $check_in, $check_out, $exclude_booking_id = 0)
    {
        $ids = get_posts([
            'post_type' => 'booking',
            'post_status' => 'publish',
            'numberposts' => -1,
            'fields' => 'ids',
            'meta_query' => [
                ['key' => 'listing_id', 'value' => (int) $listing_id, 'compare' => '='],
                ['key' => 'booking_type', 'value' => self::RENTAL_BOOKING_TYPES, 'compare' => 'IN'],
            ],
        ]);

        foreach ($ids as $id) {
            if ((int) $id === (int) $exclude_booking_id) {
                continue;
            }
            $status = (string) get_post_meta($id, 'status', true);
            $hold_expires = (int) get_post_meta($id, 'hold_expires', true);
            if ($status !== 'confirmed' && ($status !== 'pending' || $hold_expires <= time())) {
                continue;
            }
            $schedule = self::notification_schedule($id);
            if ($schedule) {
                $zone = new DateTimeZone($schedule['timezone']);
                $existing_in = wp_date('Y-m-d', $schedule['start'], $zone);
                $existing_out = wp_date('Y-m-d', $schedule['end'], $zone);
            } else {
                $existing_in = (string) get_post_meta($id, 'check_in', true);
                $existing_out = (string) get_post_meta($id, 'check_out', true);
            }
            // Half-open ranges allow a new guest to check in on the prior
            // guest's check-out date, matching hotel/Airbnb conventions.
            if ($check_in < $existing_out && $check_out > $existing_in) {
                return true;
            }
        }
        return false;
    }

    private static function ensure_rental_available($booking_id)
    {
        if (!self::is_rental(self::normalize_booking_type(get_post_meta($booking_id, 'booking_type', true)))) {
            return true;
        }
        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        $check_in = (string) get_post_meta($booking_id, 'check_in', true);
        $check_out = (string) get_post_meta($booking_id, 'check_out', true);
        if (self::rental_conflict($listing_id, $check_in, $check_out, $booking_id)) {
            return new WP_Error('c767_rental_unavailable', 'Those dates are no longer available. Please choose another stay.', ['status' => 409]);
        }
        return true;
    }

    private static function allow_booking_submission($email)
    {
        $key_prefix = 'c767_booking_';
        $secret = wp_salt('nonce');
        $limits = [$key_prefix . hash_hmac('sha256', 'email:' . strtolower($email), $secret) => 8];
        $ip = filter_var($_SERVER['REMOTE_ADDR'] ?? '', FILTER_VALIDATE_IP);
        if ($ip) {
            $limits[$key_prefix . hash_hmac('sha256', 'ip:' . $ip, $secret)] = 60;
        }
        $counts = [];
        foreach ($limits as $key => $limit) {
            $counts[$key] = (int) get_transient($key);
            if ($counts[$key] >= $limit) {
                return new WP_Error('c767_booking_rate_limited', 'Too many booking attempts. Please try again later.', ['status' => 429]);
            }
        }
        foreach ($counts as $key => $count) {
            set_transient($key, $count + 1, HOUR_IN_SECONDS);
        }
        return true;
    }

    /**
     * Public submission — no login required, same reasoning as the review
     * form (submitter is a customer, not necessarily a registered user).
     * Rejects outright if the listing hasn't opted in, so the form can
     * never be reached by guessing a slug even if a client bypassed the
     * frontend's own `data.bookingEnabled` check.
     */
    public static function submit(WP_REST_Request $request)
    {
        $slug = sanitize_title((string) $request->get_param('slug'));
        $listing = get_page_by_path($slug, OBJECT, 'listing');
        if (!$listing || $listing->post_status !== 'publish') {
            return new WP_Error('c767_listing_not_found', 'Listing not found.', ['status' => 404]);
        }
        if (get_post_meta($listing->ID, 'booking_enabled', true) !== '1') {
            return new WP_Error('c767_booking_disabled', 'This listing isn’t accepting booking requests.', ['status' => 400]);
        }

        $name = sanitize_text_field((string) $request->get_param('name'));
        $email = sanitize_email((string) $request->get_param('email'));
        $phone = sanitize_text_field((string) $request->get_param('phone'));
        $booking_type = self::normalize_booking_type(get_post_meta($listing->ID, 'booking_type', true));
        $timezone = self::booking_timezone($listing->ID);
        $rate_unit = self::rate_unit($booking_type, get_post_meta($listing->ID, 'booking_rate_unit', true));
        $preferred_date = sanitize_text_field((string) $request->get_param('preferredDate'));
        $preferred_time = sanitize_text_field((string) $request->get_param('preferredTime'));
        $check_in = sanitize_text_field((string) $request->get_param('checkIn'));
        $check_out = sanitize_text_field((string) $request->get_param('checkOut'));
        $notes = sanitize_textarea_field((string) $request->get_param('notes'));
        $price_unit = C767_REST_Listings::sanitize_booking_price_unit(get_post_meta($listing->ID, 'booking_price_unit', true), $booking_type);
        $rate_cents = $price_unit === 'free' ? 0 : max(0, (int) get_post_meta($listing->ID, 'booking_price_cents', true));
        $rate_rules = $price_unit === 'free' ? [] : self::rate_rules($listing->ID);
        $amount_cents = $rate_cents;
        $rate_breakdown = [];
        $minimum_duration = max(15, min(480, (int) (get_post_meta($listing->ID, 'booking_duration_minutes', true) ?: 30)));
        $maximum_duration = max($minimum_duration, min(
            C767_REST_Listings::MAX_APPOINTMENT_DURATION_MINUTES,
            (int) (get_post_meta($listing->ID, 'booking_max_duration_minutes', true) ?: 120)
        ));
        $duration_minutes = self::is_rental($booking_type)
            ? $minimum_duration
            : filter_var($request->get_param('durationMinutes') ?? $minimum_duration, FILTER_VALIDATE_INT, [
                'options' => ['min_range' => $minimum_duration, 'max_range' => $maximum_duration],
            ]);

        if ($name === '' || !is_email($email) || $phone === '' || $notes === '') {
            return new WP_Error(
                'c767_missing_fields',
                'Name, email, phone, and booking details are required.',
                ['status' => 400]
            );
        }

        $units = 0;
        if (self::is_rental($booking_type)) {
            $quote = self::rental_quote($check_in, $check_out, $rate_unit, $rate_cents, $rate_rules, $timezone);
            if (is_wp_error($quote)) {
                return $quote;
            }
            $check_out = $quote['checkOut'];
            if (self::rental_conflict($listing->ID, $check_in, $check_out)) {
                return new WP_Error('c767_rental_unavailable', 'Those dates are already booked. Please choose another stay.', ['status' => 409]);
            }
            $amount_cents = $quote['amount'];
            $rate_breakdown = $quote['breakdown'];
            $units = $quote['units'];
            $preferred_date = $check_in;
            $preferred_time = '';
            $schedule = $quote['schedule'];
        } elseif ($preferred_date === '' || $preferred_time === '') {
            return new WP_Error('c767_missing_fields', 'Choose a preferred date and time.', ['status' => 400]);
        } else {
            if ($duration_minutes === false ||
                ($duration_minutes !== $maximum_duration && ($duration_minutes - $minimum_duration) % 15 !== 0)) {
                return new WP_Error('c767_bad_meeting_duration', 'Choose an available meeting length in 15-minute increments or the listed maximum.', ['status' => 400]);
            }
            $schedule = self::build_schedule($preferred_date, $preferred_time, $duration_minutes, $timezone);
            if (!$schedule || $schedule['start'] <= time()) {
                return new WP_Error('c767_bad_appointment_date', 'Choose a valid future date and time in the listing’s time zone.', ['status' => 400]);
            }
            $date_rate_cents = self::rate_for_date($preferred_date, $rate_cents, $rate_rules);
            $amount_cents = self::appointment_amount($date_rate_cents, $price_unit, $duration_minutes);
            $rate_breakdown = [[
                'date' => $preferred_date,
                'priceCents' => $amount_cents,
                'baseRateCents' => $date_rate_cents,
                'priceUnit' => $price_unit,
                'durationMinutes' => $duration_minutes,
            ]];
        }

        // The browser shows a live quote before submission. The server remains
        // authoritative, but refusing a mismatched quote prevents a stale
        // plugin or rate rule from silently creating a payment for the wrong
        // amount. The visitor can refresh and review the current price.
        $quoted_amount = $request->get_param('quotedAmountCents');
        if ($quoted_amount !== null && max(0, (int) $quoted_amount) !== $amount_cents) {
            return new WP_Error(
                'c767_booking_price_changed',
                'The booking price changed before checkout. Refresh the page and review the updated total before paying.',
                ['status' => 409]
            );
        }

        $terms_accepted = rest_sanitize_boolean($request->get_param('termsAccepted'));
        if ($amount_cents > 0 && !$terms_accepted) {
            return new WP_Error(
                'c767_paid_terms_required',
                'You must accept the Paid Booking Terms before continuing.',
                ['status' => 400]
            );
        }
        $owner_payout_method = (string) get_post_meta($listing->ID, '_booking_payout_method', true);
        if ($amount_cents > 0 && !in_array($owner_payout_method, ['bank', 'digital'], true)) {
            return new WP_Error(
                'c767_owner_payout_unavailable',
                'This business must finish its payout setup before accepting paid bookings.',
                ['status' => 409]
            );
        }

        $client_listing_reference = self::client_listing_reference($request, $listing->ID);
        if (is_wp_error($client_listing_reference)) {
            return $client_listing_reference;
        }
        $customer = C767_REST_Auth::user_from_request($request);
        $within_limit = self::allow_booking_submission($email);
        if (is_wp_error($within_limit)) {
            return $within_limit;
        }

        $booking_id = wp_insert_post([
            'post_type' => 'booking',
            'post_status' => 'publish', // internal CPT, not public-facing — see class-post-types.php
            'post_title' => sprintf('%s — %s', $name, $listing->post_title),
        ], true);
        if (is_wp_error($booking_id)) {
            return new WP_Error('c767_booking_failed', $booking_id->get_error_message(), ['status' => 400]);
        }

        $platform_fee_amount_cents = $amount_cents > 0
            ? (int) round($amount_cents * self::PLATFORM_FEE_PERCENT / 100)
            : 0;
        $owner_payout_amount_cents = $amount_cents - $platform_fee_amount_cents;
        $meta = [
            'listing_id' => $listing->ID,
            'name' => $name,
            'email' => $email,
            'phone' => $phone,
            'preferred_date' => $preferred_date,
            'preferred_time' => $preferred_time,
            'notes' => $notes,
            'booking_type' => $booking_type,
            'check_in' => $check_in,
            'check_out' => $check_out,
            'nights' => $rate_unit === 'night' ? $units : 0,
            'units' => $units,
            'rate_unit' => $rate_unit,
            'rate_cents' => $rate_cents,
            'rate_breakdown' => wp_json_encode($rate_breakdown),
            'status' => 'pending',
            'amount_cents' => $amount_cents,
            'duration_minutes' => $duration_minutes,
            'price_unit' => $price_unit,
            'payment_status' => $amount_cents > 0 ? 'unpaid' : 'not_required',
            self::SCHEDULE_META_KEY => $schedule,
            'paid_terms_accepted' => $amount_cents > 0 ? '1' : '0',
            'paid_terms_version' => $amount_cents > 0 ? self::PAID_TERMS_VERSION : '',
            'paid_terms_accepted_at' => $amount_cents > 0 ? current_time('mysql', true) : '',
            'platform_fee_percent' => $amount_cents > 0 ? self::PLATFORM_FEE_PERCENT : 0,
            'platform_fee_amount_cents' => $platform_fee_amount_cents,
            'owner_payout_method' => $amount_cents > 0 ? $owner_payout_method : '',
            'owner_payout_amount_cents' => $owner_payout_amount_cents,
            'owner_payout_status' => $amount_cents > 0 ? 'awaiting_payment' : 'not_required',
            // Possession of this high-entropy token is required for every
            // public payment/confirmation call, so guessing a numeric booking
            // ID can never reveal a private meeting URL.
            'access_token' => wp_generate_password(40, false, false),
        ];
        if ($client_listing_reference !== null) {
            $meta[self::CLIENT_LISTING_META_KEY] = $client_listing_reference;
        }
        if (!is_wp_error($customer) && strcasecmp($customer->user_email, $email) === 0) {
            $meta[self::CUSTOMER_META_KEY] = (int) $customer->ID;
        }
        foreach ($meta as $key => $value) {
            update_post_meta($booking_id, $key, $value);
        }

        if (class_exists('C767_Booking_Notifications')) {
            C767_Booking_Notifications::save_initial($booking_id, $request->get_param('notificationPreferences'));
        }
        if ($amount_cents <= 0) {
            do_action('c767_booking_submitted', $booking_id, $listing->ID);
        }
        do_action('c767_booking_event', $booking_id, 'requested');
        if ($amount_cents > 0) {
            do_action('c767_booking_event', $booking_id, 'awaiting_payment');
        }

        return rest_ensure_response(array_merge(self::schedule_fields($schedule), [
            'id' => $booking_id,
            'bookingId' => $booking_id,
            'status' => 'pending',
            'customerProfileShared' => $client_listing_reference !== null && self::shared_client_listing($booking_id) !== null,
            'paymentRequired' => $amount_cents > 0,
            'amountCents' => $amount_cents,
            'platformFeePercent' => $amount_cents > 0 ? self::PLATFORM_FEE_PERCENT : 0,
            'platformFeeAmountCents' => $platform_fee_amount_cents,
            'ownerPayoutAmountCents' => $owner_payout_amount_cents,
            'termsVersion' => $amount_cents > 0 ? self::PAID_TERMS_VERSION : '',
            'durationMinutes' => $duration_minutes,
            'priceUnit' => $price_unit,
            'bookingType' => $booking_type,
            'location' => self::listing_location($listing->ID),
            'rateUnit' => $rate_unit,
            'units' => $units,
            'checkIn' => $check_in,
            'checkOut' => $check_out,
            'nights' => $rate_unit === 'night' ? $units : 0,
            'accessToken' => $meta['access_token'],
            'message' => $amount_cents > 0
                ? (self::is_rental($booking_type) ? 'Your rental is reserved pending payment.' : "Your {$booking_type} is reserved pending payment.")
                : 'Your booking request was sent — the business will reach out to confirm.',
        ]));
    }

    private static function public_booking(WP_REST_Request $request)
    {
        $booking_id = (int) $request->get_param('id');
        $booking = get_post($booking_id);
        if (!$booking || $booking->post_type !== 'booking' || $booking->post_status !== 'publish') {
            return new WP_Error('c767_booking_not_found', 'Booking not found.', ['status' => 404]);
        }
        $provided = (string) $request->get_param('accessToken');
        $expected = (string) get_post_meta($booking_id, 'access_token', true);
        if ($provided === '' || $expected === '' || !hash_equals($expected, $provided)) {
            return new WP_Error('c767_booking_forbidden', 'Invalid booking access token.', ['status' => 403]);
        }
        return $booking;
    }

    private static function ensure_paid_terms_accepted($booking)
    {
        if ((int) get_post_meta($booking->ID, 'amount_cents', true) <= 0) {
            return true;
        }
        if (get_post_meta($booking->ID, 'paid_terms_accepted', true) !== '1') {
            return new WP_Error(
                'c767_paid_terms_required',
                'Paid Booking Terms must be accepted before payment can begin.',
                ['status' => 400]
            );
        }
        return true;
    }

    private static function meeting_url($booking_id)
    {
        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        return (string) get_post_meta($listing_id, 'booking_meeting_url', true);
    }

    private static function listing_location($listing_id)
    {
        return sanitize_text_field((string) get_post_meta($listing_id, 'location_display', true));
    }

    private static function meeting_instructions($booking_id)
    {
        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        return (string) get_post_meta($listing_id, 'booking_meeting_instructions', true);
    }

    private static function mark_paid($booking_id, $processor_reference)
    {
        $previous_payment_status = (string) get_post_meta($booking_id, 'payment_status', true);
        if ($previous_payment_status !== 'paid' && !update_post_meta($booking_id, 'payment_status', 'paid', $previous_payment_status)) {
            wp_cache_delete($booking_id, 'post_meta');
            if (get_post_meta($booking_id, 'payment_status', true) !== 'paid') {
                return new WP_Error('c767_payment_record_failed', 'The verified payment could not be recorded. Please retry.', ['status' => 503]);
            }
        }

        // Replayed confirmations must never move an older payment into this month.
        if ($previous_payment_status !== 'paid' && $processor_reference !== '') {
            add_post_meta($booking_id, '_c767_booking_paid_at', time(), true);
        }
        if ($processor_reference !== '' && get_post_meta($booking_id, 'payment_reference', true) === '') {
            add_post_meta($booking_id, 'payment_reference', sanitize_text_field($processor_reference), true);
        }
        $confirmed = self::booking_status($booking_id) === 'pending'
            && self::change_booking_status($booking_id, 'pending', 'confirmed');
        $status = self::booking_status($booking_id);
        $payout_status = (string) get_post_meta($booking_id, 'owner_payout_status', true);
        if ($status !== 'pending' && ($payout_status === '' || $payout_status === 'awaiting_payment')) {
            $payout = in_array($status, ['confirmed', 'completed'], true) ? 'pending' : 'awaiting_review';
            update_post_meta($booking_id, 'owner_payout_status', $payout, $payout_status);
        }

        // The queue deduplicates these events. Replaying them after verified
        // payment repairs a request that stopped between settlement and enqueue.
        do_action('c767_booking_event', $booking_id, 'payment_received');
        if ($confirmed) {
            self::notify_confirmed($booking_id);
        } elseif ($status === 'confirmed') {
            do_action('c767_booking_event', $booking_id, 'confirmed');
        }
        return self::payment_response($booking_id);
    }

    private static function payment_response($booking_id)
    {
        $status = self::booking_status($booking_id);
        return array_merge(self::schedule_fields(self::notification_schedule($booking_id)), [
            'status' => 'paid',
            'bookingStatus' => $status,
            'bookingId' => $booking_id,
            'location' => self::listing_location((int) get_post_meta($booking_id, 'listing_id', true)),
            'meetingUrl' => $status === 'confirmed' ? self::meeting_url($booking_id) : '',
            'meetingInstructions' => $status === 'confirmed' ? self::meeting_instructions($booking_id) : '',
        ]);
    }

    private static function ensure_booking_payable($booking_id)
    {
        if (self::booking_status($booking_id) !== 'pending' || get_post_meta($booking_id, 'payment_status', true) === 'paid') {
            return new WP_Error('c767_booking_not_payable', 'This booking does not have an active payment request.', ['status' => 409]);
        }
        return self::ensure_rental_available($booking_id);
    }

    public static function create_checkout(WP_REST_Request $request)
    {
        $booking = self::public_booking($request);
        if (is_wp_error($booking)) {
            return $booking;
        }
        $amount_cents = (int) get_post_meta($booking->ID, 'amount_cents', true);
        if ($amount_cents <= 0) {
            return new WP_Error('c767_booking_free', 'This booking does not require payment.', ['status' => 400]);
        }
        $terms = self::ensure_paid_terms_accepted($booking);
        if (is_wp_error($terms)) {
            return $terms;
        }
        $available = self::ensure_booking_payable($booking->ID);
        if (is_wp_error($available)) {
            return $available;
        }

        $existing_id = (string) get_post_meta($booking->ID, 'stripe_payment_intent', true);
        if ($existing_id) {
            $existing = C767_Stripe_Checkout::stripe_get('/payment_intents/' . $existing_id);
            if (!is_wp_error($existing) && in_array($existing['status'] ?? '', ['requires_payment_method', 'requires_confirmation', 'requires_action'], true)) {
                update_post_meta($booking->ID, 'hold_expires', time() + (30 * MINUTE_IN_SECONDS));
                return rest_ensure_response(['bookingId' => $booking->ID, 'clientSecret' => $existing['client_secret']]);
            }
        }

        $intent = C767_Stripe_Checkout::stripe_request('/payment_intents', [
            'amount' => $amount_cents,
            'currency' => 'usd',
            'metadata' => ['booking_id' => $booking->ID, 'listing_id' => get_post_meta($booking->ID, 'listing_id', true)],
            'receipt_email' => get_post_meta($booking->ID, 'email', true) ?: null,
            'payment_method_types' => ['card'],
        ]);
        if (is_wp_error($intent)) {
            return $intent;
        }
        update_post_meta($booking->ID, 'stripe_payment_intent', $intent['id']);
        update_post_meta($booking->ID, 'hold_expires', time() + (30 * MINUTE_IN_SECONDS));
        return rest_ensure_response(['bookingId' => $booking->ID, 'clientSecret' => $intent['client_secret']]);
    }

    public static function confirm_checkout(WP_REST_Request $request)
    {
        $booking = self::public_booking($request);
        if (is_wp_error($booking)) {
            return $booking;
        }
        if (get_post_meta($booking->ID, 'payment_status', true) === 'paid') {
            return rest_ensure_response(self::mark_paid($booking->ID, ''));
        }
        $intent_id = (string) get_post_meta($booking->ID, 'stripe_payment_intent', true);
        if ($intent_id === '') {
            return new WP_Error('c767_no_payment_intent', 'This booking has no associated payment.', ['status' => 400]);
        }
        $intent = C767_Stripe_Checkout::stripe_get('/payment_intents/' . $intent_id);
        if (is_wp_error($intent)) {
            return $intent;
        }
        if (($intent['status'] ?? '') === 'succeeded') {
            return rest_ensure_response(self::mark_paid($booking->ID, $intent_id));
        }
        return rest_ensure_response(['status' => $intent['status'] ?? 'unknown', 'bookingId' => $booking->ID]);
    }

    public static function create_paypal_checkout(WP_REST_Request $request)
    {
        $booking = self::public_booking($request);
        if (is_wp_error($booking)) {
            return $booking;
        }
        $amount_cents = (int) get_post_meta($booking->ID, 'amount_cents', true);
        if ($amount_cents <= 0) {
            return new WP_Error('c767_booking_free', 'This booking does not require payment.', ['status' => 400]);
        }
        $terms = self::ensure_paid_terms_accepted($booking);
        if (is_wp_error($terms)) {
            return $terms;
        }
        $available = self::ensure_booking_payable($booking->ID);
        if (is_wp_error($available)) {
            return $available;
        }
        $token = C767_PayPal_Checkout::access_token();
        if (is_wp_error($token)) {
            return $token;
        }
        $paypal_order = C767_PayPal_Checkout::paypal_request('POST', '/v2/checkout/orders', $token, [
            'intent' => 'CAPTURE',
            'purchase_units' => [[
                'reference_id' => (string) $booking->ID,
                'amount' => ['currency_code' => 'USD', 'value' => number_format($amount_cents / 100, 2, '.', '')],
            ]],
        ]);
        if (is_wp_error($paypal_order)) {
            return $paypal_order;
        }
        update_post_meta($booking->ID, 'paypal_order_id', $paypal_order['id']);
        update_post_meta($booking->ID, 'hold_expires', time() + (30 * MINUTE_IN_SECONDS));
        return rest_ensure_response(['bookingId' => $booking->ID, 'paypalOrderId' => $paypal_order['id']]);
    }

    public static function confirm_paypal_checkout(WP_REST_Request $request)
    {
        $booking = self::public_booking($request);
        if (is_wp_error($booking)) {
            return $booking;
        }
        if (get_post_meta($booking->ID, 'payment_status', true) === 'paid') {
            return rest_ensure_response(self::mark_paid($booking->ID, ''));
        }
        $paypal_order_id = (string) get_post_meta($booking->ID, 'paypal_order_id', true);
        if ($paypal_order_id === '') {
            return new WP_Error('c767_no_paypal_order', 'This booking has no associated PayPal order.', ['status' => 400]);
        }
        $token = C767_PayPal_Checkout::access_token();
        if (is_wp_error($token)) {
            return $token;
        }
        $capture = C767_PayPal_Checkout::paypal_request('POST', '/v2/checkout/orders/' . $paypal_order_id . '/capture', $token);
        if (is_wp_error($capture)) {
            return $capture;
        }
        if (($capture['status'] ?? '') === 'COMPLETED') {
            return rest_ensure_response(self::mark_paid($booking->ID, $paypal_order_id));
        }
        return rest_ensure_response(['status' => strtolower($capture['status'] ?? 'unknown'), 'bookingId' => $booking->ID]);
    }

    private static function booking_status($booking_id)
    {
        return (string) (get_post_meta($booking_id, 'status', true) ?: 'pending');
    }

    private static function change_booking_status($booking_id, $previous, $status)
    {
        if (get_post_meta($booking_id, 'status', true) === '' && $previous === 'pending') {
            return (bool) add_post_meta($booking_id, 'status', $status, true);
        }
        if (!update_post_meta($booking_id, 'status', $status, $previous)) {
            wp_cache_delete($booking_id, 'post_meta');
            return false;
        }
        return true;
    }

    private static function notify_confirmed($booking_id)
    {
        do_action('c767_booking_confirmed', $booking_id);
        do_action('c767_booking_event', $booking_id, 'confirmed');
    }

    private static function private_response($payload)
    {
        $response = rest_ensure_response($payload);
        $response->header('Cache-Control', 'no-store');
        return $response;
    }

    private static function schedule_fields($schedule)
    {
        return [
            'startUtc' => $schedule ? gmdate('Y-m-d\TH:i:s\Z', $schedule['start']) : null,
            'endUtc' => $schedule ? gmdate('Y-m-d\TH:i:s\Z', $schedule['end']) : null,
            'timezone' => $schedule['timezone'] ?? null,
            'allDay' => $schedule['allDay'] ?? false,
        ];
    }

    private static function can_cancel($booking_id, $status, $schedule)
    {
        return !self::is_archived($booking_id)
            && in_array($status, ['pending', 'confirmed'], true)
            && (!$schedule || $schedule['start'] > time())
            && (int) get_post_meta($booking_id, 'amount_cents', true) <= 0
            && get_post_meta($booking_id, 'payment_status', true) !== 'paid';
    }

    private static function can_reschedule($booking_id, $status, $schedule)
    {
        return !self::is_archived($booking_id)
            && $status === 'confirmed'
            && $schedule && $schedule['start'] > time();
    }

    private static function customer_booking_fields($booking)
    {
        $id = $booking->ID;
        $listing_id = (int) get_post_meta($id, 'listing_id', true);
        $listing = $listing_id ? get_post($listing_id) : null;
        $schedule = self::notification_schedule($id);
        $status = self::booking_status($id);
        $payment_status = (string) (get_post_meta($id, 'payment_status', true) ?: 'not_required');
        $can_join = $status === 'confirmed' && ((int) get_post_meta($id, 'amount_cents', true) <= 0 || $payment_status === 'paid');
        return array_merge(self::schedule_fields($schedule), [
            'id' => $id,
            'listingId' => $listing_id,
            'listingTitle' => $listing->post_title ?? '',
            'listingSlug' => $listing->post_name ?? '',
            'location' => self::listing_location($listing_id),
            'status' => $status,
            'paymentStatus' => $payment_status,
            'bookingType' => self::normalize_booking_type(get_post_meta($id, 'booking_type', true)),
            'preferredDate' => (string) get_post_meta($id, 'preferred_date', true),
            'preferredTime' => (string) get_post_meta($id, 'preferred_time', true),
            'checkIn' => (string) get_post_meta($id, 'check_in', true),
            'checkOut' => (string) get_post_meta($id, 'check_out', true),
            'archived' => self::is_archived($id),
            'name' => (string) get_post_meta($id, 'name', true),
            'email' => (string) get_post_meta($id, 'email', true),
            'emailVerified' => get_post_meta($id, self::EMAIL_VERIFIED_META_KEY, true) === '1',
            'hasAccount' => (int) get_post_meta($id, self::CUSTOMER_META_KEY, true) > 0,
            'meetingUrl' => $can_join ? self::meeting_url($id) : '',
            'meetingInstructions' => $can_join ? self::meeting_instructions($id) : '',
            'canCancel' => self::can_cancel($id, $status, $schedule),
        ]);
    }

    public static function customer_bookings(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        $bookings = get_posts([
            'post_type' => 'booking',
            'post_status' => 'publish',
            'numberposts' => 100,
            'orderby' => 'date',
            'order' => 'DESC',
            'meta_key' => self::CUSTOMER_META_KEY,
            'meta_value' => $user->ID,
        ]);
        return self::private_response(['bookings' => array_map([__CLASS__, 'customer_booking_fields'], $bookings)]);
    }

    public static function manage_booking(WP_REST_Request $request)
    {
        $booking = self::notification_access($request, 'customer');
        return is_wp_error($booking) ? $booking : self::private_response(self::customer_booking_fields($booking));
    }

    public static function cancel_booking(WP_REST_Request $request)
    {
        $booking = self::notification_access($request, 'owner');
        if (is_wp_error($booking)) {
            $booking = self::notification_access($request, 'customer');
        }
        if (is_wp_error($booking)) {
            return $booking;
        }
        $id = $booking->ID;
        $status = self::booking_status($id);
        if ($status === 'canceled') {
            return self::private_response(['id' => $id, 'status' => $status]);
        }
        if (!self::can_cancel($id, $status, self::notification_schedule($id))) {
            return new WP_Error('c767_booking_cannot_cancel', 'This booking cannot be canceled online. Contact Connect767 for help with paid bookings.', ['status' => 409]);
        }
        if (!self::change_booking_status($id, $status, 'canceled')) {
            return new WP_Error('c767_booking_changed', 'The booking changed. Refresh before trying again.', ['status' => 409]);
        }
        do_action('c767_booking_event', $id, 'canceled');
        return self::private_response(['id' => $id, 'status' => 'canceled']);
    }

    public static function reschedule_booking(WP_REST_Request $request)
    {
        $booking = self::notification_access($request, 'owner');
        if (is_wp_error($booking)) {
            return $booking;
        }
        $id = $booking->ID;
        $previous_schedule = self::notification_schedule($id);
        if (!self::can_reschedule($id, self::booking_status($id), $previous_schedule)) {
            return new WP_Error('c767_booking_cannot_reschedule', 'Only upcoming confirmed bookings can be rescheduled.', ['status' => 409]);
        }

        $timezone = new DateTimeZone($previous_schedule['timezone']);
        $listing_id = (int) get_post_meta($id, 'listing_id', true);
        $base_rate = (int) get_post_meta($id, 'rate_cents', true);
        $rules = self::rate_rules($listing_id);
        if ($previous_schedule['allDay']) {
            $check_in = sanitize_text_field((string) $request->get_param('checkIn'));
            $check_out = sanitize_text_field((string) $request->get_param('checkOut'));
            $type = self::normalize_booking_type(get_post_meta($id, 'booking_type', true));
            $rate_unit = self::rate_unit($type, get_post_meta($id, 'rate_unit', true));
            $quote = self::rental_quote($check_in, $check_out, $rate_unit, $base_rate, $rules, $timezone);
            if (is_wp_error($quote)) {
                return $quote;
            }
            $schedule = $quote['schedule'];
            $amount = $quote['amount'];
            $breakdown = $quote['breakdown'];
            $updates = [
                'preferred_date' => $check_in,
                'check_in' => $check_in,
                'check_out' => $quote['checkOut'],
                'units' => $quote['units'],
                'nights' => $rate_unit === 'night' ? $quote['units'] : 0,
            ];
            if (self::rental_conflict($listing_id, $check_in, $quote['checkOut'], $id)) {
                return new WP_Error('c767_rental_unavailable', 'Those dates are already booked. Choose another stay.', ['status' => 409]);
            }
        } else {
            $date = sanitize_text_field((string) $request->get_param('preferredDate'));
            $time = sanitize_text_field((string) $request->get_param('preferredTime'));
            $duration = (int) (get_post_meta($id, 'duration_minutes', true) ?: 30);
            $schedule = self::build_schedule($date, $time, $duration, $timezone);
            if (!$schedule || $schedule['start'] <= time()) {
                return new WP_Error('c767_bad_appointment_date', 'Choose a valid future date and time in the listing’s time zone.', ['status' => 400]);
            }
            $price_unit = C767_REST_Listings::sanitize_booking_price_unit(get_post_meta($id, 'price_unit', true));
            $date_rate = $price_unit === 'free' ? 0 : self::rate_for_date($date, $base_rate, $rules);
            $amount = self::appointment_amount($date_rate, $price_unit, $duration);
            $breakdown = [[
                'date' => $date,
                'priceCents' => $amount,
                'baseRateCents' => $date_rate,
                'priceUnit' => $price_unit,
                'durationMinutes' => $duration,
            ]];
            $updates = ['preferred_date' => $date, 'preferred_time' => $time];
        }
        if ($schedule === $previous_schedule) {
            return self::private_response(self::customer_booking_fields($booking));
        }
        if ($amount !== (int) get_post_meta($id, 'amount_cents', true)) {
            return new WP_Error('c767_reschedule_changes_price', 'Choose dates with the same total as the original booking.', ['status' => 409]);
        }

        $previously_stored = get_post_meta($id, self::SCHEDULE_META_KEY, true);
        $changed = is_array($previously_stored)
            ? $previously_stored === $previous_schedule && update_post_meta($id, self::SCHEDULE_META_KEY, $schedule, $previous_schedule)
            : add_post_meta($id, self::SCHEDULE_META_KEY, $schedule, true);
        if (!$changed) {
            return new WP_Error('c767_booking_changed', 'The booking changed. Refresh before trying again.', ['status' => 409]);
        }
        $updates['rate_breakdown'] = wp_json_encode($breakdown);
        foreach ($updates as $key => $value) {
            update_post_meta($id, $key, $value);
        }
        do_action('c767_booking_event', $id, 'rescheduled');
        return self::private_response(self::customer_booking_fields($booking));
    }

    /**
     * Every booking request across every listing the current user owns —
     * powers a "Booking requests" section in DashboardPage.jsx, the same
     * shape/spirit as listings/mine.
     */
    public static function mine(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $owned_listing_ids = get_posts([
            'post_type' => 'listing',
            'post_status' => 'any',
            'author' => $user->ID,
            'numberposts' => -1,
            'fields' => 'ids',
        ]);
        if (empty($owned_listing_ids)) {
            return rest_ensure_response([]);
        }

        $bookings = get_posts([
            'post_type' => 'booking',
            'post_status' => 'publish',
            'numberposts' => -1,
            'orderby' => 'date',
            'order' => 'DESC',
            'meta_query' => [
                ['key' => 'listing_id', 'value' => $owned_listing_ids, 'compare' => 'IN'],
            ],
        ]);

        $results = array_map(function ($post) {
            $listing_id = (int) get_post_meta($post->ID, 'listing_id', true);
            $listing = get_post($listing_id);
            $status = self::booking_status($post->ID);
            $archived = self::is_archived($post->ID);
            $schedule = self::notification_schedule($post->ID);
            $ended = in_array($status, ['confirmed', 'completed'], true) && self::scheduled_end_has_passed($post->ID);
            return array_merge(self::schedule_fields($schedule), [
                'id' => $post->ID,
                'listingId' => $listing_id,
                'listingTitle' => $listing ? $listing->post_title : '',
                'listingSlug' => $listing ? $listing->post_name : '',
                'location' => self::listing_location($listing_id),
                'name' => get_post_meta($post->ID, 'name', true),
                'email' => get_post_meta($post->ID, 'email', true),
                'phone' => get_post_meta($post->ID, 'phone', true),
                'preferredDate' => get_post_meta($post->ID, 'preferred_date', true),
                'preferredTime' => get_post_meta($post->ID, 'preferred_time', true),
                'notes' => get_post_meta($post->ID, 'notes', true),
                'bookingType' => self::normalize_booking_type(get_post_meta($post->ID, 'booking_type', true)),
                'checkIn' => get_post_meta($post->ID, 'check_in', true),
                'checkOut' => get_post_meta($post->ID, 'check_out', true),
                'nights' => (int) get_post_meta($post->ID, 'nights', true),
                'units' => (int) (get_post_meta($post->ID, 'units', true) ?: get_post_meta($post->ID, 'nights', true)),
                'rateUnit' => (string) (get_post_meta($post->ID, 'rate_unit', true) ?: 'night'),
                'rateCents' => (int) get_post_meta($post->ID, 'rate_cents', true),
                'status' => $status,
                'archived' => $archived,
                'canArchive' => !$archived && $ended,
                'canReschedule' => self::can_reschedule($post->ID, $status, $schedule),
                'canCancel' => self::can_cancel($post->ID, $status, $schedule),
                'canComplete' => !$archived && $status === 'confirmed' && $ended,
                'paymentStatus' => get_post_meta($post->ID, 'payment_status', true) ?: 'not_required',
                'amountCents' => (int) get_post_meta($post->ID, 'amount_cents', true),
                'platformFeePercent' => (int) get_post_meta($post->ID, 'platform_fee_percent', true),
                'platformFeeAmountCents' => (int) get_post_meta($post->ID, 'platform_fee_amount_cents', true),
                'ownerPayoutAmountCents' => (int) get_post_meta($post->ID, 'owner_payout_amount_cents', true),
                'ownerPayoutStatus' => (string) (get_post_meta($post->ID, 'owner_payout_status', true) ?: 'not_required'),
                'durationMinutes' => (int) (get_post_meta($post->ID, 'duration_minutes', true) ?: 30),
                'meetingUrl' => self::meeting_url($post->ID),
                'meetingInstructions' => self::meeting_instructions($post->ID),
                'submittedAt' => $post->post_date,
            ]);
        }, $bookings);

        return rest_ensure_response($results);
    }

    /**
     * Listing-owner cash-out request. Money has already settled into the
     * Connect767 processor account; this moves the owner's 90% share into
     * the payout queue without ever exposing private payout details here.
     */
    public static function request_cashout(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $booking_id = (int) $request->get_param('id');
        $booking = get_post($booking_id);
        if (!$booking || $booking->post_type !== 'booking') {
            return new WP_Error('c767_booking_not_found', 'Booking not found.', ['status' => 404]);
        }

        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        $listing = get_post($listing_id);
        if (!$listing || (int) $listing->post_author !== (int) $user->ID) {
            return new WP_Error('c767_not_owner', 'This payout is not connected to one of your listings.', ['status' => 403]);
        }
        if (get_post_meta($booking_id, 'payment_status', true) !== 'paid') {
            return new WP_Error('c767_cashout_unpaid', 'Cash out becomes available after the customer payment succeeds.', ['status' => 409]);
        }
        if (!in_array(self::booking_status($booking_id), ['confirmed', 'completed'], true)) {
            return new WP_Error('c767_cashout_unavailable', 'This payment needs to be reviewed before it can be paid out.', ['status' => 409]);
        }

        $payout_amount = (int) get_post_meta($booking_id, 'owner_payout_amount_cents', true);
        if ($payout_amount <= 0) {
            return new WP_Error('c767_cashout_empty', 'This booking has no owner payout available.', ['status' => 409]);
        }
        $status = (string) get_post_meta($booking_id, 'owner_payout_status', true);
        if (in_array($status, ['requested', 'processing', 'paid'], true)) {
            return rest_ensure_response([
                'bookingId' => $booking_id,
                'ownerPayoutStatus' => $status,
                'ownerPayoutAmountCents' => $payout_amount,
            ]);
        }

        $method = (string) get_post_meta($listing_id, '_booking_payout_method', true);
        if (!in_array($method, ['bank', 'digital'], true)) {
            return new WP_Error('c767_cashout_destination', 'Update this listing with a valid payout destination before cashing out.', ['status' => 409]);
        }

        update_post_meta($booking_id, 'owner_payout_status', 'requested');
        update_post_meta($booking_id, 'owner_payout_requested_at', current_time('mysql', true));
        update_post_meta($booking_id, 'owner_payout_method', $method);
        do_action('c767_booking_cashout_requested', $booking_id, $listing_id, $user->ID);

        return rest_ensure_response([
            'bookingId' => $booking_id,
            'ownerPayoutStatus' => 'requested',
            'ownerPayoutAmountCents' => $payout_amount,
            'message' => 'Cash-out request received. Connect767 will verify the destination and process the payout.',
        ]);
    }

    /** Owner marks a request confirmed/declined after contacting the customer themselves. */
    public static function set_status(WP_REST_Request $request)
    {
        $booking = self::notification_access($request, 'owner');
        if (is_wp_error($booking)) {
            return $booking;
        }
        $booking_id = $booking->ID;

        $status = sanitize_key((string) $request->get_param('status'));
        if (!in_array($status, ['pending', 'confirmed', 'declined', 'completed'], true)) {
            return new WP_Error('c767_bad_status', 'Status must be pending, confirmed, declined, or completed.', ['status' => 400]);
        }
        $previous = self::booking_status($booking_id);
        if ($previous !== $status && ($status === 'completed'
            ? $previous !== 'confirmed' || self::is_archived($booking_id) || !self::scheduled_end_has_passed($booking_id)
            : $previous !== 'pending')) {
            return new WP_Error('c767_bad_status_transition', 'That change is unavailable for this booking.', ['status' => 409]);
        }
        if ($status === 'declined' && $previous !== $status && (int) get_post_meta($booking_id, 'hold_expires', true) > time()) {
            return new WP_Error('c767_booking_checkout_active', 'Wait for this customer’s active checkout to finish before declining.', ['status' => 409]);
        }

        if (
            $status === 'confirmed' &&
            (int) get_post_meta($booking_id, 'amount_cents', true) > 0 &&
            get_post_meta($booking_id, 'payment_status', true) !== 'paid'
        ) {
            return new WP_Error('c767_booking_unpaid', 'A paid booking cannot be confirmed until payment succeeds.', ['status' => 400]);
        }

        if ($status === 'confirmed') {
            $available = self::ensure_rental_available($booking_id);
            if (is_wp_error($available)) {
                return $available;
            }
        }

        if ($previous !== $status) {
            if (!self::change_booking_status($booking_id, $previous, $status)) {
                return new WP_Error('c767_booking_changed', 'The booking changed. Refresh before trying again.', ['status' => 409]);
            }
            if ($status === 'confirmed') {
                self::notify_confirmed($booking_id);
            } else {
                do_action('c767_booking_event', $booking_id, $status === 'declined' ? 'rejected' : 'completed');
            }
        }

        return rest_ensure_response([
            'id' => $booking_id,
            'status' => $status,
            'meetingUrl' => $status === 'confirmed' ? self::meeting_url($booking_id) : '',
            'meetingInstructions' => $status === 'confirmed' ? self::meeting_instructions($booking_id) : '',
        ]);
    }

    /**
     * Keep completed bookings in the owner's history without changing their
     * status or removing details needed for payments and payouts.
     */
    public static function set_archived(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $booking_id = (int) ($request->get_url_params()['id'] ?? 0);
        $booking = get_post($booking_id);
        if (!$booking || $booking->post_type !== 'booking' || $booking->post_status !== 'publish') {
            return new WP_Error('c767_booking_not_found', 'Booking not found.', ['status' => 404]);
        }

        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        $listing = $listing_id ? get_post($listing_id) : null;
        if (!$listing || $listing->post_type !== 'listing' || (int) $listing->post_author !== (int) $user->ID) {
            return new WP_Error('c767_not_owner', 'This booking isn’t on one of your listings.', ['status' => 403]);
        }

        $archived = $request->get_json_params()['archived'] ?? null;
        if (!is_bool($archived)) {
            return new WP_Error('c767_bad_booking_archive', 'The archived field must be true or false.', ['status' => 400]);
        }

        $was_archived = self::is_archived($booking_id);
        $status = get_post_meta($booking_id, 'status', true);
        $eligible = in_array($status, ['confirmed', 'completed'], true) && self::scheduled_end_has_passed($booking_id);
        if ($archived && !$was_archived && !$eligible) {
            return new WP_Error('c767_booking_archive_unavailable', 'Only confirmed bookings whose scheduled time has passed can be archived.', ['status' => 409]);
        }

        if ($was_archived !== $archived
            && !update_post_meta($booking_id, self::ARCHIVED_META_KEY, $archived ? '1' : '0')
            && self::is_archived($booking_id) !== $archived) {
            return new WP_Error('c767_booking_archive_failed', 'The booking archive could not be updated. Please try again.', ['status' => 500]);
        }

        return rest_ensure_response([
            'id' => $booking_id,
            'archived' => $archived,
            'canArchive' => !$archived && $eligible,
        ]);
    }

    /**
     * Remove a declined, unpaid request from its listing owner's dashboard.
     * The post is moved to WordPress Trash so an administrator can recover it;
     * paid bookings remain immutable for payment and payout records.
     */
    public static function delete_rejected(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $booking_id = (int) $request->get_param('id');
        $booking = get_post($booking_id);
        if (!$booking || $booking->post_type !== 'booking') {
            return new WP_Error('c767_booking_not_found', 'Booking not found.', ['status' => 404]);
        }

        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        $listing = get_post($listing_id);
        if (!$listing || (int) $listing->post_author !== (int) $user->ID) {
            return new WP_Error('c767_not_owner', 'This booking isn’t on one of your listings.', ['status' => 403]);
        }

        $status = (string) (get_post_meta($booking_id, 'status', true) ?: 'pending');
        if ($status !== 'declined') {
            return new WP_Error('c767_booking_not_declined', 'Only rejected bookings can be deleted.', ['status' => 409]);
        }

        if (get_post_meta($booking_id, 'payment_status', true) === 'paid') {
            return new WP_Error('c767_booking_paid', 'Paid bookings must remain available for payment and payout records.', ['status' => 409]);
        }

        if (!wp_trash_post($booking_id)) {
            return new WP_Error('c767_booking_delete_failed', 'The rejected booking could not be deleted.', ['status' => 500]);
        }

        return rest_ensure_response([
            'id' => $booking_id,
            'deleted' => true,
        ]);
    }
}
