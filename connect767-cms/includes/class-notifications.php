<?php
/**
 * Central place for the transactional emails the rest of the plugin only
 * announces via do_action() and never actually sends. Every hook below
 * already fires from existing code (registration, listing submission,
 * review approve/reject, Classified payment confirmation, booking
 * requests) — this class is the first (and only) listener for each one.
 *
 * Kept separate from the REST/CPT classes that fire these hooks so the
 * "what happens on this event" list stays in one file instead of being
 * scattered across five others. Every outgoing message is rendered through
 * the same Connect767 Directory HTML shell so account, listing, booking,
 * sales, quote, message, and administrator mail remains visually consistent.
 */

if (!defined('ABSPATH')) {
    exit;
}

require_once __DIR__ . '/trait-listing-mail.php';

class C767_Notifications
{
    use C767_Listing_Mail;

    const LISTING_MAIL_HOOK = 'c767_listing_mail_delivery';
    private const LISTING_MAIL_PREFIX = 'c767_listing_mail_job_';
    private const CLASSIFIED_PAYMENT_INBOX = 'info@connect767.com';
    const PROFILE_REMINDER_HOOK = 'c767_profile_completion_reminder';
    const PROFILE_REMINDER_SWEEP_HOOK = 'c767_profile_completion_reminder_sweep';
    private const EMAIL_BRACKETS = '(?<opening_square_bracket>\[|&(?:lsqb;|lbrack;|#0*91(?:;|(?![0-9]))|#x0*5b(?:;|(?![0-9a-f]))))'
        . '|\]|&(?:rsqb;|rbrack;|#0*93(?:;|(?![0-9]))|#x0*5d(?:;|(?![0-9a-f])))';

    /** Sender overrides scoped to a single branded email. */
    private static $mail_from_override = '';
    private static $mail_from_name_override = '';

    public static function init()
    {
        self::init_listing_mail();
        // Keep every transactional message on the public Connect767 domain.
        // Without these filters WordPress defaults to
        // wordpress@admin.connect767.com, which can make Brevo replace the
        // visible sender with its own brevosend.com relay address.
        add_filter('wp_mail_from', [__CLASS__, 'mail_from'], PHP_INT_MAX);
        add_filter('wp_mail_from_name', [__CLASS__, 'mail_from_name'], PHP_INT_MAX);
        add_filter('wp_mail', [__CLASS__, 'brand_outgoing_mail'], PHP_INT_MAX);
        add_filter('wp_mail', [__CLASS__, 'remove_mail_brackets'], PHP_INT_MAX);
        add_action('phpmailer_init', [__CLASS__, 'remove_alternative_mail_brackets'], PHP_INT_MAX);
        add_filter('woocommerce_email_styles', [__CLASS__, 'woocommerce_email_styles'], PHP_INT_MAX, 2);
        add_action('wp_mail_failed', [__CLASS__, 'log_mail_failure']);

        add_action('c767_user_registered', [__CLASS__, 'on_user_registered'], 10, 2);
        add_action(self::PROFILE_REMINDER_HOOK, [__CLASS__, 'send_profile_completion_reminder'], 10, 2);
        add_action(self::PROFILE_REMINDER_SWEEP_HOOK, [__CLASS__, 'send_existing_account_profile_reminders']);
        add_action('init', [__CLASS__, 'maybe_schedule_profile_reminder_sweep']);
        add_action('admin_menu', [__CLASS__, 'add_profile_reminder_test_page'], 20);
        add_action('admin_init', [__CLASS__, 'ensure_profile_reminder_templates']);
        add_action('c767_listing_submitted', [__CLASS__, 'on_listing_submitted'], 10, 3);
        add_action('c767_listing_approved', [__CLASS__, 'on_listing_approved']);
        add_action('transition_post_status', [__CLASS__, 'on_listing_status_changed'], 10, 3);
        add_action('c767_listing_rejected', [__CLASS__, 'on_listing_rejected']);
        add_action('c767_classified_payment_verified', [__CLASS__, 'on_classified_payment_verified'], 10, 2);
        add_action('c767_listing_payment_confirmed', [__CLASS__, 'on_listing_payment_confirmed'], 10, 2);
        add_action('c767_booking_cashout_requested', [__CLASS__, 'on_booking_cashout_requested'], 10, 3);
        add_action('c767_booking_payout_paid', [__CLASS__, 'on_booking_payout_paid']);
        add_action('c767_vendor_order_paid', [__CLASS__, 'on_vendor_order_paid']);
        add_action('c767_vendor_payout_paid', [__CLASS__, 'on_vendor_payout_paid']);
    }

    public static function mail_from()
    {
        if (self::$mail_from_override && is_email(self::$mail_from_override)) {
            return self::$mail_from_override;
        }

        $email = defined('C767_MAIL_FROM') && C767_MAIL_FROM
            ? C767_MAIL_FROM
            : 'info@connect767.com';

        return is_email($email) ? $email : 'info@connect767.com';
    }

    public static function mail_from_name()
    {
        return self::$mail_from_name_override ?: 'Connect767';
    }

    private static function site_name()
    {
        return get_bloginfo('name') ?: 'Connect767';
    }

    /** Reply-To header so an admin can just hit reply and land in the customer's inbox. */
    private static function reply_to($email)
    {
        return $email && is_email($email) ? ['Reply-To: ' . $email] : [];
    }

    private static function has_email_content_type($headers, $type)
    {
        $headers = is_array($headers) ? $headers : preg_split('/\r\n|\r|\n/', (string) $headers);
        foreach ((array) $headers as $header) {
            if (stripos((string) $header, 'content-type:') === 0 && stripos((string) $header, $type) !== false) {
                return true;
            }
        }
        return false;
    }

    private static function html_email_headers($headers = [])
    {
        $headers = is_array($headers) ? $headers : preg_split('/\r\n|\r|\n/', (string) $headers, -1, PREG_SPLIT_NO_EMPTY);
        if (!self::has_email_content_type($headers, 'text/html')) {
            $headers[] = 'Content-Type: text/html; charset=UTF-8';
        }
        return $headers;
    }

    private static function first_url($body)
    {
        if (!preg_match('#https?://[^\s<>"\']+#i', (string) $body, $matches)) {
            return '';
        }
        return rtrim($matches[0], '.,);]');
    }

    private static function is_branded_email($body)
    {
        $body = (string) $body;
        return strpos($body, 'data-c767-email="1"') !== false
            || (strpos($body, 'background:#f8f5ef') !== false && stripos($body, 'Connect767 Directory') !== false);
    }

    private static function is_woocommerce_email($body)
    {
        $body = (string) $body;
        return stripos($body, 'id="wrapper"') !== false
            || stripos($body, 'id="template_container"') !== false
            || stripos($body, 'woocommerce-email') !== false;
    }

    /** Shared opening for Connect767 notifications and native Shop emails. */
    public static function email_layout_open($heading, $args = [])
    {
        $logo_url = esc_url($args['logo_url'] ?? self::frontend_url('/connect767-favicon.png'));
        $preheader = trim((string) ($args['preheader'] ?? ''));
        return '<style>.c767-email-footer a{color:#006a46;}@media only screen and (max-width:600px){.c767-email-page{padding:14px 12px 24px!important;}.c767-email-message{padding:24px 22px 20px!important;}.c767-email-stripe{padding-right:22px!important;}.c767-email-footer{padding:22px 12px 0!important;}}</style>'
            . '<div data-c767-email="1" style="margin:0;background:#eee9df;color:#172019;font-family:Arial,Helvetica,sans-serif;">'
            . ($preheader !== '' ? '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">' . esc_html($preheader) . '</div>' : '')
            . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#eee9df"><tr>'
            . '<td class="c767-email-page" align="center" style="padding:30px 16px 28px;">'
            . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;margin:0 auto;"><tr>'
            . '<td class="c767-email-message" bgcolor="#f8f5ef" style="padding:32px 38px 26px;background:#f8f5ef;border:1px solid #e3dccf;border-bottom:0;">'
            . ($logo_url !== '' ? '<img src="' . $logo_url . '" width="42" height="42" alt="Connect767 logo" style="display:block;width:42px;height:42px;border:0;margin:0 0 27px;" />' : '')
            . '<div data-c767-email-title="1"><h1 style="margin:0 0 16px;color:#173e2d;font-family:Georgia,serif;font-size:25px;font-weight:700;line-height:1.23;">' . esc_html($heading) . '</h1></div>'
            . '<div class="c767-email-content" style="font-size:15px;line-height:1.6;color:#172019;overflow-wrap:anywhere;">';
    }

    /** The listing-card colors also use solid cells for clients that strip gradients. */
    public static function email_layout_close($args = [])
    {
        $footer_reason = trim((string) ($args['footer_reason'] ?? ''));
        $footer_html = wp_kses_post((string) ($args['footer_html'] ?? ''));
        $website_url = esc_url(self::frontend_url('/'));
        $logo_url = esc_url($args['logo_url'] ?? self::frontend_url('/connect767-favicon.png'));
        return '</div></td></tr><tr>'
            . '<td class="c767-email-stripe" align="right" bgcolor="#f8f5ef" style="padding-right:38px;border-right:1px solid #e3dccf;border-left:1px solid #e3dccf;">'
            . '<table role="presentation" aria-hidden="true" width="132" cellspacing="0" cellpadding="0" border="0"><tr>'
            . '<td width="44" height="4" bgcolor="#00834e" style="height:4px;font-size:0;line-height:0;background-image:linear-gradient(to right,#00834e,#49b587);">&nbsp;</td>'
            . '<td width="44" height="4" bgcolor="#6fcea3" style="height:4px;font-size:0;line-height:0;background-image:linear-gradient(to right,#49b587,#6fcea3,#a7b88a);">&nbsp;</td>'
            . '<td width="44" height="4" bgcolor="#f77b5a" style="height:4px;font-size:0;line-height:0;background-image:linear-gradient(to right,#a7b88a,#f77b5a);">&nbsp;</td>'
            . '</tr></table></td></tr><tr>'
            . '<td class="c767-email-footer" align="center" style="padding:26px 24px 0;font-size:12px;line-height:1.6;color:#5d675f;">'
            . ($logo_url !== '' ? '<img src="' . $logo_url . '" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border:0;margin:0 auto 6px;" />' : '')
            . '<p style="margin:0 0 7px;color:#28503d;font-family:Georgia,serif;font-size:17px;font-weight:700;">Connect767</p>'
            . ($footer_reason !== '' ? '<p style="margin:0 0 6px;">' . esc_html($footer_reason) . '</p>' : '')
            . ($footer_html !== '' ? '<div style="margin:0 0 6px;">' . $footer_html . '</div>' : '')
            . '<a href="' . $website_url . '" style="color:#006a46;text-decoration:underline;">connect767.com</a>'
            . '</td></tr></table></td></tr></table></div>';
    }

    /** Render plain text or an HTML fragment in the shared email layout. */
    public static function branded_email_html($body, $subject = '', $args = [])
    {
        if (self::is_branded_email($body)) {
            return (string) $body;
        }

        $args = wp_parse_args((array) $args, [
            'heading' => '',
            'cta_url' => '',
            'cta_label' => 'Open Connect767',
            'html' => false,
            'show_fallback_link' => true,
            'secondary_links' => [],
        ]);
        $plain_body = trim((string) $body);
        $heading = trim((string) $args['heading']);
        $content = '';

        if ($args['html']) {
            $content = wp_kses_post($plain_body);
        } else {
            $lines = preg_split('/\r\n|\r|\n/', $plain_body);
            while ($lines && trim((string) $lines[0]) === '') {
                array_shift($lines);
            }
            if (!$heading && $lines && preg_match('/^Hi\b.+[,!]$/i', trim((string) $lines[0]))) {
                $heading = trim((string) array_shift($lines));
                while ($lines && trim((string) $lines[0]) === '') {
                    array_shift($lines);
                }
            }
            $content = nl2br(make_clickable(esc_html(implode("\n", $lines))));
            $content = str_replace('__C767_FAVICON__', '', $content);
        }

        if (!$heading) {
            $heading = $subject ?: 'Connect767 update';
        }
        $cta_url = $args['cta_url'] ? esc_url_raw($args['cta_url']) : self::first_url($plain_body);
        $secondary_links = [];
        foreach ((array) $args['secondary_links'] as $label => $url) {
            $href = esc_url($url, ['https']);
            if ($href) {
                $secondary_links[] = '<a href="' . $href . '" style="display:inline-block;margin:0 16px 4px 0;color:#006a46;font-weight:600;">' . esc_html($label) . '</a>';
            }
        }

        return self::email_layout_open($heading, $args)
            . $content
            . ($secondary_links ? '<p style="margin:14px 0 0;font-size:15px;line-height:1.6;">' . implode(' ', $secondary_links) . '</p>' : '')
            . ($cta_url ? '<p style="margin:23px 0 0;"><a href="' . esc_url($cta_url) . '" style="color:#006a46;font-weight:700;text-decoration:underline;">' . esc_html($args['cta_label']) . '</a><span aria-hidden="true" style="color:#006a46;">&nbsp;&rarr;</span></p>' : '')
            . ($cta_url && $args['show_fallback_link'] ? '<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#5d675f;">If the link does not open, copy this address into your browser:<br><a href="' . esc_url($cta_url) . '" style="color:#006a46;word-break:break-all;">' . esc_html($cta_url) . '</a></p>' : '')
            . self::email_layout_close($args);
    }

    /** Catch WordPress, WooCommerce extensions, and future plugin mail that bypasses the helpers below. */
    public static function brand_outgoing_mail($mail)
    {
        if (!is_array($mail) || empty($mail['message'])) {
            return $mail;
        }
        $headers = $mail['headers'] ?? [];
        if (self::is_branded_email($mail['message']) || self::has_email_content_type($headers, 'text/plain')) {
            return $mail;
        }
        if (self::is_woocommerce_email($mail['message'])) {
            $style = '<style type="text/css" data-c767-woocommerce-email="1">' . self::woocommerce_email_css() . '</style>';
            if (stripos($mail['message'], '</head>') !== false) {
                $mail['message'] = preg_replace('/<\/head>/i', $style . '</head>', $mail['message'], 1);
            } else {
                $mail['message'] = $style . $mail['message'];
            }
        } else {
            $is_html = self::has_email_content_type($headers, 'text/html');
            $mail['message'] = self::branded_email_html(
                $mail['message'],
                $mail['subject'] ?? '',
                ['html' => $is_html]
            );
            $mail['headers'] = self::html_email_headers($mail['headers'] ?? []);
        }
        return $mail;
    }

    private static function strip_email_brackets($text)
    {
        return preg_replace('~' . self::EMAIL_BRACKETS . '~i', '', $text) ?? $text;
    }

    private static function strip_email_body_brackets($message, $html)
    {
        $skip_markup = '';
        if ($html) {
            // Preserve tags (including quoted hrefs), CSS, scripts, and Outlook conditional comments.
            $tag_attributes = '(?:[^<>"\']++|"[^"]*"|\'[^\']*\')*+';
            $skip_markup = '(?:<!--.*?(?:-->|$)|<(?<raw_tag>style|script)(?=[\s/>])' . $tag_attributes
                . '>.*?(?:</\k<raw_tag>\s*>|$)|<[a-z!/?]' . $tag_attributes . '>)(*SKIP)(*F)|';
        }

        // Percent-encode brackets in displayed URLs so links remain usable when copied.
        $url = '(?<authority>https?://(?:\[[0-9a-f:.]+\]|[^\s/<>"\'\[\]?#]++))'
            . '(?<path>(?:[^\s<>"\'\[\]]++|\[[^\s<>"\'\[\]]*\])*+)';
        return preg_replace_callback(
            '~' . $skip_markup . $url . '|' . self::EMAIL_BRACKETS . '~is',
            static function ($match) {
                if (empty($match['authority'])) {
                    return '';
                }
                $path = preg_replace_callback(
                    '~' . self::EMAIL_BRACKETS . '~i',
                    static function ($bracket) {
                        return isset($bracket['opening_square_bracket']) ? '%5B' : '%5D';
                    },
                    $match['path']
                );
                return $match['authority'] . ($path ?? $match['path']);
            },
            $message
        ) ?? $message;
    }

    public static function remove_mail_brackets($mail)
    {
        if (!is_array($mail)) {
            return $mail;
        }
        if (isset($mail['subject'])) {
            $mail['subject'] = self::strip_email_brackets($mail['subject']);
        }
        if (empty($mail['message'])) {
            return $mail;
        }

        $is_html = !self::has_email_content_type($mail['headers'] ?? [], 'text/plain');
        $mail['message'] = self::strip_email_body_brackets($mail['message'], $is_html);
        return $mail;
    }

    /** WooCommerce fills the text alternative after the wp_mail filters run. */
    public static function remove_alternative_mail_brackets($mailer)
    {
        if ($mailer->AltBody !== '') {
            $mailer->AltBody = self::strip_email_body_brackets($mailer->AltBody, false);
        }
    }

    /** Bring native WooCommerce order and sales emails into the same palette and card treatment. */
    public static function woocommerce_email_styles($css, $email = null)
    {
        return (string) $css . "\n" . self::woocommerce_email_css();
    }

    /** Final-stage CSS also covers WooCommerce's newer email-improvement markup. */
    private static function woocommerce_email_css()
    {
        return 'body,#wrapper,.email-wrapper{background:#eee9df!important;color:#172019!important;font-family:Arial,sans-serif!important;}'
            . '#template_container,.email-container{max-width:600px!important;border:1px solid #e3dccf!important;border-radius:0!important;background:#f8f5ef!important;box-shadow:none!important;}'
            . '#template_header,.email-header,.email-heading{background:#f8f5ef!important;border-radius:0!important;}'
            . '#template_header h1,.email-header h1,.email-heading h1{margin:0!important;font-family:Georgia,serif!important;font-size:25px!important;line-height:1.23!important;color:#173e2d!important;}'
            . '#body_content,#body_content_inner,.email-body,.email-content{background:#f8f5ef!important;color:#172019!important;font-size:15px!important;line-height:1.6!important;}'
            . '#body_content a,#template_footer a,.email-footer a,.c767-email-footer a{color:#006a46!important;}'
            . '#body_content h2,#body_content h3,.email-body h2,.email-body h3{font-family:Georgia,serif!important;color:#111a14!important;}'
            . '.button,a.button,.email-button{background:#006a46!important;border-radius:999px!important;color:#ffffff!important;font-weight:700!important;}'
            . '#template_footer,.email-footer{color:#5d675f!important;text-align:center!important;}';
    }

    private static function directory_mail_from()
    {
        // FluentSMTP has a dedicated verified Brevo connection for this
        // address. Keeping transactional mail separate from the customer's
        // destination prevents same-address messages (for example
        // info@connect767.com -> info@connect767.com) from being suppressed
        // by mailbox loop protection after Brevo accepts them.
        $email = sanitize_email((string) get_option('c767_directory_mail_from', 'no-reply@connect767.com'));
        return is_email($email) ? $email : 'no-reply@connect767.com';
    }

    /** Record provider handoff failures without logging message bodies or recipient addresses. */
    public static function log_mail_failure($error)
    {
        $message = is_wp_error($error) ? $error->get_error_message() : 'Unknown mail error';
        error_log('Connect767 mail handoff failed: ' . sanitize_text_field($message));
    }

    /** Send branded notifications through the dedicated verified Brevo address. */
    private static function send_directory_mail($to, $subject, $body, $headers = [], $args = [])
    {
        $body = self::branded_email_html($body, $subject, $args);
        $headers = self::html_email_headers($headers);
        $has_reply_to = false;
        foreach ($headers as $header) {
            if (stripos((string) $header, 'reply-to:') === 0) {
                $has_reply_to = true;
                break;
            }
        }
        if (!$has_reply_to) {
            $headers[] = 'Reply-To: support@connect767.com';
        }
        $headers[] = 'BIMI-Selector: v=BIMI1; s=default;';
        $attachments = array_values(array_filter((array) ($args['attachments'] ?? []), function ($path) {
            return is_string($path) && is_readable($path);
        }));
        $previous_from = self::$mail_from_override;
        $previous_from_name = self::$mail_from_name_override;
        self::$mail_from_override = self::directory_mail_from();
        self::$mail_from_name_override = $args['from_name'] ?? '';
        try {
            return wp_mail($to, $subject, $body, $headers, $attachments);
        } finally {
            self::$mail_from_override = $previous_from;
            self::$mail_from_name_override = $previous_from_name;
        }
    }

    /** Public entry point for quote, message, and commerce modules. */
    public static function send_branded_mail($to, $subject, $body, $headers = [], $args = [])
    {
        return self::send_directory_mail($to, $subject, $body, $headers, $args);
    }

    /**
     * Keep directory account and listing alerts going to the dedicated inbox
     * even when the WordPress administration email is changed.
     */
    private static function listing_notification_recipients()
    {
        $recipients = [get_option('c767_listing_notification_email', 'no-reply@connect767.com')];

        $recipients = apply_filters('c767_listing_notification_recipients', $recipients);
        if (!is_array($recipients)) {
            $recipients = [];
        }

        $valid_recipients = [];
        foreach ($recipients as $recipient) {
            $email = strtolower(sanitize_email((string) $recipient));
            if ($email && is_email($email)) {
                $valid_recipients[$email] = $email;
            }
        }

        return array_values($valid_recipients);
    }

    private static function frontend_url($path = '/')
    {
        return c767_frontend_url($path);
    }

    /** Notify a listing owner when another business mentions them in the community feed. */
    public static function send_community_mention($recipient_user_id, $actor_user_id, $post_id, $business_name = '')
    {
        $recipient = get_userdata((int) $recipient_user_id);
        $actor = get_userdata((int) $actor_user_id);
        if (!$recipient || !is_email($recipient->user_email) || (int) $recipient_user_id === (int) $actor_user_id) {
            return false;
        }

        $actor_name = sanitize_text_field($business_name ?: ($actor ? ($actor->display_name ?: $actor->user_login) : 'A Connect767 business'));
        $post_url = self::frontend_url('/community#community-post-' . (int) $post_id);
        $subject = sprintf('%s mentioned you on Connect767', $actor_name);
        $body = sprintf(
            "Hi %s,\n\n%s mentioned your business in a Connect767 Community Feed update.\n\nView the update:\n%s\n\nYou are receiving this message because your published directory listing was mentioned.\n\n— Connect767",
            $recipient->display_name ?: $recipient->user_login,
            $actor_name,
            $post_url
        );

        $sent = self::send_directory_mail($recipient->user_email, $subject, $body);
        if (!$sent) {
            error_log('Connect767 community mention email could not be sent to user ' . (int) $recipient_user_id . ' for post ' . (int) $post_id . '.');
        }
        return $sent;
    }

    // ---------- Registration ----------

    /** Keep the exact registration reminders prompt while a twice-daily sweep catches older accounts and missed cron events. */
    public static function maybe_schedule_profile_reminder_sweep()
    {
        if (!wp_next_scheduled(self::PROFILE_REMINDER_SWEEP_HOOK)) {
            wp_schedule_event(time() + 5 * MINUTE_IN_SECONDS, 'twicedaily', self::PROFILE_REMINDER_SWEEP_HOOK);
        }
    }

    public static function clear_profile_reminder_schedule()
    {
        wp_clear_scheduled_hook(self::LISTING_MAIL_HOOK);
        wp_clear_scheduled_hook(self::PROFILE_REMINDER_SWEEP_HOOK);
        $user_ids = get_users([
            'fields' => 'ids',
        ]);
        foreach ($user_ids as $user_id) {
            self::clear_profile_completion_reminders($user_id);
        }
    }

    private static function profile_reminder_meta_key($stage)
    {
        return 'c767_profile_reminder_' . (int) $stage . '_sent_at';
    }

    private static function user_has_listing($user_id)
    {
        $listing_ids = get_posts([
            'author' => (int) $user_id,
            'fields' => 'ids',
            'numberposts' => 1,
            'post_status' => 'any',
            'post_type' => 'listing',
            'suppress_filters' => true,
        ]);

        return !empty($listing_ids);
    }

    /** Directory reminders are only for business/listing accounts, never Buyers Accounts. */
    private static function user_can_receive_profile_reminder($user)
    {
        return $user instanceof WP_User
            && is_email($user->user_email)
            && !user_can($user, 'manage_options')
            && get_user_meta($user->ID, 'c767_account_type', true) === 'business';
    }

    private static function schedule_profile_completion_reminders($user_id)
    {
        $user_id = (int) $user_id;
        $user = $user_id ? get_userdata($user_id) : false;
        if (!self::user_can_receive_profile_reminder($user) || self::user_has_listing($user_id)) {
            return;
        }

        $events = [
            1 => time() + 4 * HOUR_IN_SECONDS,
            2 => time() + 3 * DAY_IN_SECONDS,
        ];

        foreach ($events as $stage => $timestamp) {
            $args = [$user_id, $stage];
            if (!get_user_meta($user_id, self::profile_reminder_meta_key($stage), true)
                && !wp_next_scheduled(self::PROFILE_REMINDER_HOOK, $args)) {
                wp_schedule_single_event($timestamp, self::PROFILE_REMINDER_HOOK, $args);
            }
        }
    }

    private static function clear_profile_completion_reminders($user_id)
    {
        $user_id = (int) $user_id;
        foreach ([1, 2] as $stage) {
            wp_clear_scheduled_hook(self::PROFILE_REMINDER_HOOK, [$user_id, $stage]);
        }
    }

    private static function profile_reminder_template_option($stage)
    {
        return 'c767_profile_reminder_template_' . ((int) $stage === 2 ? 2 : 1);
    }

    private static function default_profile_reminder_template($stage, $include_header_logo = true)
    {
        $is_follow_up = (int) $stage === 2;
        $subject = $is_follow_up
            ? 'Your Connect767 directory listing is waiting'
            : 'Complete your Connect767 directory profile';
        $intro = $is_follow_up
            ? 'Your Connect767 account is active, but your directory profile is not complete. Complete your profile by creating a directory listing so local customers can discover you and your business, products, or services.'
            : 'Your Connect767 account is ready. Complete your profile by creating a directory listing so local customers can discover you and your business, products, or services.';
        $supporting_copy = $is_follow_up
            ? 'Add your category, industry, experience, contact details, and photos. It only takes a few minutes, and you can begin with a free listing and update it whenever your business changes.'
            : 'Add your category, industry, experience, contact details, and photos to create a professional profile that is ready to share.';

        $html = '<div data-c767-email="1" style="margin:0;padding:32px 16px;background:#f8f5ef;font-family:Arial,sans-serif;color:#172019;">'
            . '<div style="max-width:620px;margin:0 auto;padding:36px;border:1px solid #e4ded2;border-radius:18px;background:#fffdf9;">'
            . ($include_header_logo ? '<img src="{{favicon_url}}" alt="" width="42" height="42" style="display:block;width:42px;height:42px;border:0;margin:0 0 12px;" />' : '')
            . '<p style="margin:0 0 20px;color:#006a46;font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;">Connect767 Directory</p>'
            . '<h1 style="margin:0 0 18px;font-family:Georgia,serif;font-size:30px;line-height:1.2;color:#111a14;">{{greeting}}</h1>'
            . '<p style="margin:0 0 16px;font-size:16px;line-height:1.7;">' . esc_html($intro) . '</p>'
            . '<p style="margin:0 0 26px;font-size:16px;line-height:1.7;">' . esc_html($supporting_copy) . '</p>'
            . '<a href="{{listing_url}}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#006a46;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;">Create or update your listing &rarr;</a>'
            . '<p style="margin:26px 0 0;font-size:13px;line-height:1.6;color:#5d675f;">If the button does not open, copy this link into your browser:<br><a href="{{listing_url}}" style="color:#006a46;word-break:break-all;">{{listing_url}}</a></p>'
            . '<p style="margin:24px 0 0;padding-top:20px;border-top:1px solid #ece6dc;font-size:13px;line-height:1.6;color:#5d675f;">Already created your listing? No action is needed. Connect767 checks automatically and stops these reminders once a listing exists.</p>'
            . '<p style="margin:24px 0 10px;"><img src="{{favicon_url}}" alt="Connect767 C" width="38" height="38" style="display:block;width:38px;height:38px;border:0;object-fit:contain;" /></p>'
            . '<p style="margin:0;font-size:15px;line-height:1.6;color:#172019;"><strong>The Connect767 Team</strong><br><a href="{{website_url}}" style="color:#006a46;text-decoration:none;">connect767.com</a></p>'
            . '</div></div>';

        return ['subject' => $subject, 'html' => $html];
    }

    public static function ensure_profile_reminder_templates()
    {
        foreach ([1, 2] as $stage) {
            $option = self::profile_reminder_template_option($stage);
            if (get_option($option, null) === null) {
                add_option($option, self::default_profile_reminder_template($stage), '', false);
            }
        }
    }

    private static function profile_reminder_template($stage)
    {
        $default = self::default_profile_reminder_template($stage);
        $saved = get_option(self::profile_reminder_template_option($stage), null);
        if (!is_array($saved)) {
            add_option(self::profile_reminder_template_option($stage), $default, '', false);
            return $default;
        }

        // Upgrade only the original stock HTML at render time. Keep custom copy and subjects intact.
        if (($saved['html'] ?? '') === self::default_profile_reminder_template($stage, false)['html']) {
            $saved['html'] = $default['html'];
        }

        return [
            'subject' => !empty($saved['subject']) ? (string) $saved['subject'] : $default['subject'],
            'html' => !empty($saved['html']) ? (string) $saved['html'] : $default['html'],
        ];
    }

    private static function profile_reminder_email($user, $stage, $listing_url)
    {
        $name = $user->display_name ?: $user->user_login;
        $template = self::profile_reminder_template($stage);
        $html = strtr($template['html'], [
            '{{greeting}}' => esc_html('Hi ' . $name . ','),
            '{{listing_url}}' => esc_url($listing_url),
            '{{favicon_url}}' => esc_url(self::frontend_url('/connect767-favicon.png')),
            '{{website_url}}' => esc_url(self::frontend_url('/')),
        ]);

        return [$template['subject'], $html];
    }

    private static function profile_reminder_listing_url($stage)
    {
        return add_query_arg([
            'onboarding' => 1,
            'tier' => 'free',
            'utm_source' => 'profile_reminder',
            'utm_medium' => 'email',
            'utm_campaign' => 'complete_listing',
            'reminder' => (int) $stage === 2 ? 2 : 1,
        ], self::frontend_url('/listings/submit'));
    }

    public static function add_profile_reminder_test_page()
    {
        add_submenu_page(
            'connect767-cms',
            'Profile Reminder Test',
            'Profile Reminder Test',
            'manage_options',
            'connect767-profile-reminder-test',
            [__CLASS__, 'render_profile_reminder_test_page']
        );
    }

    public static function render_profile_reminder_test_page()
    {
        if (!current_user_can('manage_options')) {
            wp_die(esc_html__('You do not have permission to send test emails.', 'connect767-cms'));
        }

        $recipient = isset($_POST['recipient']) ? sanitize_email(wp_unslash($_POST['recipient'])) : '';
        $display_name = isset($_POST['display_name']) ? sanitize_text_field(wp_unslash($_POST['display_name'])) : 'James';
        $stage = isset($_POST['stage']) && (int) $_POST['stage'] === 2 ? 2 : 1;
        $notice = '';
        $notice_class = 'notice-success';

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_save_profile_reminder_templates'])) {
            check_admin_referer('c767_save_profile_reminder_templates');
            foreach ([1, 2] as $template_stage) {
                $subject_key = 'template_subject_' . $template_stage;
                $html_key = 'template_html_' . $template_stage;
                $subject = isset($_POST[$subject_key]) ? sanitize_text_field(wp_unslash($_POST[$subject_key])) : '';
                $html = isset($_POST[$html_key]) ? wp_unslash($_POST[$html_key]) : '';
                if ($subject && $html) {
                    update_option(self::profile_reminder_template_option($template_stage), [
                        'subject' => $subject,
                        'html' => $html,
                    ], false);
                }
            }
            $notice = 'Both automated profile reminder templates were saved in WordPress.';
        }

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_send_existing_profile_reminders_now'])) {
            check_admin_referer('c767_send_existing_profile_reminders_now');
            $result = self::send_existing_account_profile_reminders();
            $notice = sprintf(
                'Existing-account reminder run complete: %d sent, %d failed.',
                (int) $result['sent'],
                (int) $result['failed']
            );
            $notice_class = $result['failed'] ? 'notice-warning' : 'notice-success';
        }

        $eligible_reminders = self::eligible_existing_profile_reminders();

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_send_profile_reminder_test'])) {
            check_admin_referer('c767_send_profile_reminder_test');
            if (!$recipient || !is_email($recipient)) {
                $notice = 'Enter a valid recipient email address.';
                $notice_class = 'notice-error';
            } else {
                $test_user = (object) [
                    'display_name' => $display_name ?: 'there',
                    'user_login' => $display_name ?: 'there',
                ];
                [$subject, $html] = self::profile_reminder_email(
                    $test_user,
                    $stage,
                    self::profile_reminder_listing_url($stage)
                );
                $sent = self::send_directory_mail(
                    $recipient,
                    $subject,
                    $html,
                    ['Content-Type: text/html; charset=UTF-8']
                );
                $notice = $sent
                    ? 'The exact profile reminder template was sent to ' . $recipient . '.'
                    : 'WordPress could not send the profile reminder test. Check FluentSMTP logs for details.';
                $notice_class = $sent ? 'notice-success' : 'notice-error';
            }
        }
        ?>
        <div class="wrap">
            <h1>Profile Reminder Test</h1>
            <p>Send the same subject, HTML body, links, sender settings, and headers used by the automated incomplete-profile reminder.</p>
            <?php if ($notice) : ?>
                <div class="notice <?php echo esc_attr($notice_class); ?> is-dismissible"><p><?php echo esc_html($notice); ?></p></div>
            <?php endif; ?>
            <form method="post" style="max-width:680px;margin-top:24px">
                <?php wp_nonce_field('c767_send_profile_reminder_test'); ?>
                <input type="hidden" name="c767_send_profile_reminder_test" value="1">
                <table class="form-table" role="presentation">
                    <tr>
                        <th scope="row"><label for="c767-test-recipient">Send to</label></th>
                        <td><input id="c767-test-recipient" name="recipient" type="email" class="regular-text" required value="<?php echo esc_attr($recipient); ?>"></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="c767-test-name">Greeting name</label></th>
                        <td><input id="c767-test-name" name="display_name" type="text" class="regular-text" value="<?php echo esc_attr($display_name); ?>"></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="c767-test-stage">Reminder</label></th>
                        <td><select id="c767-test-stage" name="stage"><option value="1" <?php selected($stage, 1); ?>>First reminder (about 4 hours)</option><option value="2" <?php selected($stage, 2); ?>>Follow-up reminder (about 3 days)</option></select></td>
                    </tr>
                </table>
                <?php submit_button('Send exact reminder test'); ?>
            </form>
            <hr style="margin:36px 0">
            <?php self::render_booking_confirmation_test(); ?>
            <hr style="margin:36px 0">
            <h2>Existing accounts without a listing</h2>
            <p><strong><?php echo esc_html(count($eligible_reminders)); ?></strong> existing WordPress user account(s) are currently eligible for one profile reminder. Administrators and accounts with any directory listing are excluded automatically.</p>
            <form method="post">
                <?php wp_nonce_field('c767_send_existing_profile_reminders_now'); ?>
                <input type="hidden" name="c767_send_existing_profile_reminders_now" value="1">
                <?php submit_button('Send reminders to eligible existing users now', 'primary', 'submit', false, empty($eligible_reminders) ? ['disabled' => 'disabled'] : []); ?>
            </form>
            <hr style="margin:36px 0">
            <h2>Saved WordPress templates</h2>
            <p>Both automated emails are stored in the WordPress database. Available placeholders: <code>{{greeting}}</code>, <code>{{listing_url}}</code>, <code>{{favicon_url}}</code>, and <code>{{website_url}}</code>.</p>
            <form method="post" style="max-width:980px;margin-top:24px">
                <?php wp_nonce_field('c767_save_profile_reminder_templates'); ?>
                <input type="hidden" name="c767_save_profile_reminder_templates" value="1">
                <?php foreach ([1 => 'First reminder (about 4 hours)', 2 => 'Follow-up reminder (about 3 days)'] as $template_stage => $template_label) :
                    $saved_template = self::profile_reminder_template($template_stage); ?>
                    <div class="card" style="max-width:none;margin:0 0 24px;padding:20px">
                        <h3 style="margin-top:0"><?php echo esc_html($template_label); ?></h3>
                        <p><label><strong>Subject</strong><br><input type="text" class="large-text" name="template_subject_<?php echo esc_attr($template_stage); ?>" value="<?php echo esc_attr($saved_template['subject']); ?>"></label></p>
                        <p><label><strong>HTML template</strong><br><textarea class="large-text code" rows="16" name="template_html_<?php echo esc_attr($template_stage); ?>"><?php echo esc_textarea($saved_template['html']); ?></textarea></label></p>
                    </div>
                <?php endforeach; ?>
                <?php submit_button('Save both reminder templates', 'secondary'); ?>
            </form>
        </div>
        <?php
    }

    private static function render_booking_confirmation_test()
    {
        $recipient = '';
        $meeting_url = 'https://zoom.us/test';
        $instructions = '';
        $notice = '';
        $sent = false;

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_send_booking_confirmation_test'])) {
            check_admin_referer('c767_send_booking_confirmation_test');
            $recipient = isset($_POST['booking_test_recipient']) && is_string($_POST['booking_test_recipient'])
                ? sanitize_email(wp_unslash($_POST['booking_test_recipient']))
                : '';
            $meeting_url = isset($_POST['booking_test_meeting_url']) && is_string($_POST['booking_test_meeting_url'])
                ? trim(wp_unslash($_POST['booking_test_meeting_url']))
                : '';
            $instructions = isset($_POST['booking_test_instructions']) && is_string($_POST['booking_test_instructions'])
                ? sanitize_textarea_field(wp_unslash($_POST['booking_test_instructions']))
                : '';
            $instructions = function_exists('mb_substr') ? mb_substr($instructions, 0, 4000) : substr($instructions, 0, 4000);
            $safe_meeting_url = esc_url_raw($meeting_url, ['https']);

            if (!is_email($recipient)) {
                $notice = 'Enter a valid recipient email address.';
            } elseif (!filter_var($meeting_url, FILTER_VALIDATE_URL) || stripos($safe_meeting_url, 'https://') !== 0) {
                $notice = 'Enter a valid HTTPS meeting link.';
            } else {
                $sent = self::send_appointment_confirmation_mail(
                    $recipient,
                    'Connect767 sample appointment',
                    self::frontend_url('/listings'),
                    [
                        'name' => 'Connect767 team',
                        'date' => wp_date('Y-m-d', time() + DAY_IN_SECONDS),
                        'time' => '10:00',
                        'duration' => 30,
                        'meeting_url' => $safe_meeting_url,
                        'meeting_instructions' => $instructions,
                    ],
                    '[TEST] '
                );
                $notice = $sent
                    ? 'The booking confirmation test was sent to ' . $recipient . '. Check FluentSMTP for the send result.'
                    : 'WordPress could not send the booking confirmation test. Check FluentSMTP logs for details.';
            }
        }
        ?>
        <h2 id="c767-booking-confirmation-test">Booking Confirmation Test</h2>
        <p>Send a sample appointment confirmation with a clickable meeting link and optional attendee instructions.</p>
        <?php if ($notice) : ?>
            <div class="notice inline <?php echo $sent ? 'notice-success' : 'notice-error'; ?>"><p><?php echo esc_html($notice); ?></p></div>
        <?php endif; ?>
        <form method="post" action="#c767-booking-confirmation-test" style="max-width:680px;margin-top:24px">
            <?php wp_nonce_field('c767_send_booking_confirmation_test'); ?>
            <input type="hidden" name="c767_send_booking_confirmation_test" value="1">
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row"><label for="c767-booking-test-recipient">Send to</label></th>
                    <td><input id="c767-booking-test-recipient" name="booking_test_recipient" type="email" class="regular-text" required value="<?php echo esc_attr($recipient); ?>"></td>
                </tr>
                <tr>
                    <th scope="row"><label for="c767-booking-test-url">Sample meeting link</label></th>
                    <td><input id="c767-booking-test-url" name="booking_test_meeting_url" type="url" class="regular-text" required placeholder="https://…" value="<?php echo esc_attr($meeting_url); ?>"></td>
                </tr>
                <tr>
                    <th scope="row"><label for="c767-booking-test-instructions">Sample attendee instructions</label></th>
                    <td><textarea id="c767-booking-test-instructions" name="booking_test_instructions" class="large-text" rows="4" maxlength="4000"><?php echo esc_textarea($instructions); ?></textarea></td>
                </tr>
            </table>
            <?php submit_button('Send booking confirmation test', 'primary', 'c767-booking-test-submit'); ?>
        </form>
        <?php
    }

    public static function send_profile_completion_reminder($user_id, $stage = 1)
    {
        $user_id = (int) $user_id;
        $stage = (int) $stage === 2 ? 2 : 1;
        $meta_key = self::profile_reminder_meta_key($stage);
        $user = get_userdata($user_id);

        if (!self::user_can_receive_profile_reminder($user) || get_user_meta($user_id, $meta_key, true)) {
            return false;
        }
        if (self::user_has_listing($user_id)) {
            self::clear_profile_completion_reminders($user_id);
            return false;
        }
        if ($stage === 2 && !get_user_meta($user_id, self::profile_reminder_meta_key(1), true)) {
            return self::send_profile_completion_reminder($user_id, 1);
        }

        $listing_url = self::profile_reminder_listing_url($stage);
        [$subject, $html] = self::profile_reminder_email($user, $stage, $listing_url);

        if (self::send_directory_mail(
            $user->user_email,
            $subject,
            $html,
            ['Content-Type: text/html; charset=UTF-8']
        )) {
            update_user_meta($user_id, $meta_key, time());
            if ($stage === 1 && !wp_next_scheduled(self::PROFILE_REMINDER_HOOK, [$user_id, 2])) {
                wp_schedule_single_event(time() + 3 * DAY_IN_SECONDS, self::PROFILE_REMINDER_HOOK, [$user_id, 2]);
            }
            return true;
        } else {
            error_log('Connect767 profile-completion reminder could not be sent for user ' . $user_id . '.');
            return false;
        }
    }

    private static function eligible_existing_profile_reminders()
    {
        $eligible = [];
        $user_ids = get_users([
            'fields' => 'ids',
        ]);
        $now = time();

        foreach ($user_ids as $user_id) {
            $user_id = (int) $user_id;
            $user = get_userdata($user_id);
            if (!self::user_can_receive_profile_reminder($user) || self::user_has_listing($user_id)) {
                self::clear_profile_completion_reminders($user_id);
                continue;
            }

            $registered_at = strtotime($user->user_registered . ' UTC');
            $first_sent_at = (int) get_user_meta($user_id, self::profile_reminder_meta_key(1), true);
            $second_sent_at = (int) get_user_meta($user_id, self::profile_reminder_meta_key(2), true);

            if (!$first_sent_at && (!$registered_at || $registered_at <= $now - 4 * HOUR_IN_SECONDS)) {
                $eligible[] = ['user_id' => $user_id, 'stage' => 1];
            } elseif ($first_sent_at && !$second_sent_at && $first_sent_at <= $now - 3 * DAY_IN_SECONDS) {
                $eligible[] = ['user_id' => $user_id, 'stage' => 2];
            }
        }

        return $eligible;
    }

    /** Backfill reminders for existing WordPress users without directory listings. */
    public static function send_existing_account_profile_reminders()
    {
        $sent = 0;
        $failed = 0;
        foreach (self::eligible_existing_profile_reminders() as $reminder) {
            if (self::send_profile_completion_reminder($reminder['user_id'], $reminder['stage'])) {
                $sent++;
            } else {
                $failed++;
            }
        }

        return ['sent' => $sent, 'failed' => $failed];
    }

    private static function send_welcome($user, $is_business)
    {
        $name = $user->display_name ?: $user->user_login;
        $mail_args = [];
        if ($is_business) {
            $subject = 'Welcome to your Connect767 business account';
            $body = sprintf(
                "Hi %s,\n\nYour Connect767 business account is ready. We’ve received your listing details. Open your dashboard to see your listing status, complete any remaining steps, and manage bookings and orders.\n\nThanks for joining us.",
                $name,
            );
            $mail_args = [
                'cta_url' => self::frontend_url('/dashboard'),
                'cta_label' => 'Open your dashboard',
            ];
        } else {
            $subject = 'Your Connect767 Buyers Account is ready';
            $body = sprintf(
                "Hi %s,\n\nYour Connect767 Buyers Account is ready. Use it to shop for uniforms and merchandise, then track your orders from your account.\n\nThanks for joining us.",
                $name
            );
            $mail_args = [
                'heading' => 'Welcome to your Buyers Account',
                'preheader' => 'Shop Connect767 and track your uniform and merchandise orders.',
                'cta_url' => self::frontend_url('/shop'),
                'cta_label' => 'Go to the Shop',
                'from_name' => 'Connect767 Shop',
            ];
        }
        return self::send_directory_mail($user->user_email, $subject, $body, [], $mail_args);
    }

    public static function on_user_registered($user_id, $account_type)
    {
        $user = get_userdata($user_id);
        if (!$user) {
            return;
        }

        $is_business = $account_type === 'business';
        if ($is_business) {
            self::queue_listing_mail('welcome', $user_id);
        } elseif (!self::send_welcome($user, false)) {
            error_log('Connect767 welcome email could not be sent for user ' . $user_id . '.');
        }

        // Businesses generate their admin notice when they submit a listing.
        if (!$is_business) {
            $admin_subject = sprintf('Connect767 — New Buyers Account — %s', $user->user_email);
            $admin_body = sprintf(
                "Name: %s\nEmail: %s\nAccount type: Buyers Account (shopping and orders only)\nRegistered: %s\n\nView user: %s",
                $user->display_name ?: $user->user_login,
                $user->user_email,
                current_time('mysql'),
                admin_url('user-edit.php?user_id=' . $user_id)
            );
            foreach (self::listing_notification_recipients() as $recipient) {
                if (!self::send_directory_mail($recipient, $admin_subject, $admin_body, self::reply_to($user->user_email))) {
                    error_log('Connect767 new-account directory email could not be sent for user ' . $user_id . '.');
                }
            }
        }

        if ($is_business) {
            self::schedule_profile_completion_reminders($user_id);
        } else {
            self::clear_profile_completion_reminders($user_id);
        }
    }

    /**
     * Sends the account owner to the headless frontend instead of exposing
     * the WordPress admin-domain reset screen.
     */
    public static function send_password_reset($user, $key)
    {
        if (!$user instanceof WP_User || !$key) {
            return false;
        }

        $reset_url = add_query_arg([
            'login' => $user->user_login,
            'key' => $key,
        ], self::frontend_url('/auth/reset-password'));

        $subject = sprintf('Reset your %s password', self::site_name());
        $body = sprintf(
            "Hi %s,\n\nWe received a request to reset your Connect767 password. Use the secure link below to choose a new password:\n%s\n\nThis link expires automatically. If you did not request a reset, you can safely ignore this email.\n\n— %s",
            $user->display_name ?: $user->user_login,
            $reset_url,
            self::site_name()
        );

        return self::send_directory_mail($user->user_email, $subject, $body, [], [
            'cta_url' => $reset_url,
            'cta_label' => 'Reset your password',
        ]);
    }

    // ---------- Listing submitted ----------

    public static function on_listing_submitted($post_id, $user_id, $tier)
    {
        $post = get_post($post_id);
        if (!$post || $post->post_type !== 'listing' || !in_array($post->post_status, ['pending', 'publish'], true)) {
            return;
        }
        self::clear_profile_completion_reminders($user_id);
        foreach (self::listing_notification_recipients() as $recipient) {
            // Respect deliveries made before the background outbox upgrade.
            if (!get_option('c767_listing_review_notice_' . $post_id . '_' . hash('sha256', $recipient))) {
                self::queue_listing_mail('submitted', $user_id, $post_id, $tier, $recipient);
            }
        }
        if ($post->post_status === 'pending') {
            self::queue_listing_mail('pending', $user_id, $post_id, $tier);
        }
    }

    private static function send_listing_submission($post, $user, $tier, $recipient)
    {
        $post_id = $post->ID;
        $is_published = $post->post_status === 'publish';
        $admin_subject = sprintf(
            $is_published ? 'Connect767 — New listing submitted and published — %s' : 'Connect767 — New listing submitted for review — %s',
            $post->post_title
        );
        $listing_admin_url = $is_published
            ? admin_url('post.php?post=' . (int) $post_id . '&action=edit')
            : admin_url('admin.php?page=connect767-review-listings');
        $submitter = $user && is_email($user->user_email)
            ? '<a href="' . esc_url('mailto:' . $user->user_email) . '" style="color:#006a46;text-decoration:underline;">' . esc_html($user->user_email) . '</a>'
            : 'Unknown';
        $admin_body = '<p style="margin:0 0 12px;">Hello,</p>'
            . '<p style="margin:0 0 23px;"><strong>' . esc_html($post->post_title) . '</strong> '
            . ($is_published ? 'was submitted and is now live in the Connect767 directory.' : 'was submitted and is awaiting review.')
            . '</p><h2 style="margin:0 0 8px;font-size:15px;color:#173e2d;">Listing details</h2>'
            . '<p style="margin:0;line-height:1.75;"><strong>Business</strong> &nbsp; ' . esc_html($post->post_title)
            . '<br><strong>Tier</strong> &nbsp; ' . esc_html($tier)
            . '<br><strong>Status</strong> &nbsp; ' . ($is_published ? 'Published' : 'Awaiting review')
            . '<br><strong>Submitted by</strong> &nbsp; ' . $submitter . '</p>';
        $admin_headers = self::reply_to($user ? $user->user_email : '');
        $sent = self::send_directory_mail($recipient, $admin_subject, $admin_body, $admin_headers, [
            'heading' => $is_published ? 'New listing published' : 'New listing awaiting review',
            'html' => true,
            'cta_url' => $listing_admin_url,
            'cta_label' => $is_published ? 'Manage listing' : 'Review listings',
            'secondary_links' => $is_published && $post->post_name !== ''
                ? ['View listing' => self::frontend_url('/listings/' . $post->post_name)]
                : [],
            'show_fallback_link' => false,
            'footer_reason' => 'You’re receiving this email because you receive Connect767 listing notifications.',
        ]);
        if ($sent) {
            add_option('c767_listing_review_notice_' . $post_id . '_' . hash('sha256', $recipient), '1', '', false);
        }
        return $sent;
    }

    private static function send_listing_pending($post, $user, $tier)
    {
        $owner_subject = sprintf('We received your listing — %s', $post->post_title);
        $owner_body = sprintf(
            "Hi %s,\n\nThanks for submitting \"%s\" (%s tier) to %s. It's now waiting for a quick review before it goes live in the directory — we'll let you know as soon as that's done.\n\nYou can check its status any time from your dashboard:\n%s",
            $user->display_name ?: $user->user_login,
            $post->post_title,
            $tier,
            self::site_name(),
            self::frontend_url('/dashboard')
        );
        return self::send_directory_mail($user->user_email, $owner_subject, $owner_body);
    }

    // ---------- Listing approved / rejected ----------

    /**
     * Covers approvals made through either the Connect767 review queue or
     * WordPress's regular listing editor. New imports are excluded because
     * they were never submitted for administrator approval.
     */
    public static function on_listing_status_changed($new_status, $old_status, $post)
    {
        if (
            !$post instanceof WP_Post
            || $post->post_type !== 'listing'
            || $new_status !== 'publish'
            || !in_array($old_status, ['pending', 'draft', 'private', 'future'], true)
        ) {
            return;
        }

        do_action('c767_listing_approved', $post->ID);
    }

    public static function on_listing_approved($post_id)
    {
        $post = get_post($post_id);
        if ($post && $post->post_type === 'listing' && $post->post_status === 'publish') {
            self::queue_listing_mail('approved', $post->post_author, $post_id);
        }
    }

    private static function send_listing_approval($post, $owner)
    {
        $subject = sprintf('Your Connect767 listing has been approved — %s', $post->post_title);
        $body = sprintf(
            "Hi %s,\n\nGood news — \"%s\" has been approved and is now live in the Connect767 directory.\n\nView your live listing:\n%s\n\nYou can update and manage it any time from your dashboard:\n%s\n\nThank you for being part of Connect767.",
            $owner->display_name ?: $owner->user_login,
            $post->post_title,
            self::frontend_url('/listings/' . $post->post_name),
            self::frontend_url('/dashboard')
        );
        return self::send_directory_mail($owner->user_email, $subject, $body, self::reply_to(self::directory_mail_from()));
    }

    public static function on_listing_rejected($post_id)
    {
        $post = get_post($post_id);
        if (!$post) {
            return;
        }
        $owner = get_userdata($post->post_author);
        if (!$owner) {
            return;
        }

        $subject = sprintf('An update on your listing — %s', $post->post_title);
        $body = sprintf(
            "Hi %s,\n\nWe reviewed \"%s\" and weren't able to approve it as submitted. This is often just missing details or a category mismatch.\n\nYou're welcome to update it and resubmit from your dashboard:\n%s\n\nReply to this email if you'd like to know more about why it wasn't approved.",
            $owner->display_name ?: $owner->user_login,
            $post->post_title,
            self::frontend_url('/dashboard')
        );
        self::send_directory_mail($owner->user_email, $subject, $body, self::reply_to(self::directory_mail_from()));
    }

    // ---------- Classified tier payment confirmed ----------

    public static function on_classified_payment_verified($listing_id, $receipt_key)
    {
        $post = get_post($listing_id);
        if ($post && $post->post_type === 'listing') {
            self::queue_listing_mail('classified_receipt', $post->post_author, $listing_id, 'Classified',
                self::CLASSIFIED_PAYMENT_INBOX, $receipt_key);

            // Verification precedes the paid flag and conversion of Free upgrades.
            $payment = C767_Classified_Terms::first_active_payment($listing_id, $receipt_key);
            if ($payment && get_post_meta($listing_id, 'tier', true) === 'Classified'
                && !get_post_meta($listing_id, '_c767_classified_upgrade', true)) {
                self::queue_listing_mail('classified_welcome', $post->post_author, $listing_id, 'Classified',
                    '', $receipt_key, $payment['confirmed'] + 5 * MINUTE_IN_SECONDS);
            }
        }
    }

    private static function send_classified_welcome($post, $owner, $receipt_key)
    {
        if (!C767_Classified_Terms::first_active_payment($post->ID, $receipt_key)
            || get_post_meta($post->ID, 'tier', true) !== 'Classified'
            || get_post_meta($post->ID, 'payment_status', true) !== 'paid'
            || !is_email($owner->user_email)) {
            return null;
        }
        $first_name = trim(sanitize_text_field($owner->first_name));
        $listing_name = trim(sanitize_text_field(wp_specialchars_decode($post->post_title, ENT_QUOTES)));
        if ($listing_name === '') {
            return null;
        }

        $story_address = 'info@connect767.com';
        $story_link = 'mailto:' . $story_address . '?subject=' . rawurlencode('Connect767 Blog — ' . $listing_name);
        $benefits = [
            'A verified profile badge and inclusion in Trending Listings',
            'Premium homepage placement for up to three months and promotion on Connect767’s social media channels',
            'Online bookings, the option to show prices and a built-in storefront',
            'Early access to Shop sales and new features',
            'Up to 15 listings and 24/7 support from the Connect767 team',
        ];
        $rows = '';
        foreach ($benefits as $benefit) {
            $rows .= '<tr><td width="24" valign="top" aria-hidden="true" style="padding:0 0 7px;color:#006a46;font-size:16px;line-height:23px;font-weight:700;">&#10003;</td>'
                . '<td valign="top" style="padding:0 0 7px;font-size:15px;line-height:23px;color:#172019;">' . esc_html($benefit) . '</td></tr>';
        }

        $heading_style = 'margin:0 0 9px;font-family:Georgia,serif;font-size:20px;line-height:1.3;color:#173e2d;';
        $link_style = 'color:#006a46;text-decoration:underline;';
        $body = '<p style="margin:0 0 20px;">Your 12-month Classified plan for <strong>' . esc_html($listing_name) . '</strong> is now active and includes a feature on the '
            . '<a href="' . esc_url(self::frontend_url('/blog')) . '" style="' . $link_style . '">Connect767 Blog</a>. Please begin your profile by describing what your company does, the products or services you offer, and the customers you serve.</p>'
            . '<h2 style="' . $heading_style . '">Your company’s history</h2>'
            . '<p style="margin:0 0 12px;">We invite you to submit a brief company profile or a completed article. Please describe who founded the company, when and where it was established, and what inspired its creation.</p>'
            . '<p style="margin:0 0 18px;">Consider highlighting a milestone that shaped your business, such as your first major project or expansion into a new market.</p>'
            . '<p style="margin:0 0 10px;"><a href="' . esc_url($story_link) . '" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#006a46;color:#ffffff;font-size:15px;line-height:21px;font-weight:700;text-decoration:none;">Submit your company profile &rarr;</a></p>'
            . '<p style="margin:0 0 23px;font-size:13px;line-height:20px;color:#515e56;">Please email one profile per listing to '
            . '<a href="' . esc_url($story_link) . '" style="' . $link_style . '">' . esc_html($story_address) . '</a> with the listing name in the subject line.</p>'
            . '<div style="border-top:1px solid #ded8cb;padding-top:20px;"><h2 style="' . $heading_style . '">Additional Classified benefits</h2>'
            . '<table role="presentation" border="0" width="100%" cellspacing="0" cellpadding="0">' . $rows . '</table></div>';

        $message = [
            'subject' => 'Your Connect767 Classified benefits — ' . $listing_name,
            'body' => $body,
            'headers' => ['Reply-To: ' . $story_address],
            'args' => [
                'heading' => $first_name === '' ? 'Welcome to Classified' : 'Welcome to Classified, ' . $first_name,
                'preheader' => 'We invite you to submit a company profile for your feature on the Connect767 Blog.',
                'html' => true,
                'cta_url' => self::frontend_url('/dashboard'),
                'cta_label' => 'Manage your listings',
                'show_fallback_link' => false,
                'footer_reason' => 'You received this email because you activated a Classified listing on Connect767.',
            ],
        ];
        return self::send_directory_mail($owner->user_email, $message['subject'], $message['body'],
            $message['headers'], $message['args']);
    }

    private static function send_classified_receipt($post, $owner, $receipt_key)
    {
        $payment = C767_Classified_Terms::payment_for_notice($post->ID, $receipt_key);
        $providers = ['stripe' => 'Stripe', 'paypal' => 'PayPal'];
        if (!$payment || !isset($providers[$payment['provider']])) {
            return null;
        }
        $provider = $providers[$payment['provider']];
        $amount = '$' . number_format($payment['amount_usd_cents'] / 100, 2, '.', ',') . ' USD';
        $business = sanitize_text_field($post->post_title) ?: 'Listing #' . $post->ID;
        $subject = sprintf('Classified payment received — %s via %s — %s', $amount, $provider, $business);
        $details = [
            'Business' => $business,
            'Account holder' => $owner ? ($owner->display_name ?: $owner->user_login) : 'Account #' . $post->post_author,
            'Transaction ID' => $payment['transaction_id'],
            'Payment confirmed' => gmdate('M j, Y · H:i', $payment['confirmed']) . ' UTC',
            'Classified expires' => gmdate('M j, Y · H:i', $payment['expires']) . ' UTC',
        ];
        $body = '<p style="margin:0 0 20px;"><strong style="color:#006a46;font-size:20px;">'
            . esc_html($amount) . '</strong> via ' . esc_html($provider) . '</p>'
            . '<table width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;border-collapse:collapse;">';
        foreach ($details as $label => $value) {
            $body .= '<tr><th scope="row" width="40%" align="left" valign="top" style="padding:10px 8px 10px 0;border-top:1px solid #e3dccf;color:#173e2d;">'
                . esc_html($label) . '</th><td valign="top" style="padding:10px 0;border-top:1px solid #e3dccf;word-break:break-word;">'
                . esc_html($value) . '</td></tr>';
        }
        return self::send_directory_mail(self::CLASSIFIED_PAYMENT_INBOX, $subject, $body . '</table>', [], [
            'heading' => 'Classified payment received',
            'preheader' => $subject,
            'html' => true,
            'cta_url' => admin_url('post.php?post=' . (int) $post->ID . '&action=edit'),
            'cta_label' => 'Manage listing',
            'show_fallback_link' => false,
            'footer_reason' => 'This payment notification is for Connect767 administrators.',
        ]);
    }

    public static function on_listing_payment_confirmed($listing_id, $submitted_for_review = false)
    {
        $post = get_post($listing_id);
        if (!$post) {
            return;
        }
        $tier = get_post_meta($listing_id, 'tier', true) ?: 'Classified';
        $payment = hash('sha256', get_post_meta($listing_id, '_c767_stripe_payment_intent', true)
            . '|' . get_post_meta($listing_id, '_c767_paypal_order_id', true));
        self::queue_listing_mail('payment', $post->post_author, $listing_id, $tier, '', $payment);
        if (!$submitted_for_review) {
            foreach (self::listing_notification_recipients() as $recipient) {
                // The payment inbox already gets the detailed receipt for each verified purchase.
                if ($recipient !== self::CLASSIFIED_PAYMENT_INBOX) {
                    self::queue_listing_mail('payment', $post->post_author, $listing_id, $tier, $recipient, $payment);
                }
            }
        }
    }

    private static function send_listing_payment($post, $owner, $tier, $recipient)
    {
        $listing_id = $post->ID;
        if (!$recipient) {
            $subject = sprintf('Payment received — %s upgrade confirmed', $tier);
            $body = sprintf(
                "Hi %s,\n\nWe've confirmed payment for your %s upgrade on \"%s\". If it's still pending review, it'll go live as soon as that's done — otherwise it's already reflected on your listing:\n%s\n\nManage billing and listings from your dashboard:\n%s",
                $owner->display_name ?: $owner->user_login,
                $tier,
                $post->post_title,
                self::frontend_url('/listings/' . $post->post_name),
                self::frontend_url('/dashboard')
            );
            if ($post->post_status !== 'publish') {
                $body = sprintf(
                    "Hi %s,\n\nWe've confirmed payment for your %s listing \"%s\". You can check its publication status and manage billing from your dashboard:\n%s",
                    $owner->display_name ?: $owner->user_login,
                    $tier,
                    $post->post_title,
                    self::frontend_url('/dashboard')
                );
            }
            return self::send_directory_mail($owner->user_email, $subject, $body);
        }

        // Admin: payment for an existing listing.
        $admin_subject = sprintf('Connect767 — %s payment confirmed — %s', $tier, $post->post_title);
        $admin_body = sprintf(
            "Listing: %s\nTier: %s\nOwner: %s\n\nView in wp-admin: %s",
            $post->post_title,
            $tier,
            $owner ? $owner->user_email : 'Unknown',
            admin_url('post.php?post=' . $listing_id . '&action=edit')
        );
        return self::send_directory_mail($recipient, $admin_subject, $admin_body);
    }

    // ---------- Booking confirmation test ----------

    private static function send_appointment_confirmation_mail($email, $listing_title, $listing_url, $details, $subject_prefix = '')
    {
        $body = sprintf(
            "Hi %s,\n\nYour booking with \"%s\" is confirmed.\n\nDate: %s\nTime: %s\nDuration: %d minutes\nMeeting link: %s%s\n\nView the listing:\n%s\n\nKeep this email private; the meeting details are intended for you.\n\n__C767_FAVICON__",
            $details['name'] ?: 'there',
            $listing_title,
            $details['date'] ?: 'To be arranged',
            $details['time'] ?: 'To be arranged',
            $details['duration'],
            $details['meeting_url'] ?: 'The business will send this separately.',
            $details['meeting_instructions'] ? "\n\nMeeting instructions:\n" . $details['meeting_instructions'] : '',
            $listing_url
        );

        $subject = $subject_prefix . sprintf('Booking confirmed — %s', $listing_title);
        return self::send_directory_mail($email, $subject, $body, [], [
            'cta_url' => $listing_url,
            'cta_label' => 'View booking',
            'show_brand_label' => false,
        ]);
    }

    public static function on_booking_cashout_requested($booking_id, $listing_id, $user_id)
    {
        $listing = get_post($listing_id);
        $owner = get_userdata($user_id);
        if (!$listing || !$owner) {
            return;
        }

        $amount_cents = (int) get_post_meta($booking_id, 'owner_payout_amount_cents', true);
        $method = (string) get_post_meta($booking_id, 'owner_payout_method', true);
        $subject = sprintf('Connect767 — Cash-out request — %s', $listing->post_title);
        $body = sprintf(
            "Listing: %s\nOwner: %s\nOwner email: %s\nPayout amount: $%s USD\nPayout method: %s\nBooking ID: %d\n\nVerify the saved destination and process this payout from the Connect767 payment account.\n\nOpen booking: %s",
            $listing->post_title,
            $owner->display_name ?: $owner->user_login,
            $owner->user_email,
            number_format($amount_cents / 100, 2),
            $method === 'digital' ? 'Digital payment' : 'Bank transfer',
            $booking_id,
            admin_url('post.php?post=' . $booking_id . '&action=edit')
        );
        self::send_directory_mail(get_option('admin_email'), $subject, $body, self::reply_to($owner->user_email), [
            'cta_url' => admin_url('post.php?post=' . $booking_id . '&action=edit'),
            'cta_label' => 'Open booking',
        ]);

        self::send_directory_mail(
            $owner->user_email,
            sprintf('Cash-out request received — %s', $listing->post_title),
            sprintf(
                "Hi %s,\n\nWe received your cash-out request for $%s USD from booking #%d. Connect767 will verify your saved payout destination and process the transfer. You can track the status from your dashboard:\n%s",
                $owner->display_name ?: $owner->user_login,
                number_format($amount_cents / 100, 2),
                $booking_id,
                self::frontend_url('/dashboard')
            ),
            [],
            ['cta_url' => self::frontend_url('/dashboard'), 'cta_label' => 'Track cash-out']
        );
    }

    public static function on_booking_payout_paid($booking_id)
    {
        $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
        $listing = get_post($listing_id);
        $owner = $listing ? get_userdata($listing->post_author) : null;
        if (!$listing || !$owner) {
            return;
        }
        $amount_cents = (int) get_post_meta($booking_id, 'owner_payout_amount_cents', true);
        self::send_directory_mail(
            $owner->user_email,
            sprintf('Your Connect767 payout was sent — %s', $listing->post_title),
            sprintf(
                "Hi %s,\n\nYour $%s USD payout for booking #%d has been marked paid. Check your selected payout destination and contact Connect767 support if it does not arrive within the provider's stated transfer time.\n\nTrack your bookings:\n%s",
                $owner->display_name ?: $owner->user_login,
                number_format($amount_cents / 100, 2),
                $booking_id,
                self::frontend_url('/dashboard')
            ),
            [],
            ['cta_url' => self::frontend_url('/dashboard'), 'cta_label' => 'View bookings']
        );
    }

    public static function on_vendor_order_paid($order_id)
    {
        $listing_id = (int) get_post_meta($order_id, 'listing_id', true);
        $product_id = (int) get_post_meta($order_id, 'product_id', true);
        $listing = get_post($listing_id);
        $product = get_post($product_id);
        $owner = $listing ? get_userdata($listing->post_author) : null;
        if (!$listing || !$product || !$owner) {
            return;
        }

        $gross = (int) get_post_meta($order_id, 'amount_cents', true);
        $fee = (int) get_post_meta($order_id, 'platform_fee_amount_cents', true);
        $payout = (int) get_post_meta($order_id, 'owner_payout_amount_cents', true);
        $buyer_email = sanitize_email((string) get_post_meta($order_id, 'buyer_email', true));

        self::send_directory_mail(
            $owner->user_email,
            sprintf('New paid storefront order — %s', $product->post_title),
            sprintf(
                "Hi %s,\n\nYou received a paid order for \"%s\" from your %s storefront.\n\nCustomer total: $%s USD\nConnect767 platform fee (10%% of product price): $%s USD\nYour payout: $%s USD\n\nReview delivery details and payout status in your dashboard:\n%s",
                $owner->display_name ?: $owner->user_login,
                $product->post_title,
                $listing->post_title,
                number_format($gross / 100, 2),
                number_format($fee / 100, 2),
                number_format($payout / 100, 2),
                self::frontend_url('/dashboard?products=' . $listing_id . '#products-services')
            ),
            self::reply_to($buyer_email),
            ['cta_url' => self::frontend_url('/dashboard?products=' . $listing_id . '#products-services'), 'cta_label' => 'Review order']
        );

        self::send_directory_mail(
            get_option('admin_email'),
            sprintf('Connect767 — Paid storefront order #%d — %s', $order_id, $product->post_title),
            sprintf(
                "Listing: %s\nOwner: %s\nGross: $%s USD\nConnect767 fee retained: $%s USD\nOwner payout due: $%s USD\n\nManage storefront payouts:\n%s",
                $listing->post_title,
                $owner->display_name ?: $owner->user_login,
                number_format($gross / 100, 2),
                number_format($fee / 100, 2),
                number_format($payout / 100, 2),
                admin_url('admin.php?page=connect767-storefront-payouts')
            ),
            self::reply_to($owner->user_email),
            ['cta_url' => admin_url('admin.php?page=connect767-storefront-payouts'), 'cta_label' => 'Manage payouts']
        );
    }

    public static function on_vendor_payout_paid($order_id)
    {
        $listing_id = (int) get_post_meta($order_id, 'listing_id', true);
        $product_id = (int) get_post_meta($order_id, 'product_id', true);
        $listing = get_post($listing_id);
        $product = get_post($product_id);
        $owner = $listing ? get_userdata($listing->post_author) : null;
        if (!$listing || !$owner) {
            return;
        }

        $payout = (int) get_post_meta($order_id, 'owner_payout_amount_cents', true);
        self::send_directory_mail(
            $owner->user_email,
            sprintf('Your storefront payout was sent — %s', $product ? $product->post_title : $listing->post_title),
            sprintf(
                "Hi %s,\n\nYour $%s USD payout for storefront order #%d has been marked paid. The Connect767 10%% platform fee was retained before this payout.\n\nTrack your sales:\n%s",
                $owner->display_name ?: $owner->user_login,
                number_format($payout / 100, 2),
                $order_id,
                self::frontend_url('/dashboard?products=' . $listing_id . '#products-services')
            ),
            [],
            ['cta_url' => self::frontend_url('/dashboard?products=' . $listing_id . '#products-services'), 'cta_label' => 'Track sales']
        );
    }
}
