<?php
/**
 * Private address-review queue and WooCommerce shipping verification audit.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_US_Address_Admin
{
    private const REVIEW_TYPE = 'c767_address_review';
    private const REVIEW_META = '_c767_address_review';
    private const RESOLUTION_META = '_c767_address_resolution';
    private const ORDER_META = '_c767_shipping_verification';
    private const HOLD_META = '_c767_shipping_verification_hold';
    private const REQUIRED_META = '_c767_shipping_verification_required';
    private const SETTINGS = 'c767_us_address_settings';
    private const ORDER_QUERY = 'c767_address_holds';
    private const USAGE_PREFIX = 'c767_us_addr_usage_';
    private const DAILY_BUDGET_PREFIX = 'c767_us_addr_budget_';
    private const LOB_MONTHLY_PREFIX = 'c767_us_addr_lob_verify_';
    private const LOB_MONTHLY_LIMIT = 300;
    private const PAGE = 'connect767-us-shipping-addresses';
    private const CRON = 'c767_us_address_review_cleanup';

    public static function init()
    {
        add_action('init', [__CLASS__, 'register_storage']);
        add_action(self::CRON, [__CLASS__, 'cleanup']);
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
        add_action('admin_menu', [__CLASS__, 'add_menu']);
        add_action('admin_post_c767_us_address_settings', [__CLASS__, 'save_settings']);
        add_action('admin_post_c767_us_address_decision', [__CLASS__, 'decide_review']);
        add_action('woocommerce_admin_order_data_after_shipping_address', [__CLASS__, 'render_order_status']);
        add_action('c767_us_address_lookup', [__CLASS__, 'record_lookup'], 10, 2);
        add_filter('woocommerce_order_data_store_cpt_get_orders_query', [__CLASS__, 'legacy_order_query'], 10, 2);
        add_filter('c767_us_address_daily_lookup_limit', [__CLASS__, 'daily_limit']);
        add_filter('c767_us_address_regions', [__CLASS__, 'limit_regions']);
    }

    public static function register_storage()
    {
        register_post_type(self::REVIEW_TYPE, [
            'public' => false,
            'show_ui' => false,
            'show_in_rest' => false,
            'rewrite' => false,
            'query_var' => false,
            'supports' => [],
        ]);
        if (!wp_next_scheduled(self::CRON)) {
            wp_schedule_event(time() + DAY_IN_SECONDS, 'daily', self::CRON);
        }
    }

    public static function register_routes()
    {
        register_rest_route('connect767/v1', '/shipping-address/review', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'request_review'],
            'permission_callback' => '__return_true',
        ]);
    }

    public static function request_review(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('us-address-review', 4, HOUR_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }

        $shipping = C767_US_Shipping_Address::postal_address((array) $request->get_param('shipping'));
        $email = sanitize_email((string) $request->get_param('email'));
        if (!self::reviewable($shipping) || !is_email($email)) {
            return new WP_Error('c767_invalid_review_address', 'Enter a U.S. street address, city, state, ZIP code, and a valid email to request review.', ['status' => 400]);
        }

        $secret = bin2hex(random_bytes(32));
        $id = wp_insert_post([
            'post_type' => self::REVIEW_TYPE,
            'post_status' => 'private',
            'post_title' => 'U.S. shipping address review',
            'meta_input' => [
                self::REVIEW_META => [
                    'address' => $shipping,
                    'email' => $email,
                    'reason' => self::note($request->get_param('reason'), 500),
                    'secret_hash' => self::secret_hash($secret),
                ],
                self::RESOLUTION_META => ['status' => 'pending'],
            ],
        ], true);
        if (!$id || is_wp_error($id)) {
            return new WP_Error('c767_address_review_failed', 'We could not save the review request. Please try again.', ['status' => 503]);
        }

        return new WP_REST_Response([
            'status' => 'manual_review',
            'reference' => self::reference($id),
            'reviewToken' => $id . '.' . $secret,
            'message' => 'Address review requested. Return to this checkout tab to check the result.',
        ], 201, ['Cache-Control' => 'private, no-store']);
    }

    private static function reviewable(array $address)
    {
        return C767_US_Shipping_Address::requires_verification($address)
            && C767_US_Shipping_Address::allowed_region($address['state'] ?? '')
            && !empty($address['address_1'])
            && !empty($address['city'])
            && preg_match('/^\d{5}(?:-\d{4})?$/D', $address['postcode'] ?? '');
    }

    private static function note($value, $limit = 1000)
    {
        $text = is_string($value) ? sanitize_textarea_field($value) : '';
        return wp_html_excerpt($text, $limit, '');
    }

    private static function secret_hash($secret)
    {
        return hash_hmac('sha256', $secret, wp_salt('auth'));
    }

    private static function reference($id)
    {
        return 'C767-ADR-' . (int) $id;
    }

    private static function find_review(array $address, $token)
    {
        if (!is_string($token) || !preg_match('/^([1-9]\d{0,17})\.([a-f0-9]{64})$/D', $token, $parts) || !self::reviewable($address)) {
            return null;
        }

        $post = get_post((int) $parts[1]);
        if (!$post || $post->post_type !== self::REVIEW_TYPE || $post->post_status !== 'private') {
            return null;
        }
        $review = get_post_meta($post->ID, self::REVIEW_META, true);
        $decision = get_post_meta($post->ID, self::RESOLUTION_META, true);
        if (
            !is_array($review) || !is_array($decision) || empty($review['address'])
            || !hash_equals($review['secret_hash'] ?? '', self::secret_hash($parts[2]))
        ) {
            return null;
        }
        if (!hash_equals(C767_WooCommerce::postal_address_hash($review['address']), C767_WooCommerce::postal_address_hash($address))) {
            return null;
        }

        return ['address' => $review['address'], 'decision' => $decision, 'reference' => self::reference($post->ID)];
    }

    public static function review_status(array $address, $token)
    {
        $review = self::find_review($address, $token);
        $decision = $review['decision'] ?? [];
        if (($decision['status'] ?? '') === 'approved' && (int) ($decision['expires'] ?? 0) < time()) {
            return 'expired';
        }
        return $decision['status'] ?? '';
    }

    public static function approved_review(array $address, $token)
    {
        $review = self::find_review($address, $token);
        $decision = $review['decision'] ?? [];
        if (($decision['status'] ?? '') !== 'approved' || (int) ($decision['expires'] ?? 0) < time()) {
            return null;
        }
        $manual = self::manual_evidence($review['address'], $decision['at'], $review['reference']);
        $manual['review_decision'] = array_intersect_key($decision, array_flip(['reviewer', 'reason', 'evidence', 'at']));
        return $manual;
    }

    private static function manual_evidence(array $address, $date, $reference = '')
    {
        $postal_only = preg_match('/\bP(?:OST)?\.?\s*O(?:FFICE)?\.?\s*BOX\b|\bGENERAL DELIVERY\b/i', $address['address_1'] ?? '')
            || in_array($address['state'] ?? '', ['AA', 'AE', 'AP'], true);
        return [
            'status' => 'manual_approved',
            'provider' => 'manual',
            'verified_at' => $date,
            'dpv' => '',
            'address' => $address,
            'original' => $address,
            'carrier_status' => $postal_only ? 'postal_only' : 'eligible_for_rate_check',
            'review_reference' => $reference,
        ];
    }

    public static function record_order_verification($order, array $evidence, array $original_shipping = [])
    {
        $address = (array) ($evidence['address'] ?? $order->get_address('shipping'));
        $audit = array_intersect_key($evidence, array_flip([
            'provider', 'verified_at', 'dpv', 'vacant', 'no_stat', 'record_type', 'classification',
            'po_box', 'military', 'general_delivery', 'carrier_status', 'carrier', 'review_reference', 'review_decision',
        ]));
        $audit['status'] = ($evidence['provider'] ?? '') === 'manual' ? 'manual_approved' : 'verified';
        $audit['address_hash'] = C767_WooCommerce::postal_address_hash($address);
        $audit['address'] = self::postal_fields($address);
        $entered_address = $evidence['original'] ?? $original_shipping;
        $audit['original'] = self::postal_fields($entered_address ?: $address);

        $previous = $order->get_meta(self::ORDER_META, true);
        $history = is_array($previous) ? (array) ($previous['history'] ?? []) : [];
        if (!empty($previous['address_hash']) && $previous['address_hash'] !== $audit['address_hash']) {
            $history[] = array_intersect_key($previous, array_flip([
                'address', 'original', 'verified_at', 'provider', 'dpv', 'review_reference', 'review_decision',
            ]));
        }
        $audit['history'] = array_slice($history, -10);
        $order->update_meta_data(self::ORDER_META, $audit);
        $order->update_meta_data(self::REQUIRED_META, 'yes');
    }

    private static function postal_fields(array $address)
    {
        return array_intersect_key($address, array_flip(['address_1', 'address_2', 'city', 'state', 'postcode', 'country']));
    }

    private static function settings()
    {
        return (array) get_option(self::SETTINGS, []);
    }

    public static function limit_regions($regions)
    {
        $selected = self::settings()['regions'] ?? [];
        return $selected ? array_values(array_intersect($regions, $selected)) : $regions;
    }

    public static function daily_limit($default)
    {
        $settings = self::settings();
        $limit = isset($settings['daily_limit']) ? min((int) $default, (int) $settings['daily_limit']) : (int) $default;
        $highest_rate = max((int) ($settings['suggest_cost'] ?? 0), (int) ($settings['verify_cost'] ?? 0));
        if (!empty($settings['daily_budget']) && $highest_rate > 0) {
            $limit = min($limit, intdiv((int) $settings['daily_budget'] * 1000, $highest_rate));
        }
        return max(0, $limit);
    }

    public static function claim_lookup($operation)
    {
        global $wpdb;
        $now = time();
        $default = defined('C767_US_ADDRESS_DAILY_LOOKUP_LIMIT') ? (int) C767_US_ADDRESS_DAILY_LOOKUP_LIMIT : 1000;
        $daily_limit = max(0, (int) apply_filters('c767_us_address_daily_lookup_limit', $default));
        $day = self::DAILY_BUDGET_PREFIX . gmdate('Ymd', $now);
        if (!in_array($operation, ['suggest', 'verify'], true) || !self::reserve_lookup($day, $daily_limit)) {
            return 'budget_exhausted';
        }
        if ($operation === 'suggest' || self::reserve_lookup(self::LOB_MONTHLY_PREFIX . gmdate('Ym', $now), self::LOB_MONTHLY_LIMIT)) {
            return 'ok';
        }
        // A rejected monthly reservation must not consume the allowance for suggestions.
        $wpdb->query($wpdb->prepare(
            "UPDATE {$wpdb->options} SET option_value = CAST(option_value AS UNSIGNED) - 1
             WHERE option_name = %s AND CAST(option_value AS UNSIGNED) > 0",
            $day
        ));
        return 'monthly_limit';
    }

    private static function reserve_lookup($key, $limit)
    {
        global $wpdb;
        if ($limit <= 0) {
            return false;
        }
        $wpdb->query($wpdb->prepare(
            "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, '0', 'no')",
            $key
        ));
        return 1 === $wpdb->query($wpdb->prepare(
            "UPDATE {$wpdb->options} SET option_value = CAST(option_value AS UNSIGNED) + 1
             WHERE option_name = %s AND CAST(option_value AS UNSIGNED) < %d",
            $key,
            $limit
        ));
    }

    public static function record_lookup($operation, $outcome)
    {
        global $wpdb;
        $operation = sanitize_key($operation);
        $outcome = sanitize_key($outcome);
        if (!in_array($operation, ['suggest', 'verify'], true) || !preg_match('/^(?:ok|timeout|invalid_request|invalid_response|budget_exhausted|monthly_limit|unconfigured|http_[1-5][0-9]{2})$/D', $outcome)) {
            return;
        }
        $key = self::USAGE_PREFIX . gmdate('Ymd') . '_' . $operation . '_' . $outcome;
        $wpdb->query($wpdb->prepare(
            "INSERT INTO {$wpdb->options} (option_name, option_value, autoload)
             VALUES (%s, '1', 'no')
             ON DUPLICATE KEY UPDATE option_value = CAST(option_value AS UNSIGNED) + 1",
            $key
        ));
    }

    public static function cleanup()
    {
        global $wpdb;
        $expired = get_posts([
            'post_type' => self::REVIEW_TYPE, 'post_status' => 'private', 'fields' => 'ids',
            'posts_per_page' => 200,
            'date_query' => [['before' => gmdate('Y-m-d H:i:s', time() - 30 * DAY_IN_SECONDS), 'column' => 'post_date_gmt']],
        ]);
        foreach ($expired as $id) {
            wp_delete_post($id, true);
        }
        $keep_since = [
            self::USAGE_PREFIX => gmdate('Ymd', time() - 30 * DAY_IN_SECONDS),
            self::DAILY_BUDGET_PREFIX => gmdate('Ymd', time() - 30 * DAY_IN_SECONDS),
            self::LOB_MONTHLY_PREFIX => gmdate('Ym', time() - 30 * DAY_IN_SECONDS),
        ];
        foreach ($keep_since as $prefix => $date) {
            $wpdb->query($wpdb->prepare(
                "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s AND option_name < %s",
                $wpdb->esc_like($prefix) . '%',
                $prefix . $date
            ));
        }
    }

    public static function add_menu()
    {
        $parent = current_user_can('manage_options') ? 'connect767-cms' : 'woocommerce';
        add_submenu_page($parent, 'Shipping Address Verification', 'Shipping Addresses', 'manage_woocommerce', self::PAGE, [__CLASS__, 'render']);
    }

    private static function manage()
    {
        if (!current_user_can('manage_woocommerce')) {
            wp_die('You do not have permission to manage shipping address reviews.', '', ['response' => 403]);
        }
    }

    private static function redirect($notice)
    {
        wp_safe_redirect(add_query_arg(['page' => self::PAGE, 'address_notice' => $notice], admin_url('admin.php')));
        exit;
    }

    public static function save_settings()
    {
        self::manage();
        check_admin_referer('c767_us_address_settings');
        $input = (array) wp_unslash($_POST['address_settings'] ?? []);
        $regions = preg_split('/[\s,]+/', strtoupper((string) ($input['regions'] ?? '')), -1, PREG_SPLIT_NO_EMPTY);
        $settings = ['regions' => array_slice(array_values(array_unique(preg_grep('/^[A-Z]{2}$/D', $regions))), 0, 60)];
        foreach (['daily_limit', 'daily_budget', 'suggest_cost', 'verify_cost'] as $key) {
            $value = trim((string) ($input[$key] ?? ''));
            if ($value !== '' && ctype_digit($value)) {
                $settings[$key] = min(1000000, (int) $value);
            }
        }
        if (!empty($settings['daily_budget']) && (empty($settings['suggest_cost']) || empty($settings['verify_cost']))) {
            self::redirect('budget_rates_required');
        }
        update_option(self::SETTINGS, $settings, false);
        self::redirect('settings_saved');
    }

    public static function decide_review()
    {
        self::manage();
        $id = absint($_POST['review_id'] ?? 0);
        $order_id = absint($_POST['order_id'] ?? 0);
        $review_key = sanitize_text_field(wp_unslash($_POST['review_key'] ?? ''));
        check_admin_referer('c767_us_address_decision_' . $id . '_' . $order_id . '_' . $review_key);
        $result = sanitize_key((string) ($_POST['decision'] ?? ''));
        $reason = self::note(wp_unslash($_POST['reason'] ?? ''));
        $evidence = self::note(wp_unslash($_POST['evidence'] ?? ''));
        if (!in_array($result, ['approved', 'rejected'], true) || $reason === '' || $evidence === '') {
            self::redirect('evidence_required');
        }

        $decision = [
            'status' => $result,
            'reason' => $reason,
            'evidence' => $evidence,
            'reviewer' => get_current_user_id(),
            'at' => gmdate('c'),
            'expires' => time() + 7 * DAY_IN_SECONDS,
        ];
        if ($order_id) {
            $order = function_exists('wc_get_order') ? wc_get_order($order_id) : false;
            if (
                !$order || !current_user_can('edit_shop_order', $order_id)
                || $order->get_meta(self::HOLD_META, true) !== 'yes'
                || !hash_equals(self::order_review_key($order), $review_key)
            ) {
                self::redirect('review_unavailable');
            }
            $address = $order->get_address('shipping');
            $manual = self::manual_evidence($address, $decision['at']);
            if ($result !== 'approved' || !self::reviewable($address)) {
                self::redirect('review_unavailable');
            }
            foreach ($order->get_items('shipping') as $shipping_item) {
                if (!C767_WooCommerce::shipping_service_allowed($manual, $shipping_item->get_method_id(), $shipping_item->get_method_title())) {
                    self::redirect('carrier_unavailable');
                }
            }
            $manual['review_decision'] = array_intersect_key($decision, array_flip(['reviewer', 'reason', 'evidence', 'at']));
            self::record_order_verification($order, $manual, $address);
            $order->delete_meta_data(self::HOLD_META);
            $order->add_order_note(sprintf('Shipping address approved by user #%d. Reason: %s. Evidence: %s', $decision['reviewer'], $reason, $evidence));
            $order->save();
            self::redirect('review_saved');
        }

        $post = get_post($id);
        $review = get_post_meta($id, self::REVIEW_META, true);
        $previous = get_post_meta($id, self::RESOLUTION_META, true);
        if (!$post || $post->post_type !== self::REVIEW_TYPE || $post->post_status !== 'private' || ($previous['status'] ?? '') !== 'pending') {
            self::redirect('review_unavailable');
        }
        if ($result === 'approved' && !self::reviewable($review['address'] ?? [])) {
            self::redirect('review_unavailable');
        }
        if (!update_post_meta($id, self::RESOLUTION_META, $decision, $previous)) {
            self::redirect('review_unavailable');
        }
        self::redirect('review_saved');
    }

    private static function address_text(array $address)
    {
        return implode(', ', array_filter(array_map('strval', [
            $address['address_1'] ?? '', $address['address_2'] ?? '', $address['city'] ?? '',
            $address['state'] ?? '', $address['postcode'] ?? '', $address['country'] ?? '',
        ])));
    }

    private static function order_review_key($order)
    {
        $fields = [C767_WooCommerce::postal_address_hash($order->get_address('shipping'))];
        foreach ($order->get_items('shipping') as $item) {
            $fields[] = [$item->get_method_id(), $item->get_method_title()];
        }
        return self::secret_hash(wp_json_encode($fields));
    }

    private static function decision_form($id, $order_id = 0, $review_key = '')
    {
        ?>
        <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
            <?php wp_nonce_field('c767_us_address_decision_' . $id . '_' . $order_id . '_' . $review_key); ?>
            <input type="hidden" name="action" value="c767_us_address_decision">
            <input type="hidden" name="review_id" value="<?php echo esc_attr($id); ?>">
            <input type="hidden" name="order_id" value="<?php echo esc_attr($order_id); ?>">
            <input type="hidden" name="review_key" value="<?php echo esc_attr($review_key); ?>">
            <p><label>Decision reason<br><textarea name="reason" maxlength="1000" rows="2" required></textarea></label></p>
            <p><label>Supporting evidence and carrier checks<br><textarea name="evidence" maxlength="1000" rows="2" required></textarea></label></p>
            <button class="button button-primary" name="decision" value="approved">Approve address</button>
            <?php if (!$order_id) : ?><button class="button" name="decision" value="rejected">Reject address</button><?php endif; ?>
        </form>
        <?php
    }

    public static function render_order_status($order)
    {
        if (!current_user_can('manage_woocommerce') || $order->get_meta(self::REQUIRED_META, true) !== 'yes') {
            return;
        }
        $audit = $order->get_meta(self::ORDER_META, true) ?: [];
        $held = $order->get_meta(self::HOLD_META, true) === 'yes';
        $status = $held ? 'Manual review required' : str_replace('_', ' ', ($audit['status'] ?? 'Verification required'));
        echo '<p><strong>Address verification</strong><br>' . esc_html(ucfirst($status)) . '</p>';
        foreach (['provider' => 'Provider', 'verified_at' => 'Verified at (UTC)', 'dpv' => 'DPV result',
            'classification' => 'Address type', 'carrier_status' => 'Carrier eligibility', 'carrier' => 'Service', 'review_reference' => 'Review reference'] as $key => $label) {
            if (!empty($audit[$key])) {
                echo '<p><strong>' . esc_html($label) . '</strong><br>' . esc_html($audit[$key]) . '</p>';
            }
        }
        if (!empty($audit['address'])) {
            echo '<p><strong>Original address</strong><br>' . esc_html(self::address_text($audit['original'] ?? [])) . '</p>';
            echo '<p><strong>Verified address</strong><br>' . esc_html(self::address_text($audit['address'])) . '</p>';
            foreach ($audit['history'] ?? [] as $previous) {
                echo '<p><strong>Prior verification</strong><br>' . esc_html(($previous['verified_at'] ?? '') . ' · ' . self::address_text($previous['address'] ?? [])) . '</p>';
            }
        }
        if (!empty($audit['review_decision'])) {
            $review = $audit['review_decision'];
            echo '<p><strong>Manual approval by ' . esc_html('user #' . ($review['reviewer'] ?? '')) . '</strong><br>'
                . esc_html($review['reason'] ?? '') . '<br>' . esc_html($review['evidence'] ?? '') . '</p>';
        }
        if ($held) {
            $url = add_query_arg(['page' => self::PAGE, 'review_order' => $order->get_id()], admin_url('admin.php'));
            echo '<p><a href="' . esc_url($url) . '">Review the current address</a></p>';
        }
    }

    public static function render()
    {
        self::manage();
        $settings = self::settings();
        $config = C767_US_Shipping_Address::checkout_config();
        $notices = [
            'settings_saved' => 'Shipping address settings saved.',
            'review_saved' => 'The address decision was recorded.',
            'evidence_required' => 'Enter a reason and supporting evidence.',
            'budget_rates_required' => 'Enter both lookup rates before setting a daily spending limit.',
            'review_unavailable' => 'This address is no longer eligible for review. Refresh the queue and check the current address.',
            'carrier_unavailable' => 'Choose an eligible shipping service before approving the address.',
        ];
        $notice = $notices[sanitize_key((string) ($_GET['address_notice'] ?? ''))] ?? '';

        echo '<div class="wrap"><h1>Shipping Address Verification</h1>';
        if ($notice) {
            echo '<div class="notice notice-info"><p>' . esc_html($notice) . '</p></div>';
        }
        echo '<p>Checkout verification ' . (!empty($config['required']) ? 'enabled' : 'disabled')
            . ' · Lob autocomplete ' . (!empty($config['autocomplete']) ? 'configured' : 'unavailable') . '</p>';
        $review_order = absint($_GET['review_order'] ?? 0);
        if ($review_order && function_exists('wc_get_order')) {
            $order = wc_get_order($review_order);
            if ($order && current_user_can('edit_shop_order', $review_order) && $order->get_meta(self::HOLD_META, true) === 'yes') {
                echo '<h2>' . esc_html('Held order #' . $order->get_order_number()) . '</h2>';
                echo '<p>' . esc_html(self::address_text($order->get_address('shipping'))) . '</p>';
                self::decision_form(0, $review_order, self::order_review_key($order));
            }
        }
        self::render_queue();
        self::render_held_orders();
        self::render_usage($settings);
        self::render_settings($settings);
        echo '</div>';
    }

    public static function legacy_order_query($query, $variables)
    {
        if (!empty($variables[self::ORDER_QUERY])) {
            $query['meta_query'][] = ['key' => self::HOLD_META, 'value' => 'yes'];
        }
        return $query;
    }

    private static function render_held_orders()
    {
        if (!function_exists('wc_get_orders')) {
            return;
        }
        $page = max(1, absint($_GET['held_page'] ?? 1));
        $query = ['limit' => 20, 'paged' => $page, 'paginate' => true];
        $order_util = '\Automattic\WooCommerce\Utilities\OrderUtil';
        if (class_exists($order_util) && $order_util::custom_orders_table_usage_is_enabled()) {
            $query['meta_query'] = [['key' => self::HOLD_META, 'value' => 'yes']];
        } else {
            $query[self::ORDER_QUERY] = true;
        }
        $results = wc_get_orders($query);
        echo '<h2>Orders held for address review</h2>';
        if (empty($results->orders)) {
            echo '<p>There are no orders awaiting address verification.</p>';
            return;
        }
        echo '<ul>';
        foreach ($results->orders as $order) {
            $url = add_query_arg(['page' => self::PAGE, 'review_order' => $order->get_id()], admin_url('admin.php'));
            echo '<li><a href="' . esc_url($url) . '">' . esc_html('Review order #' . $order->get_order_number()) . '</a> · '
                . esc_html(self::address_text($order->get_address('shipping'))) . '</li>';
        }
        echo '</ul>';
        if ($page > 1) {
            echo '<p><a href="' . esc_url(add_query_arg('held_page', $page - 1)) . '">Previous held orders</a></p>';
        }
        if ($page < $results->max_num_pages) {
            echo '<p><a href="' . esc_url(add_query_arg('held_page', $page + 1)) . '">More held orders</a></p>';
        }
    }

    private static function render_queue()
    {
        $page = max(1, absint($_GET['review_page'] ?? 1));
        $reviews = new WP_Query([
            'post_type' => self::REVIEW_TYPE, 'post_status' => 'private', 'posts_per_page' => 20, 'paged' => $page,
        ]);
        echo '<h2 id="c767-address-review-title">Customer review requests</h2>';
        echo '<div role="region" aria-labelledby="c767-address-review-title" tabindex="0" style="max-width:100%;overflow-x:auto">';
        echo '<table class="widefat striped" style="min-width:560px;overflow-wrap:anywhere"><thead><tr><th>Request</th><th>Customer address</th><th>Decision</th></tr></thead><tbody>';
        if (!$reviews->posts) {
            echo '<tr><td colspan="3">There are no address review requests.</td></tr>';
        }
        foreach ($reviews->posts as $post) {
            $review = get_post_meta($post->ID, self::REVIEW_META, true);
            $decision = get_post_meta($post->ID, self::RESOLUTION_META, true);
            echo '<tr><td><strong>' . esc_html(self::reference($post->ID)) . '</strong><br>' . esc_html(get_post_time('Y-m-d H:i', true, $post)) . ' UTC</td>';
            echo '<td>' . esc_html(self::address_text($review['address'] ?? [])) . '<br>' . esc_html($review['email'] ?? '') . '<br>' . esc_html($review['reason'] ?? '') . '</td><td>';
            if (($decision['status'] ?? '') === 'pending') {
                self::decision_form($post->ID);
            } else {
                echo '<strong>' . esc_html(ucfirst($decision['status'] ?? 'Unavailable')) . '</strong><br>';
                echo esc_html(($decision['at'] ?? '') . ' · User #' . ($decision['reviewer'] ?? '')) . '<br>';
                echo esc_html($decision['reason'] ?? '') . '<br>' . esc_html($decision['evidence'] ?? '');
            }
            echo '</td></tr>';
        }
        echo '</tbody></table></div>';
        if ($page > 1) {
            echo '<p><a href="' . esc_url(add_query_arg('review_page', $page - 1)) . '">Previous reviews</a></p>';
        }
        if ($page < $reviews->max_num_pages) {
            echo '<p><a href="' . esc_url(add_query_arg('review_page', $page + 1)) . '">More reviews</a></p>';
        }
    }

    private static function render_usage(array $settings)
    {
        global $wpdb;
        $verifications = (int) $wpdb->get_var($wpdb->prepare(
            "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s",
            self::LOB_MONTHLY_PREFIX . gmdate('Ym')
        ));
        echo '<p><strong>Lob free-tier verification requests this month (UTC)</strong><br>'
            . esc_html(sprintf('%d of %d used by this site', $verifications, self::LOB_MONTHLY_LIMIT)) . '</p>';
        $prefix = self::USAGE_PREFIX . gmdate('Ymd') . '_';
        $rows = $wpdb->get_results($wpdb->prepare(
            "SELECT option_name, option_value FROM {$wpdb->options} WHERE option_name LIKE %s ORDER BY option_name",
            $wpdb->esc_like($prefix) . '%'
        ));
        $cents = 0.0;
        echo '<h2>Provider activity today (UTC)</h2><table class="widefat striped"><thead><tr><th>Operation</th><th>Result</th><th>Count</th></tr></thead><tbody>';
        if (!$rows) {
            echo '<tr><td colspan="3">No provider activity recorded today.</td></tr>';
        }
        foreach ($rows as $row) {
            [$operation, $outcome] = explode('_', substr($row->option_name, strlen($prefix)), 2);
            $count = (int) $row->option_value;
            if (!in_array($outcome, ['unconfigured', 'invalid_request', 'budget_exhausted', 'monthly_limit'], true)) {
                $cents += $count * (int) ($settings[$operation . '_cost'] ?? 0) / 1000;
            }
            echo '<tr><td>' . esc_html($operation) . '</td><td>' . esc_html(str_replace('_', ' ', $outcome)) . '</td><td>' . esc_html($count) . '</td></tr>';
        }
        echo '</tbody></table>';
        if (!empty($settings['suggest_cost']) && !empty($settings['verify_cost'])) {
            echo '<p>Estimated usage at configured rates ' . esc_html(sprintf('$%.2f USD', $cents / 100)) . '.</p>';
        }
    }

    private static function render_settings(array $settings)
    {
        ?>
        <h2>Coverage and lookup limits</h2>
        <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
            <?php wp_nonce_field('c767_us_address_settings'); ?>
            <input type="hidden" name="action" value="c767_us_address_settings">
            <p><label>Allowed state codes <input name="address_settings[regions]" type="text" value="<?php echo esc_attr(implode(', ', $settings['regions'] ?? [])); ?>"></label><br>Leave blank to use the server's supported states.</p>
            <?php foreach (['daily_limit' => 'Daily lookup limit', 'daily_budget' => 'Daily spending cap (USD cents)', 'suggest_cost' => 'Autocomplete cost per 1,000 lookups (USD cents)', 'verify_cost' => 'Verification cost per 1,000 lookups (USD cents)'] as $key => $label) : ?>
                <p><label><?php echo esc_html($label); ?> <input name="address_settings[<?php echo esc_attr($key); ?>]" type="number" min="0" max="1000000" value="<?php echo esc_attr($settings[$key] ?? ''); ?>"></label></p>
            <?php endforeach; ?>
            <?php submit_button('Save address settings'); ?>
        </form>
        <?php
    }
}
