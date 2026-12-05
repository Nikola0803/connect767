<?php

if (!defined('ABSPATH')) {
    exit;
}

/** Reuses the directory email shell and existing in-app notification store. */
final class C767_Booking_Notification_Messages
{
    private const LABELS = [
        'requested' => 'Booking request received',
        'awaiting_payment' => 'Booking awaiting payment',
        'confirmed' => 'Booking confirmed',
        'reminder' => 'Upcoming booking reminder',
        'rescheduled' => 'Booking rescheduled',
        'canceled' => 'Booking canceled',
        'rejected' => 'Booking declined',
        'completed' => 'Booking completed',
        'payment_received' => 'Booking payment received',
    ];

    public static function label($event)
    {
        return self::LABELS[$event] ?? 'Booking update';
    }

    public static function send($job, $recipient, $schedule, $provider)
    {
        $id = (int) $job['booking_id'];
        $event = $job['event'];
        $owner = $job['audience'] === 'owner';
        $manage = $owner ? c767_frontend_url('/dashboard') : C767_REST_Bookings::customer_link($id);
        if ($job['channel'] === 'in_app') {
            // Store a token-free route in the existing account inbox. The
            // original record can only be read by its intended account.
            $manage = $owner ? c767_frontend_url('/dashboard') : c767_frontend_url('/my-bookings?booking=' . $id);
            return C767_Social_Database::notify((int) $recipient, 0, 'booking_notice', 'booking_notice', (int) $job['id'], [
                'bookingId' => $id, 'title' => self::label($event), 'url' => $manage, 'audience' => $job['audience'],
            ]) ? 'delivered' : 'retry';
        }
        if ($job['channel'] !== 'email') {
            if (!$provider) {
                return 'provider_unavailable';
            }
            // No customer name, meeting details, or management capability is
            // passed to external SMS, WhatsApp, or push adapters.
            $result = call_user_func($provider['send'], $recipient, 'You have an update in Connect767. Sign in to view it.', $job['dedupe']);
            return in_array($result, ['sent', 'delivered', 'retry'], true) ? $result : 'handoff_unknown';
        }
        return self::mail($id, $event, $owner, $recipient, $schedule, $manage, (int) $job['due_at']);
    }

    private static function mail($id, $event, $owner, $email, $schedule, $manage, $sequence)
    {
        $listing_id = (int) get_post_meta($id, 'listing_id', true);
        $listing = get_post($listing_id);
        if (!$listing || !is_email($email)) {
            return 'recipient_unavailable';
        }
        $name = (string) get_post_meta($id, 'name', true);
        $owner_profile_email = $owner && in_array($event, ['requested', 'awaiting_payment', 'confirmed'], true);
        $owner_user = get_userdata((int) $listing->post_author);
        $recipient_name = $owner ? ($owner_user->display_name ?? 'there') : ($name ?: 'there');
        $status = get_post_meta($id, 'status', true);
        $payment = get_post_meta($id, 'payment_status', true);
        $paid_booking = (int) get_post_meta($id, 'amount_cents', true) > 0;
        $paid = !$paid_booking || $payment === 'paid';
        $private_details = $status === 'confirmed' && $paid && in_array($event, ['confirmed', 'reminder', 'rescheduled'], true);
        $listing_title = wp_strip_all_tags($listing->post_title);
        $listing_url = c767_frontend_url('/listings/' . rawurlencode($listing->post_name));
        $location = sanitize_text_field((string) get_post_meta($listing_id, 'location_display', true));
        $heading = self::label($event);
        $subject = $heading . ' — ' . ($owner && $name ? $name : $listing_title);
        $lines = ['Hi ' . $recipient_name . ',', '', self::intro($event, $owner, $name, $listing_title)];
        $lines[] = '';
        $lines[] = 'Booking reference: C767-' . $id;
        $lines[] = 'Listing: ' . $listing_title;
        if ($owner) {
            $lines[] = 'Customer: ' . ($name ?: 'Connect767 customer');
            $customer_email = sanitize_email((string) get_post_meta($id, 'email', true));
            $phone = sanitize_text_field((string) get_post_meta($id, 'phone', true));
            if ($customer_email) {
                $lines[] = 'Customer email: ' . $customer_email;
            }
            if ($phone) {
                $lines[] = 'Customer phone: ' . $phone;
            }
            if ($event === 'requested') {
                $notes = sanitize_textarea_field((string) get_post_meta($id, 'notes', true));
                if ($notes) {
                    $lines[] = 'Notes & preferences: ' . $notes;
                }
            }
        }
        if ($schedule) {
            $zone = new DateTimeZone($schedule['timezone']);
            $format = $schedule['allDay'] ? 'D, M j, Y' : 'D, M j, Y \a\t g:i A';
            $start = (new DateTimeImmutable('@' . $schedule['start']))->setTimezone($zone)->format($format);
            $end = (new DateTimeImmutable('@' . $schedule['end']))->setTimezone($zone)->format($format);
            $lines[] = ($schedule['allDay'] ? 'Check-in: ' : 'Starts: ') . $start;
            $lines[] = ($schedule['allDay'] ? 'Check-out: ' : 'Ends: ') . $end;
            $lines[] = 'Time zone: ' . str_replace('_', ' ', $schedule['timezone']);
        }
        $lines[] = 'Booking status: ' . ucfirst((string) $status);
        if ($paid_booking) {
            $lines[] = 'Payment status: ' . ($payment === 'paid' ? 'Payment received' : 'Awaiting verified payment');
        }
        if ($location) {
            $lines[] = 'Location: ' . $location;
        }
        if ($private_details && !($schedule['allDay'] ?? false)
            && in_array((string) get_post_meta($id, 'booking_type', true), ['', 'appointment'], true)) {
            $meeting = esc_url_raw((string) get_post_meta($listing_id, 'booking_meeting_url', true), ['https']);
            $instructions = sanitize_textarea_field((string) get_post_meta($listing_id, 'booking_meeting_instructions', true));
            if ($meeting) {
                $lines[] = $owner_profile_email
                    ? ['label' => 'Join meeting', 'url' => $meeting]
                    : 'Join meeting: ' . $meeting;
            }
            if ($instructions) {
                $lines[] = 'Meeting instructions: ' . $instructions;
            }
        }
        if ($owner && $event === 'confirmed') {
            $lines[] = ['label' => 'View listing', 'url' => $listing_url];
        } elseif (!$owner) {
            $lines[] = 'View listing: ' . $listing_url;
        }
        if ($owner_profile_email) {
            $client_listing = C767_REST_Bookings::shared_client_listing($id);
            if ($client_listing) {
                $lines[] = [
                    'label' => 'View customer profile',
                    'url' => c767_frontend_url('/listings/' . rawurlencode($client_listing->post_name)),
                ];
            }
        }
        if ($event === 'reminder') {
            $lines[] = '';
            $lines[] = 'You can change or turn off optional reminders using Manage booking.';
        }
        $calendar_links = [];
        if ($private_details && $schedule) {
            foreach (self::calendar_links($schedule) as $provider => $url) {
                $calendar_links['Add to ' . $provider] = $url;
            }
        }
        $ics = '';
        if ($schedule && ($private_details && $event !== 'reminder' || $event === 'canceled')) {
            $calendar_url = $owner ? c767_frontend_url('/dashboard') : c767_frontend_url('/my-bookings');
            $ics = self::calendar_file(
                $id, $schedule, $listing_title, $location, $calendar_url, $sequence, $event === 'canceled'
            );
            if ($ics) {
                $lines[] = 'Open the attached booking.ics file in Apple Calendar, Outlook, or another calendar app.';
            }
        }
        $args = [
            'heading' => $heading,
            'cta_url' => $manage, 'cta_label' => 'Manage booking',
            'attachments' => $ics ? [$ics] : [],
            'show_brand_label' => false,
            'secondary_links' => $calendar_links,
            'html' => $owner_profile_email,
        ];
        $footer = (string) get_option('c767_booking_notification_email_footer', '');
        if ($footer !== '') {
            $lines[] = '';
            $lines[] = $footer;
        }
        try {
            if ($owner_profile_email) {
                $body = self::owner_booking_email_body($lines);
            } else {
                $lines[] = '';
                $lines[] = '__C767_FAVICON__';
                $body = implode("\n", $lines);
            }
            return C767_Notifications::send_branded_mail($email, $subject, $body, [], $args) ? 'sent' : 'retry';
        } finally {
            if ($ics) {
                wp_delete_file($ics);
                rmdir(dirname($ics));
            }
        }
    }

    private static function owner_booking_email_body($lines)
    {
        $html = [];
        foreach ($lines as $line) {
            if (is_string($line)) {
                $html[] = make_clickable(esc_html($line));
                continue;
            }
            $href = esc_url($line['url'], ['http', 'https']);
            if ($href) {
                $html[] = esc_html($line['label']) . ': <a href="' . $href . '" style="word-break:break-word;">'
                    . esc_html($line['url']) . '</a>';
            }
        }
        return nl2br(implode("\n", $html));
    }

    private static function intro($event, $owner, $name, $listing)
    {
        if ($event === 'requested') {
            return $owner ? ($name ?: 'A customer') . ' requested a booking for ' . $listing . '.' : 'Your request is awaiting approval from ' . $listing . '.';
        }
        if ($event === 'awaiting_payment') {
            return 'Your booking with ' . $listing . ' is awaiting payment. Follow the instructions on the booking screen to finish checkout.';
        }
        if ($event === 'reminder') {
            return $owner ? 'You have an upcoming booking for ' . $listing . '.' : 'Your booking with ' . $listing . ' is coming up.';
        }
        return self::label($event) . ' for ' . $listing . '.';
    }

    private static function calendar_date($timestamp, $schedule)
    {
        if (!$schedule['allDay']) {
            return gmdate('Ymd\THis\Z', $timestamp);
        }
        return (new DateTimeImmutable('@' . $timestamp))->setTimezone(new DateTimeZone($schedule['timezone']))->format('Ymd');
    }

    private static function calendar_links($schedule)
    {
        $start = self::calendar_date($schedule['start'], $schedule);
        $end = self::calendar_date($schedule['end'], $schedule);
        $outlook_start = $schedule['allDay'] ? substr($start, 0, 4) . '-' . substr($start, 4, 2) . '-' . substr($start, 6, 2) : gmdate('c', $schedule['start']);
        $outlook_end = $schedule['allDay'] ? substr($end, 0, 4) . '-' . substr($end, 4, 2) . '-' . substr($end, 6, 2) : gmdate('c', $schedule['end']);
        return [
            'Google Calendar' => 'https://calendar.google.com/calendar/render?' . http_build_query([
                'action' => 'TEMPLATE', 'text' => 'Connect767 booking', 'dates' => $start . '/' . $end,
            ], '', '&', PHP_QUERY_RFC3986),
            'Outlook' => 'https://outlook.live.com/calendar/0/deeplink/compose?' . http_build_query([
                'path' => '/calendar/action/compose', 'rru' => 'addevent', 'subject' => 'Connect767 booking',
                'startdt' => $outlook_start, 'enddt' => $outlook_end, 'allday' => $schedule['allDay'] ? 'true' : 'false',
            ], '', '&', PHP_QUERY_RFC3986),
        ];
    }

    public static function ical($id, $schedule, $listing_title, $location, $manage, $sequence, $cancelled = false)
    {
        $escape = static function ($value) {
            return str_replace(["\\", "\r\n", "\r", "\n", ';', ','], ["\\\\", '\\n', '\\n', '\\n', '\\;', '\\,'], (string) $value);
        };
        $type = $schedule['allDay'] ? ';VALUE=DATE' : '';
        $lines = [
            'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Connect767//Booking Calendar//EN',
            'CALSCALE:GREGORIAN', 'METHOD:' . ($cancelled ? 'CANCEL' : 'PUBLISH'), 'BEGIN:VEVENT',
            'UID:connect767-booking-' . (int) $id . '@connect767.com', 'DTSTAMP:' . gmdate('Ymd\THis\Z'),
            'SEQUENCE:' . min(2147483647, $sequence),
            'DTSTART' . $type . ':' . self::calendar_date($schedule['start'], $schedule),
            'DTEND' . $type . ':' . self::calendar_date($schedule['end'], $schedule),
            'STATUS:' . ($cancelled ? 'CANCELLED' : 'CONFIRMED'),
            'ORGANIZER;CN=Connect767:mailto:no-reply@connect767.com',
            'SUMMARY:' . $escape('Connect767 booking — ' . $listing_title),
            'DESCRIPTION:' . $escape('Booking reference C767-' . $id . "\n" . $manage),
            'LOCATION:' . $escape($location), 'END:VEVENT', 'END:VCALENDAR',
        ];
        return implode("\r\n", array_map([__CLASS__, 'fold_ical_line'], $lines)) . "\r\n";
    }

    private static function fold_ical_line($line)
    {
        $output = '';
        // Fold by octet length without cutting UTF-8 characters.
        while (strlen($line) > 75) {
            $cut = 75;
            while ((ord($line[$cut]) & 0xc0) === 0x80) {
                $cut--;
            }
            $output .= substr($line, 0, $cut) . "\r\n";
            $line = ' ' . substr($line, $cut);
        }
        return $output . $line;
    }

    private static function calendar_file($id, $schedule, $title, $location, $manage, $sequence, $cancelled)
    {
        $dir = trailingslashit(get_temp_dir()) . 'c767-booking-' . wp_generate_password(24, false, false);
        if (!mkdir($dir, 0700)) {
            return '';
        }
        $path = $dir . '/booking.ics';
        if (file_put_contents($path, self::ical($id, $schedule, $title, $location, $manage, $sequence, $cancelled)) === false) {
            if (is_file($path)) {
                wp_delete_file($path);
            }
            rmdir($dir);
            return '';
        }
        return $path;
    }
}
