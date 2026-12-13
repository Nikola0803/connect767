<?php
/**
 * Run with `wp eval-file scripts/test-booking-notifications.php` on a disposable
 * WordPress installation with Connect767 CMS active, WP_ENVIRONMENT_TYPE set
 * to 'local', and WP_HTTP_BLOCK_EXTERNAL set to true. All mail is intercepted.
 */

if (!defined('ABSPATH') || wp_get_environment_type() !== 'local'
    || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL
    || !class_exists('C767_Booking_Notification_Queue')) {
    throw new RuntimeException('Run only on a disposable local WordPress site with network access blocked and Connect767 CMS active.');
}

global $wpdb;
$table = C767_Booking_Notification_Queue::table();
if ((string) $wpdb->get_var("SELECT count(*) FROM $table") !== '0') {
    throw new RuntimeException('This test requires an empty booking notification queue.');
}

$check = static function ($condition, $description) {
    if (!$condition) {
        throw new RuntimeException('FAIL: ' . $description);
    }
    echo 'PASS: ' . $description . PHP_EOL;
};

$request = static function ($method, $path, $status, $body = [], $user_id = 0, $guest_token = '') {
    $request = new WP_REST_Request($method, '/connect767/v1' . parse_url($path, PHP_URL_PATH));
    parse_str((string) parse_url($path, PHP_URL_QUERY), $query);
    $request->set_query_params($query);
    $request->set_body_params($body);
    if ($user_id) {
        $request->set_header('Authorization', 'Bearer ' . C767_JWT::issue(['user_id' => $user_id]));
    }
    if ($guest_token !== '') {
        $request->set_header('X-C767-Booking-Token', $guest_token);
    }
    $response = rest_do_request($request);
    if ($response->get_status() !== $status) {
        throw new RuntimeException(sprintf('%s %s expected HTTP %d and received %d: %s', $method, $path, $status, $response->get_status(), wp_json_encode($response->get_data())));
    }
    return $response->get_data();
};

$mail = [];
$reject_mail = false;
add_filter('pre_wp_mail', static function ($pre, $args) use (&$mail, &$reject_mail) {
    $calendar = [];
    foreach ((array) $args['attachments'] as $path) {
        $calendar[] = file_get_contents($path);
    }
    $mail[] = ['to' => $args['to'], 'html' => $args['message'], 'subject' => $args['subject'], 'calendar' => $calendar];
    return !$reject_mail;
}, PHP_INT_MAX, 2);

$customer = wp_create_user('booking-lab-customer', wp_generate_password(24), 'customer@example.test');
$owner = wp_create_user('booking-lab-owner', wp_generate_password(24), 'owner@example.test');
$check(!is_wp_error($customer) && !is_wp_error($owner), 'created synthetic accounts');

$make_listing = static function ($slug, $owner, $title, $status = 'publish', $password = '') {
    return wp_insert_post([
        'post_type' => 'listing', 'post_status' => $status, 'post_author' => $owner,
        'post_name' => $slug, 'post_title' => $title, 'post_password' => $password,
    ]);
};
$listing = $make_listing('queue-test-host', $owner, 'Fixture Appointment');
$other_owner_profile = $make_listing('queue-test-owner-profile', $owner, 'Fixture Owner Profile');
$profile = $make_listing('queue-test-customer', $customer, 'Fixture Customer Profile');
$protected = $make_listing('queue-test-protected', $customer, 'Fixture Protected Profile', 'publish', 'fixture-only');
$draft_profile = $make_listing('queue-test-draft', $customer, 'Fixture Draft Profile', 'draft');
$slugless_profile = $make_listing('queue-test-slugless', $customer, 'Fixture Slugless Profile');
// WordPress normally generates a slug on publication. Model a legacy listing without one.
$wpdb->update($wpdb->posts, ['post_name' => ''], ['ID' => $slugless_profile]);
clean_post_cache($slugless_profile);
$booking_profile_flags = array_column($request('GET', '/listings/mine', 200, [], $customer), 'bookingProfileShareable', 'id');
$check(($booking_profile_flags[$profile] ?? null) === true
    && ($booking_profile_flags[$protected] ?? null) === false
    && ($booking_profile_flags[$draft_profile] ?? null) === false
    && ($booking_profile_flags[$slugless_profile] ?? null) === false
    && !array_key_exists($other_owner_profile, $booking_profile_flags),
    'the account lists only owned profiles and identifies public, published listings with a slug as shareable');
$profile_url = c767_frontend_url('/listings/queue-test-customer');
$listing_url = c767_frontend_url('/listings/queue-test-host');
$has_inline_link = static function ($html, $label, $url) {
    $pattern = '~' . preg_quote($label . ':', '~') . '\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>([^<]+)</a>~i';
    return preg_match($pattern, $html, $match) === 1
        && html_entity_decode($match[1]) === $url
        && html_entity_decode(trim($match[2])) === $url;
};
$has_host_listing = static fn ($html) => str_contains($html, '/listings/queue-test-host') || str_contains($html, 'View listing:');
$unshared_profile_notice = 'Customer profile: No shared public listing is available.';
update_post_meta($listing, 'booking_enabled', '1');
update_post_meta($listing, '_c767_booking_timezone', 'America/Dominica');
$meeting_url = 'https://meet.example.test/room?room=fixture&key=sample';
update_post_meta($listing, 'booking_meeting_url', $meeting_url);
update_post_meta($listing, 'booking_meeting_instructions', 'Sign in before joining.');
update_post_meta($listing, 'location_display', 'Roseau, Dominica');
$request('POST', '/listings/' . $listing . '/booking-notifications', 200, ['preferences' => [
    'enabled' => true, 'intervals' => [60, 15], 'channels' => ['email', 'in_app'],
]], $owner);

$local = new DateTimeImmutable('+4 hours', new DateTimeZone('America/Dominica'));
$submission = [
    'name' => 'Fixture Customer', 'email' => 'customer@example.test', 'phone' => '+17675550123', 'notes' => 'Fixture request.',
    'preferredDate' => $local->format('Y-m-d'), 'preferredTime' => $local->format('H:i'), 'clientListingId' => $profile,
    'notificationPreferences' => ['enabled' => true, 'intervals' => [10080, 37, 15], 'channels' => ['email', 'in_app']],
];
$invalid_profile_codes = [];
foreach ([$protected, $draft_profile, $slugless_profile, $listing, $other_owner_profile] as $ineligible_profile) {
    $invalid_profile = $request('POST', '/listings/queue-test-host/bookings', 400, array_replace($submission, ['clientListingId' => $ineligible_profile]), $customer);
    $invalid_profile_codes[] = $invalid_profile['code'] ?? '';
}
$check(array_unique($invalid_profile_codes) === ['c767_client_listing_unavailable'],
    'booking submission still rejects protected, unpublished, slugless, host and other people’s profiles');
$result = $request('POST', '/listings/queue-test-host/bookings', 200, $submission, $customer);
$check(($result['customerProfileShared'] ?? null) === true, 'booking submission confirms that the opted-in public profile was shared');
$booking_id = $result['id'];
$path = '/bookings/' . $booking_id;
$jobs = static function ($audience = '') use ($wpdb, $table, $booking_id) {
    $sql = "SELECT * FROM $table WHERE booking_id = %d";
    return $audience === ''
        ? $wpdb->get_results($wpdb->prepare($sql . ' ORDER BY id', $booking_id), ARRAY_A)
        : $wpdb->get_results($wpdb->prepare($sql . ' AND audience = %s ORDER BY id', $booking_id, $audience), ARRAY_A);
};
$pick = static function ($rows, $criteria) {
    return array_values(array_filter($rows, static function ($row) use ($criteria) {
        foreach ($criteria as $field => $value) {
            if ((string) $row[$field] !== (string) $value) {
                return false;
            }
        }
        return true;
    }));
};

$check(count($pick($jobs(), ['event' => 'requested'])) >= 2 && !$pick($jobs(), ['event' => 'reminder']), 'only request messages are queued while approval is pending');
C767_Booking_Notification_Queue::run();
$host_request = array_values(array_filter($mail, static fn ($message) => in_array('owner@example.test', (array) $message['to'], true)))[0] ?? [];
$guest_request = array_values(array_filter($mail, static fn ($message) => in_array('customer@example.test', (array) $message['to'], true)))[0] ?? [];
$check(count($mail) === 2 && !empty($host_request['html']) && !empty($guest_request['html'])
    && !str_contains($host_request['html'] . $guest_request['html'], 'meet.example.test')
    && !str_contains($host_request['html'] . $guest_request['html'], 'Sign in before joining.'),
    'both request emails use local mail handoff and omit the private room and instructions');
$check($has_inline_link($host_request['html'] ?? '', 'View customer profile', $profile_url)
    && !$has_host_listing($host_request['html'] ?? '')
    && $has_inline_link($guest_request['html'] ?? '', 'View listing', $listing_url)
    && !str_contains($guest_request['html'] ?? '', '/listings/queue-test-customer')
    && !str_contains($guest_request['html'] ?? '', 'View customer profile:')
    && !str_contains($guest_request['html'] ?? '', $unshared_profile_notice),
    'the owner request links the shared customer profile and the customer request links the host listing');
$request('GET', $path . '/manage', 404, [], $owner);
$request('POST', $path . '/status', 404, ['status' => 'confirmed'], $customer);

parse_str(parse_url(C767_REST_Bookings::customer_link($booking_id), PHP_URL_FRAGMENT), $link);
$managed = $request('GET', $path . '/manage', 200, [], 0, $link['token']);
$check($managed['emailVerified'] && $managed['meetingUrl'] === '', 'scoped email link verifies the recipient before meeting access');
$request('POST', $path . '/status', 200, ['status' => 'confirmed'], $owner);
$request('POST', $path . '/status', 200, ['status' => 'confirmed'], $owner);
do_action('c767_booking_event', $booking_id, 'confirmed');
$customer_jobs = $jobs('customer');
$check(count($pick($customer_jobs, ['event' => 'confirmed', 'channel' => 'email'])) === 1, 'duplicate event and confirmation retries do not create duplicate records');
$check(count($pick($customer_jobs, ['event' => 'reminder', 'channel' => 'email', 'interval_minutes' => 37])) === 1
    && count($pick($customer_jobs, ['event' => 'reminder', 'channel' => 'email', 'interval_minutes' => 15])) === 1
    && !$pick($customer_jobs, ['event' => 'reminder', 'interval_minutes' => 10080])
    && count($pick($jobs('owner'), ['event' => 'reminder', 'channel' => 'email', 'interval_minutes' => 60])) === 1,
    'custom and standard intervals are independent and past intervals are omitted');

C767_Booking_Notification_Queue::run();
$confirmation = array_values(array_filter($mail, static fn ($message) => str_contains($message['subject'], 'Booking confirmed')));
$host = array_values(array_filter($confirmation, static fn ($message) => in_array('owner@example.test', (array) $message['to'], true)))[0] ?? [];
$guest = array_values(array_filter($confirmation, static fn ($message) => in_array('customer@example.test', (array) $message['to'], true)))[0] ?? [];
$ical = $host['calendar'][0] ?? '';
$check(count($confirmation) === 2 && str_contains($host['subject'] ?? '', 'Booking confirmed — Fixture Customer')
    && preg_match('~<h1\b[^>]*>\s*Booking confirmed\s*</h1>~i', $host['html'] ?? '') === 1
    && $has_inline_link($host['html'] ?? '', 'View customer profile', $profile_url)
    && !$has_host_listing($host['html'] ?? '')
    && $has_inline_link($host['html'] ?? '', 'Join meeting', $meeting_url)
    && str_contains($host['html'] ?? '', 'Sign in before joining.')
    && str_contains($ical, 'UID:connect767-booking-' . $booking_id . '@connect767.com')
    && !str_contains($ical, 'token=')
    && str_contains($host['html'] ?? '', '>Add to Google Calendar</a>')
    && str_contains($host['html'] ?? '', '>Add to Outlook</a>'), 'both confirmation emails hand off, and the owner receives their meeting, customer profile and labeled, token-free calendar');
$check($has_inline_link($guest['html'] ?? '', 'View listing', $listing_url)
    && !str_contains($guest['html'] ?? '', '/listings/queue-test-customer')
    && !str_contains($guest['html'] ?? '', 'View customer profile:')
    && !str_contains($guest['html'] ?? '', $unshared_profile_notice),
    'customer confirmation links the host listing and omits the shared customer profile');
$check((bool) $pick($jobs(), ['event' => 'confirmed', 'channel' => 'email', 'status' => 'sent'])
    && (bool) $pick($jobs(), ['event' => 'confirmed', 'channel' => 'in_app', 'status' => 'delivered']),
    'email handoff is sent and the separate in-app store records delivery');

$followup_schedule = C767_REST_Bookings::notification_schedule($booking_id);
$render_followup = static function ($event, $audience) use (&$mail, $booking_id, $followup_schedule) {
    $index = count($mail);
    $recipient = $audience === 'owner' ? 'owner@example.test' : 'customer@example.test';
    $state = C767_Booking_Notification_Messages::send([
        'booking_id' => $booking_id, 'event' => $event, 'audience' => $audience,
        'channel' => 'email', 'due_at' => time(),
    ], $recipient, $followup_schedule, null);
    return $state === 'sent' && count($mail) === $index + 1 ? $mail[$index]['html'] : '';
};
foreach (['reminder', 'rescheduled', 'payment_received'] as $event) {
    $owner_followup = $render_followup($event, 'owner');
    $customer_followup = $render_followup($event, 'customer');
    $check($has_inline_link($owner_followup, 'View customer profile', $profile_url)
        && !$has_host_listing($owner_followup)
        && !str_contains($owner_followup, $unshared_profile_notice)
        && $has_inline_link($customer_followup, 'View listing', $listing_url)
        && !str_contains($customer_followup, '/listings/queue-test-customer')
        && !str_contains($customer_followup, 'View customer profile:')
        && !str_contains($customer_followup, $unshared_profile_notice),
        $event . ' links the shared profile to the owner and the host listing to the customer');
}
$protected_profile = wp_update_post(['ID' => $profile, 'post_password' => 'fixture-only'], true);
$protected_followup = $render_followup('reminder', 'owner');
$restored_profile = wp_update_post(['ID' => $profile, 'post_password' => ''], true);
$check(!is_wp_error($protected_profile) && !is_wp_error($restored_profile)
    && (int) $protected_profile === (int) $profile && (int) $restored_profile === (int) $profile
    && str_contains($protected_followup, $unshared_profile_notice)
    && !str_contains($protected_followup, '/listings/queue-test-customer'),
    'owner reminder explains that the saved profile is unavailable once it is password protected');

$reminder = $pick($jobs('customer'), ['event' => 'reminder', 'channel' => 'email', 'interval_minutes' => 37])[0];
$reminder_path = $path . '/notifications/' . $reminder['id'];
$request('DELETE', $reminder_path . '?audience=customer', 404, [], $owner);
$request('DELETE', $reminder_path . '?audience=customer', 200, [], $customer);
C767_Booking_Notifications::reconcile($booking_id, 'customer');
$check(count($pick($jobs('customer'), ['id' => $reminder['id'], 'status' => 'canceled', 'reason' => 'user_canceled'])) === 1,
    'customer can cancel one reminder, and owner access or reconciliation cannot reinstate it');

$reschedule = $local->modify('+1 day');
$request('POST', $path . '/reschedule', 200, ['preferredDate' => $reschedule->format('Y-m-d'), 'preferredTime' => $reschedule->format('H:i')], $owner);
$after = $pick($jobs('customer'), ['event' => 'reminder', 'channel' => 'email', 'interval_minutes' => 15, 'status' => 'scheduled']);
$check(count($after) === 1 && (int) $after[0]['due_at'] === $reschedule->getTimestamp() - 15 * MINUTE_IN_SECONDS - (int) $reschedule->format('s')
    && (bool) $pick($jobs('customer'), ['event' => 'reminder', 'interval_minutes' => 15, 'status' => 'canceled']),
    'rescheduling cancels old jobs and recalculates reminder time from the new local appointment');

C767_Booking_Notification_Queue::run();
$retry_id = (int) $after[0]['id'];
$reject_mail = true;
for ($attempt = 1; $attempt <= 4; ++$attempt) {
    $wpdb->update($table, ['ready_at' => time() - 1], ['id' => $retry_id]);
    C767_Booking_Notification_Queue::run();
    $row = $pick($jobs('customer'), ['id' => $retry_id])[0];
    $check((int) $row['attempts'] === $attempt && $row['reason'] === 'provider_rejected'
        && $row['status'] === ($attempt < 4 ? 'scheduled' : 'failed')
        && ($attempt === 4 || (int) $row['ready_at'] > time()), 'mail rejection processing attempt ' . $attempt);
}
$reject_mail = false;
$check(C767_Booking_Notification_Queue::retry($retry_id), 'administrator can requeue a confirmed provider rejection');
C767_Booking_Notification_Queue::run();
$check((bool) $pick($jobs('customer'), ['id' => $retry_id, 'status' => 'sent']), 'retried reminder is recorded as sent after successful mail handoff');

$request('POST', $path . '/cancel', 200, [], 0, $link['token']);
$request('POST', $path . '/cancel', 200, [], 0, $link['token']);
C767_Booking_Notification_Queue::run();
$check(!$pick($jobs(), ['event' => 'reminder', 'status' => 'scheduled'])
    && count($pick($jobs('customer'), ['event' => 'canceled', 'channel' => 'email', 'status' => 'sent'])) === 1,
    'canceling the booking stops all outstanding reminders and sends one customer cancellation');

$rental = $make_listing('queue-test-rental', $owner, 'Fixture Rental');
update_post_meta($rental, 'booking_enabled', '1');
update_post_meta($rental, 'booking_type', 'apartments');
update_post_meta($rental, '_c767_booking_timezone', 'America/Dominica');
$dates = static function ($days) use ($local) {
    $start = $local->modify('+' . $days . ' days');
    return ['checkIn' => $start->format('Y-m-d'), 'checkOut' => $start->modify('+2 days')->format('Y-m-d')];
};
$rental_submission = array_diff_key($submission, array_flip(['preferredDate', 'preferredTime', 'clientListingId']));
$first = $request('POST', '/listings/queue-test-rental/bookings', 200, $rental_submission + $dates(10), $customer);
$second = $request('POST', '/listings/queue-test-rental/bookings', 200, $rental_submission + $dates(14), $customer);
$first_path = '/bookings/' . $first['id'];
$request('POST', $first_path . '/status', 200, ['status' => 'confirmed'], $owner);
$request('POST', '/bookings/' . $second['id'] . '/status', 200, ['status' => 'confirmed'], $owner);
$request('POST', $first_path . '/reschedule', 409, $dates(14), $owner);
$surge_date = $dates(18)['checkIn'];
update_post_meta($rental, 'booking_rate_rules', wp_json_encode([['period' => 'day', 'startDate' => $surge_date, 'endDate' => $surge_date, 'priceCents' => 2500]]));
$request('POST', $first_path . '/reschedule', 409, $dates(18), $owner);
$moved = $request('POST', $first_path . '/reschedule', 200, $dates(22), $owner);
$check($moved['allDay'] && $moved['checkIn'] === $dates(22)['checkIn'] && $moved['checkOut'] === $dates(22)['checkOut']
    && $moved['startUtc'] !== $first['startUtc'], 'rental reschedule rejects occupied and changed-price dates and updates the same-price date-only stay');

$without_profile = $submission;
unset($without_profile['clientListingId']);
$without_profile['name'] = 'Fixture Customer Without Profile Sharing';
$without_profile['preferredDate'] = $local->modify('+3 days')->format('Y-m-d');
$unshared_booking = $request('POST', '/listings/queue-test-host/bookings', 200, $without_profile, $customer);
$check(($unshared_booking['customerProfileShared'] ?? null) === false, 'booking submission confirms that no public profile was shared');
C767_Booking_Notification_Queue::run();
$unshared_request = array_values(array_filter($mail, static function ($message) {
    return in_array('owner@example.test', (array) $message['to'], true)
        && str_contains($message['subject'], 'Booking request received — Fixture Customer Without Profile Sharing');
}))[0]['html'] ?? '';
$check(str_contains($unshared_request, $unshared_profile_notice) && !str_contains($unshared_request, '/listings/queue-test-customer')
    && !str_contains($unshared_request, 'View customer profile:') && !$has_host_listing($unshared_request),
    'owner request explains that no customer profile was shared and omits both listing links');
$request('POST', '/bookings/' . $unshared_booking['id'] . '/status', 200, ['status' => 'confirmed'], $owner);
C767_Booking_Notification_Queue::run();
$unshared_confirmation = array_values(array_filter($mail, static function ($message) {
    return in_array('owner@example.test', (array) $message['to'], true)
        && str_contains($message['subject'], 'Booking confirmed — Fixture Customer Without Profile Sharing');
}))[0]['html'] ?? '';
$check($has_inline_link($unshared_confirmation, 'Join meeting', $meeting_url)
    && str_contains($unshared_confirmation, $unshared_profile_notice)
    && !str_contains($unshared_confirmation, '/listings/queue-test-customer')
    && !str_contains($unshared_confirmation, 'View customer profile:') && !$has_host_listing($unshared_confirmation),
    'owner confirmation includes the meeting link and explains when no customer profile was shared');

$consultation = $make_listing('queue-test-consultation', $owner, 'Fixture Consultation');
$settings_path = '/listings/' . $consultation . '/booking';
$consultation_url = 'https://meet.example.test/consultation';
$saved = $request('POST', $settings_path, 200, [
    'enabled' => true, 'bookingType' => 'consultation', 'bookingPriceUnit' => 'free',
    'bookingDurationMinutes' => 30, 'bookingMaxDurationMinutes' => 600,
    'bookingMeetingUrl' => $consultation_url,
], $owner);
$settings = $request('GET', $settings_path, 200, [], $owner);
$check($saved['bookingType'] === 'consultation' && $settings['bookingType'] === 'consultation'
    && $settings['bookingPriceUnit'] === 'free' && $settings['bookingMaxDurationMinutes'] === 600,
    'owner can save and reopen a consultation with free pricing and appointment duration limits');

$booked = $request('POST', '/listings/queue-test-consultation/bookings', 200, array_replace($submission, [
    'preferredDate' => $local->modify('+5 days')->format('Y-m-d'), 'durationMinutes' => 45,
]), $customer);
$check($booked['bookingType'] === 'consultation' && !$booked['allDay']
    && $booked['durationMinutes'] === 45 && !$booked['paymentRequired'],
    'consultations use the requested meeting time and duration without rental dates');
$before_request = count($mail);
C767_Booking_Notification_Queue::run();
$requests = array_slice($mail, $before_request);
$check(count($requests) === 2 && !str_contains(implode('', array_column($requests, 'html')), $consultation_url),
    'consultation request emails omit the private meeting link');
$before_confirmation = count($mail);
$request('POST', '/bookings/' . $booked['id'] . '/status', 200, ['status' => 'confirmed'], $owner);
C767_Booking_Notification_Queue::run();
$confirmations = array_slice($mail, $before_confirmation);
$check(count($confirmations) === 2 && $has_inline_link(implode('', array_column($confirmations, 'html')), 'Join meeting', $consultation_url),
    'consultation confirmation includes the private meeting link');
