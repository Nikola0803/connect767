<?php

if (!defined('ABSPATH')) {
    exit;
}

final class C767_Booking_Notification_Admin
{
    public static function init()
    {
        add_action('admin_menu', [__CLASS__, 'menu']);
    }

    public static function menu()
    {
        add_submenu_page('connect767-cms', 'Booking Notification Management', 'Booking Notifications',
            'manage_options', 'connect767-booking-notifications', [__CLASS__, 'render']);
    }

    private static function handle_action()
    {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || empty($_POST['c767_booking_notification_action'])) {
            return '';
        }
        check_admin_referer('c767_booking_notification_admin');
        $action = sanitize_key(wp_unslash($_POST['c767_booking_notification_action']));
        if ($action === 'settings') {
            $settings = [
                'maxIntervals' => (int) ($_POST['max_intervals'] ?? 5),
                'dailyLimit' => (int) ($_POST['recipient_limit'] ?? 20),
                'listingDailyLimit' => (int) ($_POST['listing_limit'] ?? 100),
                'defaultIntervals' => self::interval_input('default_intervals'),
                'inApp' => isset($_POST['in_app']),
            ];
            update_option(C767_Booking_Notifications::OPTION, $settings, false);
            $footer = sanitize_textarea_field(wp_unslash($_POST['email_footer'] ?? ''));
            update_option('c767_booking_notification_email_footer', substr($footer, 0, 1000), false);
            return 'Booking notification settings saved.';
        }
        if ($action === 'retry') {
            return C767_Booking_Notification_Queue::retry(absint($_POST['job'] ?? 0))
                ? 'The worker will retry this notification and recheck its booking and consent first.'
                : 'Only failed jobs with a known unsuccessful handoff can be retried.';
        }
        if ($action === 'test') {
            $admin = wp_get_current_user();
            $result = C767_Notifications::send_branded_mail($admin->user_email, 'Connect767 booking notification test',
                "This is a test requested from Booking Notification Management. It contains no customer or booking details.",
                [], ['show_brand_label' => false, 'heading' => 'Booking notification test']);
            return $result ? 'The email provider accepted the test. Confirm it arrived in your account inbox.'
                : 'The email transport did not accept the test. Check FluentSMTP logs.';
        }
        return '';
    }

    private static function interval_input($name)
    {
        $raw = sanitize_text_field(wp_unslash($_POST[$name] ?? ''));
        return C767_Booking_Notifications::sanitize_intervals(preg_split('/[\s,]+/', $raw), 10);
    }

    public static function render()
    {
        if (!current_user_can('manage_options')) {
            wp_die('You do not have permission to manage booking notifications.');
        }
        global $wpdb;
        $notice = self::handle_action();
        $settings = C767_Booking_Notifications::settings();
        $channels = C767_Booking_Notifications::config()['channels'];
        $table = C767_Booking_Notification_Queue::table();
        $statuses = ['scheduled', 'processing', 'sent', 'delivered', 'failed', 'canceled'];
        $filter = sanitize_key(wp_unslash($_GET['status'] ?? ''));
        $filter = in_array($filter, $statuses, true) ? $filter : '';
        $page = max(1, min(10000, absint($_GET['ledger-page'] ?? 1)));
        $offset = ($page - 1) * 50;
        $condition = $filter ? $wpdb->prepare('WHERE status = %s', $filter) : '';
        $jobs = $wpdb->get_results($wpdb->prepare(
            "SELECT id,booking_id,audience,event,channel,status,ready_at,updated_at,attempts,reason FROM $table
             $condition ORDER BY id DESC LIMIT 50 OFFSET %d", $offset
        ), ARRAY_A);
        $counts = (array) $wpdb->get_results("SELECT status, COUNT(*) AS total FROM $table GROUP BY status", OBJECT_K);
        $usage = $wpdb->get_results($wpdb->prepare(
            "SELECT channel,COUNT(*) total FROM $table WHERE status IN ('sent','delivered') AND updated_at >= %d GROUP BY channel",
            time() - 30 * DAY_IN_SECONDS
        ), ARRAY_A);
        $last = (int) get_option('c767_booking_notification_last_run', 0);
        $base = admin_url('admin.php?page=connect767-booking-notifications');
        ?>
        <div class="wrap">
            <h1>Booking Notification Management</h1>
            <?php if ($notice) : ?><div class="notice notice-info"><p><?php echo esc_html($notice); ?></p></div><?php endif; ?>
            <?php if (!$last || time() - $last > 5 * MINUTE_IN_SECONDS) : ?>
                <div class="notice notice-warning"><p>The booking worker has not checked in during the last five minutes. Check the hosting scheduler before relying on timed delivery.</p></div>
            <?php endif; ?>
            <p>Last worker check-in <?php echo esc_html($last ? wp_date('M j, Y g:i A T', $last) : 'Pending first run'); ?></p>
            <p>Available channels <?php echo esc_html(implode(', ', array_column($channels, 'label'))); ?></p>
            <p>Email uses the existing WordPress mail transport. Sent means the transport accepted the message. Delivered is shown only when the destination can be verified, such as the Connect767 inbox.</p>
            <h2>Settings</h2>
            <form method="post">
                <?php wp_nonce_field('c767_booking_notification_admin'); ?>
                <input type="hidden" name="c767_booking_notification_action" value="settings">
                <table class="form-table"><tbody>
                    <tr><th scope="row"><label for="c767-default-intervals">Default intervals in minutes</label></th>
                        <td><input id="c767-default-intervals" name="default_intervals" type="text" value="<?php echo esc_attr(implode(', ', $settings['defaultIntervals'])); ?>"><p class="description">These apply when a user opts into reminders.</p></td></tr>
                    <tr><th scope="row"><label for="c767-max-intervals">Maximum intervals per booking</label></th>
                        <td><input id="c767-max-intervals" name="max_intervals" type="number" min="1" max="10" value="<?php echo esc_attr($settings['maxIntervals']); ?>"></td></tr>
                    <tr><th scope="row"><label for="c767-recipient-limit">Reminder limit per contact and channel, per 24 hours</label></th>
                        <td><input id="c767-recipient-limit" name="recipient_limit" type="number" min="1" max="100" value="<?php echo esc_attr($settings['dailyLimit']); ?>"></td></tr>
                    <tr><th scope="row"><label for="c767-listing-limit">Reminder limit per listing, per 24 hours</label></th>
                        <td><input id="c767-listing-limit" name="listing_limit" type="number" min="1" max="1000" value="<?php echo esc_attr($settings['listingDailyLimit']); ?>"></td></tr>
                    <tr><th scope="row">In-app channel</th><td><label><input name="in_app" type="checkbox" <?php checked($settings['inApp']); ?>> Allow delivery to signed-in accounts</label></td></tr>
                    <tr><th scope="row"><label for="c767-email-footer">Additional text in booking email templates</label></th>
                        <td><textarea id="c767-email-footer" name="email_footer" maxlength="1000" rows="3" class="large-text"><?php echo esc_textarea(get_option('c767_booking_notification_email_footer', '')); ?></textarea></td></tr>
                </tbody></table>
                <?php submit_button('Save booking notification settings'); ?>
            </form>
            <form method="post">
                <?php wp_nonce_field('c767_booking_notification_admin'); ?>
                <input type="hidden" name="c767_booking_notification_action" value="test">
                <?php submit_button('Send a test email to my admin account', 'secondary', 'submit', false); ?>
            </form>
            <h2>Delivery activity</h2>
            <ul>
            <?php foreach ($statuses as $status) : ?>
                <li><a href="<?php echo esc_url(add_query_arg('status', $status, $base)); ?>"><?php echo esc_html(ucfirst($status)); ?></a>
                    <?php echo esc_html((int) ($counts[$status]->total ?? 0)); ?></li>
            <?php endforeach; ?>
            </ul>
            <p>30-day handoffs <?php echo esc_html($usage ? implode(', ', array_map(static function ($row) {
                return $row['channel'] . ' ' . (int) $row['total'];
            }, $usage)) : '0'); ?>. In-app delivery has no messaging-provider charge. Check the current mail provider plan for billed email usage.</p>
            <p><a href="<?php echo esc_url($base); ?>">View all statuses</a></p>
            <table class="widefat striped">
                <thead><tr><th scope="col">Booking</th><th scope="col">Event</th><th scope="col">Audience</th><th scope="col">Channel</th><th scope="col">Status</th><th scope="col">Scheduled</th><th scope="col">Attempts</th><th scope="col">Result</th></tr></thead>
                <tbody>
                <?php foreach ((array) $jobs as $job) : ?>
                    <tr><td><?php echo esc_html('C767-' . $job['booking_id']); ?></td>
                        <td><?php echo esc_html(C767_Booking_Notification_Messages::label($job['event'])); ?></td>
                        <td><?php echo esc_html(ucfirst($job['audience'])); ?></td>
                        <td><?php echo esc_html($job['channel']); ?></td><td><?php echo esc_html(ucfirst($job['status'])); ?></td>
                        <td><?php echo esc_html(wp_date('M j, Y g:i A T', (int) $job['ready_at'])); ?></td>
                        <td><?php echo esc_html($job['attempts']); ?></td>
                        <td><?php echo esc_html(str_replace('_', ' ', $job['reason'])); ?>
                            <?php if ($job['status'] === 'failed' && $job['reason'] === 'provider_rejected') : ?>
                                <form method="post">
                                    <?php wp_nonce_field('c767_booking_notification_admin'); ?>
                                    <input type="hidden" name="c767_booking_notification_action" value="retry">
                                    <input type="hidden" name="job" value="<?php echo esc_attr($job['id']); ?>">
                                    <?php submit_button('Retry', 'small', 'submit', false); ?>
                                </form>
                            <?php endif; ?>
                        </td>
                    </tr>
                <?php endforeach; ?>
                <?php if (!$jobs) : ?><tr><td colspan="8">No records match this view.</td></tr><?php endif; ?>
                </tbody>
            </table>
            <p>
                <?php if ($page > 1) : ?><a href="<?php echo esc_url(add_query_arg(['status' => $filter, 'ledger-page' => $page - 1], $base)); ?>">Previous</a><?php endif; ?>
                <?php if (count((array) $jobs) === 50) : ?><a href="<?php echo esc_url(add_query_arg(['status' => $filter, 'ledger-page' => $page + 1], $base)); ?>">Next</a><?php endif; ?>
            </p>
            <details><summary>Recent preference changes</summary>
                <ul>
                <?php foreach (array_reverse(array_slice((array) get_option('c767_booking_notification_audit', []), -20)) as $row) : ?>
                    <li><?php echo esc_html(wp_date('M j, Y g:i A T', (int) $row['at']) . ' · ' . $row['audience'] . ' · ' . str_replace('_', ' ', $row['action']) . ' · #' . (int) $row['subject']); ?></li>
                <?php endforeach; ?>
                </ul>
            </details>
        </div>
        <?php
    }
}
