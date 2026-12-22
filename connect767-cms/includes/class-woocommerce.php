<?php
/**
 * WooCommerce integration. Everything here is a no-op if WooCommerce isn't
 * active — the rest of the site (listings, blog, uniforms) doesn't depend
 * on it.
 *
 *  - Adds an "icon" field to product categories (Remix Icon class name,
 *    e.g. ri-t-shirt-line) so the shop page's category pills have icons,
 *    exposed via the woocommerce_rest_prepare_product_cat filter to match
 *    what src/lib/mappers.js's mapWcCategory expects at wc.acf.icon.
 *
 *  - POST /connect767/v1/checkout — headless checkout bridge. Takes cart
 *    items from the React cart drawer, creates a real WooCommerce order,
 *    and returns the order's native "pay for order" URL so the browser can
 *    be redirected there to complete payment through whatever gateways are
 *    configured in WooCommerce (Stripe, PayPal, etc.) — building a second,
 *    custom payment flow isn't necessary or wise; WooCommerce already
 *    solves that well.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_WooCommerce
{
    const NAMESPACE_ = 'connect767/v1';
    const READY_MADE_CATEGORY_SLUG = 'ready-made-designs';
    const READY_MADE_META = '_c767_ready_made';
    const UNIFORM_CATEGORY_META = '_c767_uniform_category';
    const UNIFORM_KIT_CONTENTS_META = '_c767_uniform_kit_contents';
    const UNIFORM_SOCKS_INCLUDED_META = '_c767_uniform_socks_included';
    const PRODUCTION_TIMELINE_META = '_c767_production_timeline';
    const STORE_AVAILABILITY_META = '_c767_store_availability';
    const SHOP_CACHE_VERSION_OPTION = 'c767_shop_cache_version';
    const SHOP_CACHE_TTL = 300;
    private const HOSTED_CHECKOUT_META = '_c767_hosted_shop_checkout';
    private static $hosted_return_order_id = 0;
    private const EMAIL_ORDER_DETAILS_TEMPLATES = [
        'emails/email-order-details.php' => false,
        'emails/plain/email-order-details.php' => true,
    ];

    private static $email_order_details_buffers = [];

    public static function init()
    {
        if (!class_exists('WooCommerce')) {
            return;
        }

        add_filter('wc_get_template', [__CLASS__, 'branded_email_template'], 20, 2);
        add_action('woocommerce_before_template_part', [__CLASS__, 'start_email_order_details'], PHP_INT_MAX, 4);
        add_action('woocommerce_after_template_part', [__CLASS__, 'finish_email_order_details'], PHP_INT_MIN);

        add_action('woocommerce_before_order_object_save', [__CLASS__, 'hold_unverified_shipping'], 20);
        add_action('woocommerce_before_pay_action', [__CLASS__, 'validate_order_pay_address']);
        add_action('woocommerce_checkout_create_order', [__CLASS__, 'verify_native_order_address']);
        add_action('woocommerce_store_api_checkout_order_processed', [__CLASS__, 'verify_store_api_order_address']);

        add_action('product_cat_add_form_fields', [__CLASS__, 'render_icon_field_add']);
        add_action('product_cat_edit_form_fields', [__CLASS__, 'render_icon_field_edit']);
        add_action('created_product_cat', [__CLASS__, 'save_icon_field']);
        add_action('edited_product_cat', [__CLASS__, 'save_icon_field']);
        add_action('created_product_cat', [__CLASS__, 'invalidate_shop_cache']);
        add_action('edited_product_cat', [__CLASS__, 'invalidate_shop_cache']);
        add_action('delete_product_cat', [__CLASS__, 'invalidate_shop_cache']);

        add_filter('woocommerce_rest_prepare_product_cat', [__CLASS__, 'inject_icon_into_rest'], 10, 3);
        add_filter('woocommerce_rest_prepare_product_object', [__CLASS__, 'inject_fallback_image'], 10, 3);
        register_post_meta('product', 'fallback_image', [
            'show_in_rest' => true,
            'single' => true,
            'type' => 'string',
            'auth_callback' => function () {
                return current_user_can('edit_posts');
            },
        ]);

        add_action('woocommerce_product_options_general_product_data', [__CLASS__, 'render_ready_made_product_fields']);
        add_action('woocommerce_process_product_meta', [__CLASS__, 'save_ready_made_product_fields']);
        add_action('woocommerce_new_product', [__CLASS__, 'invalidate_shop_cache']);
        add_action('woocommerce_update_product', [__CLASS__, 'invalidate_shop_cache']);
        add_action('woocommerce_product_set_stock', [__CLASS__, 'invalidate_shop_cache']);
        add_action('woocommerce_variation_set_stock', [__CLASS__, 'invalidate_shop_cache']);
        add_action('woocommerce_product_set_stock_status', [__CLASS__, 'invalidate_shop_cache']);
        add_action('before_delete_post', [__CLASS__, 'invalidate_deleted_product']);
        C767_Ready_Made_Artwork::init();

        add_filter('woocommerce_email_enabled_customer_on_hold_order', [__CLASS__, 'disable_standard_quote_on_hold_email'], 20, 2);
        add_action('woocommerce_order_status_changed', [__CLASS__, 'link_paid_hosted_order'], 10, 4);
        add_action('before_woocommerce_pay_form', [__CLASS__, 'render_hosted_checkout_return']);
        add_action('woocommerce_thankyou', [__CLASS__, 'render_hosted_checkout_return'], 20);
        add_action('wp_footer', [__CLASS__, 'render_hosted_receipt_return']);
        add_filter('woocommerce_get_cancel_order_url', [__CLASS__, 'hosted_cancel_redirect'], 10, 3);
        add_filter('woocommerce_get_cancel_order_url_raw', [__CLASS__, 'hosted_cancel_redirect'], 10, 3);

        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    /** Use the common layout while WooCommerce renders the native message body. */
    public static function branded_email_template($template, $template_name)
    {
        if (!in_array($template_name, ['emails/email-header.php', 'emails/email-footer.php'], true)
            || !is_callable(['C767_Notifications', 'email_layout_open'])
            || !is_callable(['C767_Notifications', 'email_layout_close'])
        ) {
            return $template;
        }

        $base = C767_PLUGIN_DIR . 'templates/woocommerce/';
        if (!is_readable($base . 'emails/email-header.php') || !is_readable($base . 'emails/email-footer.php')) {
            return $template;
        }

        return $base . $template_name;
    }

    /** Format just the date in WooCommerce's native order heading. */
    public static function start_email_order_details($template_name, $template_path, $located, $args)
    {
        if (!isset(self::EMAIL_ORDER_DETAILS_TEMPLATES[$template_name])) {
            return;
        }

        $order = $args['order'] ?? null;
        $date = $order instanceof WC_Order ? $order->get_date_created() : null;
        if (!$date) {
            self::$email_order_details_buffers[] = null;
            return;
        }

        $formatted_date = wc_format_datetime($date, 'm/d/Y');
        if (self::EMAIL_ORDER_DETAILS_TEMPLATES[$template_name]) {
            $number = preg_quote((string) $order->get_order_number(), '~');
            $old_date = preg_quote(wc_format_datetime($date), '~');
            $pattern = '~^([^\r\n]*' . $number . '\]?) \(' . $old_date . '\)(?=\r?$)~imu';
            $replacement = '${1} — ' . $formatted_date;
        } else {
            $timestamp = preg_quote($date->format('c'), '~');
            $pattern = '~ \((<time datetime="' . $timestamp . '">)[^<]*(</time>)\)~i';
            $replacement = ' — ${1}' . $formatted_date . '${2}';
        }

        ob_start(static function ($output) use ($pattern, $replacement) {
            return preg_replace($pattern, $replacement, $output, 1) ?? $output;
        });
        self::$email_order_details_buffers[] = ob_get_level();
    }

    public static function finish_email_order_details($template_name)
    {
        if (isset(self::EMAIL_ORDER_DETAILS_TEMPLATES[$template_name])
            && array_pop(self::$email_order_details_buffers) === ob_get_level()
        ) {
            ob_end_flush();
        }
    }

    public static function invalidate_shop_cache()
    {
        update_option(self::SHOP_CACHE_VERSION_OPTION, (string) microtime(true), false);
    }

    public static function invalidate_deleted_product($post_id)
    {
        if (get_post_type($post_id) === 'product' || get_post_type($post_id) === 'product_variation') {
            self::invalidate_shop_cache();
        }
    }

    private static function shop_cache_key($scope)
    {
        $version = (string) get_option(self::SHOP_CACHE_VERSION_OPTION, '1');
        return 'c767_shop_' . md5($version . '|' . $scope);
    }

    private static function public_shop_response($payload)
    {
        $response = rest_ensure_response($payload);
        $response->header('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        return $response;
    }

    public static function uniform_category_options()
    {
        return [
            '' => 'Choose a category',
            'soccer' => 'Soccer',
            'basketball' => 'Basketball',
            'netball' => 'Netball',
            'cricket' => 'Cricket',
            'goalkeeper' => 'Goalkeeper',
            'other' => 'Clothing & Other',
        ];
    }

    public static function store_availability_options()
    {
        return [
            'both' => 'Both stores',
            'dominica' => 'Dominica only',
            'united_states' => 'United States only',
        ];
    }

    public static function minimum_order_quantity_for_category($category)
    {
        $minimums = [
            'soccer' => 22,
            'basketball' => 10,
            'netball' => 10,
            'cricket' => 20,
            'goalkeeper' => 1,
            'other' => 10,
        ];
        $category = sanitize_key((string) $category);
        return $minimums[$category] ?? 1;
    }

    /** Quote requests use a dedicated confirmation instead of WooCommerce's payment-on-hold wording. */
    public static function disable_standard_quote_on_hold_email($enabled, $order)
    {
        return $order instanceof WC_Order && $order->get_meta('_c767_quote_request') === 'yes'
            ? false
            : $enabled;
    }

    private static function quote_request_reference(WC_Order $order)
    {
        return 'C767-Q-' . $order->get_order_number();
    }

    private static function quote_request_location(WC_Order $order)
    {
        $country_code = (string) $order->get_shipping_country();
        $countries = function_exists('WC') && WC()->countries ? WC()->countries->get_countries() : [];
        $parts = array_filter([
            $order->get_shipping_city(),
            $order->get_shipping_state(),
            $countries[$country_code] ?? $country_code,
        ]);
        return implode(', ', array_unique($parts));
    }

    private static function quote_request_email_html(WC_Order $order)
    {
        $items = [];
        $ready_made_quantity = 0;
        foreach ($order->get_items('line_item') as $item) {
            $quantity = max(1, (int) $item->get_quantity());
            $items[] = esc_html($item->get_name()) . ' &times; ' . $quantity;
            $product = $item->get_product();
            if (self::is_ready_made_product($product)) {
                $ready_made_quantity += $quantity;
            }
        }

        $extras = json_decode((string) $order->get_meta('_c767_ready_made_extras'), true);
        $extras = is_array($extras) ? $extras : [];
        $files = C767_Ready_Made_Artwork::order_file_summaries($order);
        $collar = json_decode((string) $order->get_meta('_c767_ready_made_collar_attachment'), true);
        if (is_array($collar) && !empty($collar['name'])) {
            $files[] = [
                'name' => sanitize_file_name((string) $collar['name']),
                'kind' => 'collar',
                'productTitle' => '',
                'notes' => 'Inside-collar logo or message artwork.',
            ];
        }

        $summary_rows = [
            ['Request number', self::quote_request_reference($order)],
            ['Items', implode('<br>', $items)],
        ];
        if ($ready_made_quantity > 0) {
            $summary_rows[] = ['Full uniforms', $ready_made_quantity . ' kit' . ($ready_made_quantity === 1 ? '' : 's')];
        }
        if (!empty($extras['supporter_quantity'])) {
            $quantity = (int) $extras['supporter_quantity'];
            $summary_rows[] = ['Supporter jerseys', $quantity . ' shirt' . ($quantity === 1 ? '' : 's')];
        }
        $fit_type = (string) $order->get_meta('Ready-Made Fit Type');
        if ($fit_type !== '') {
            $summary_rows[] = ['Fit type', esc_html($fit_type)];
        }
        $location = self::quote_request_location($order);
        if ($location !== '') {
            $summary_rows[] = ['Delivery', esc_html($location)];
        }

        $summary_html = '<table role="presentation" style="width:100%;margin:12px 0 0;border-collapse:collapse;border:1px solid #e7e1d7;font-size:14px;">';
        foreach ($summary_rows as $row) {
            $summary_html .= '<tr><td style="padding:11px 13px;border-bottom:1px solid #ece6dc;color:#68716c;vertical-align:top;">' . esc_html($row[0]) . '</td>'
                . '<td style="padding:11px 13px;border-bottom:1px solid #ece6dc;font-weight:700;text-align:right;vertical-align:top;">' . wp_kses_post($row[1]) . '</td></tr>';
        }
        $summary_html .= '</table>';

        $files_html = '';
        if ($files) {
            $files_html = '<h2 style="margin:26px 0 10px;color:#006a46;font-family:Arial,sans-serif;font-size:12px;letter-spacing:.13em;text-transform:uppercase;">Files included with your request &middot; ' . count($files) . '</h2>';
            foreach ($files as $file) {
                $kind = (string) ($file['kind'] ?? 'other');
                $label = $kind === 'team' ? 'Team Logo' : ($kind === 'sponsor' ? 'Sponsor' : ($kind === 'collar' ? 'Inside-Collar File' : 'Other File'));
                $detail = (string) ($file['notes'] ?? '');
                if (!empty($file['productTitle'])) {
                    $detail = (string) $file['productTitle'] . ($detail !== '' ? ' &middot; ' . $detail : '');
                }
                $files_html .= '<div style="margin:0 0 9px;padding:13px 14px;border:1px solid #e4ded2;border-radius:12px;background:#ffffff;">'
                    . '<strong style="display:block;color:#172019;font-size:14px;">' . esc_html($file['name']) . '</strong>'
                    . '<span style="display:block;margin-top:3px;color:#68716c;font-size:12px;line-height:1.45;">' . esc_html($label) . ($detail !== '' ? ' &middot; ' . wp_kses_post($detail) : '') . '</span></div>';
            }
            $files_html .= '<p style="margin:11px 0 0;color:#68716c;font-size:12px;line-height:1.55;">For security, uploaded files are not attached directly to this email. They remain protected in Connect767 and are available only to authorized staff reviewing your request.</p>';
        }

        return '<p style="margin:0 0 16px;">Thanks &mdash; your uniform quote request has been received. Our team will review the order details and the files you supplied, then contact you with pricing and the next steps.</p>'
            . '<div style="margin:20px 0;padding:16px 18px;border:1px solid #b8dfcd;border-radius:14px;background:#eaf6f0;">'
            . '<strong style="display:block;color:#00573b;font-size:14px;">Quote requested &mdash; no payment taken</strong>'
            . '<span style="display:block;margin-top:3px;color:#3e5b4d;font-size:12px;line-height:1.45;">Production has not started. We will confirm the quote before requesting payment.</span></div>'
            . '<h2 style="margin:26px 0 10px;color:#006a46;font-family:Arial,sans-serif;font-size:12px;letter-spacing:.13em;text-transform:uppercase;">Quote summary</h2>'
            . $summary_html . $files_html
            . '<div style="margin:24px 0 0;padding:15px 17px;border-left:3px solid #ef5a3c;background:#fbf4ea;color:#4c4b45;font-size:13px;line-height:1.6;">'
            . '<strong>What happens next?</strong><br>Connect767 will verify the artwork, quantities, production options and shipping. You will receive the completed quote by email before any payment or production begins.</div>';
    }

    private static function send_quote_request_confirmation(WC_Order $order)
    {
        if ($order->get_meta('_c767_quote_email_sent') === 'yes') {
            return true;
        }
        $recipient = sanitize_email((string) $order->get_billing_email());
        if (!$recipient || !is_email($recipient)) {
            return false;
        }
        $name = trim((string) $order->get_billing_first_name());
        if ($name === '') {
            $name = 'there';
        }
        $reference = self::quote_request_reference($order);
        $sent = C767_Notifications::send_branded_mail(
            $recipient,
            'We received your Connect767 quote request — ' . $reference,
            self::quote_request_email_html($order),
            [],
            [
                'heading' => 'Hi ' . $name . ',',
                'cta_url' => $order->get_view_order_url(),
                'cta_label' => 'View quote request',
                'preheader' => 'Quote requested — no payment taken. ' . $reference,
                'html' => true,
            ]
        );
        if ($sent) {
            $order->update_meta_data('_c767_quote_email_sent', 'yes');
            $order->add_order_note('Quote request confirmation emailed to ' . $recipient . '.', false);
            $order->save();
        }
        return $sent;
    }

    public static function render_ready_made_product_fields()
    {
        echo '<div class="options_group">';
        woocommerce_wp_select([
            'id' => self::STORE_AVAILABILITY_META,
            'label' => 'Store availability',
            'description' => 'Choose which Connect767 storefront can display and sell this product. Existing products default to Both stores.',
            'desc_tip' => true,
            'options' => self::store_availability_options(),
            'value' => self::store_availability_for_product(wc_get_product(get_the_ID())),
        ]);
        woocommerce_wp_checkbox([
            'id' => self::READY_MADE_META,
            'label' => 'Ready-Made Uniform Design',
            'description' => 'Display this product on the Ready-Made Designs shop page and enforce its team-order minimum.',
        ]);
        woocommerce_wp_select([
            'id' => self::UNIFORM_CATEGORY_META,
            'label' => 'Uniform category',
            'description' => 'Controls the minimum order quantity used by the storefront and checkout.',
            'desc_tip' => true,
            'options' => self::uniform_category_options(),
        ]);
        woocommerce_wp_text_input([
            'id' => self::UNIFORM_KIT_CONTENTS_META,
            'label' => 'Uniform kit contents',
            'description' => 'Enter only the confirmed garments included with this kit.',
            'desc_tip' => true,
        ]);
        woocommerce_wp_select([
            'id' => self::UNIFORM_SOCKS_INCLUDED_META,
            'label' => 'Socks included',
            'options' => ['' => 'Not confirmed', 'yes' => 'Included', 'no' => 'Not included'],
        ]);
        woocommerce_wp_text_input([
            'id' => self::PRODUCTION_TIMELINE_META,
            'label' => 'Production timeline',
            'description' => 'Enter the confirmed production time for this ready-made design, excluding shipping time.',
            'desc_tip' => true,
        ]);
        echo '</div>';
    }

    public static function save_ready_made_product_fields($product_id)
    {
        if (!current_user_can('edit_post', $product_id)) {
            return;
        }

        $ready_made = isset($_POST[self::READY_MADE_META]) ? 'yes' : 'no';
        $category = isset($_POST[self::UNIFORM_CATEGORY_META])
            ? sanitize_key(wp_unslash($_POST[self::UNIFORM_CATEGORY_META]))
            : '';
        if (!array_key_exists($category, self::uniform_category_options())) {
            $category = '';
        }

        $store_availability = isset($_POST[self::STORE_AVAILABILITY_META])
            ? sanitize_key(wp_unslash($_POST[self::STORE_AVAILABILITY_META]))
            : 'both';
        if (!array_key_exists($store_availability, self::store_availability_options())) {
            $store_availability = 'both';
        }

        update_post_meta($product_id, self::READY_MADE_META, $ready_made);
        update_post_meta($product_id, self::UNIFORM_CATEGORY_META, $ready_made === 'yes' ? $category : '');
        update_post_meta($product_id, self::STORE_AVAILABILITY_META, $store_availability);
        foreach ([self::UNIFORM_KIT_CONTENTS_META, self::PRODUCTION_TIMELINE_META] as $field) {
            if (isset($_POST[$field]) && is_string($_POST[$field])) {
                update_post_meta($product_id, $field, sanitize_text_field(wp_unslash($_POST[$field])));
            }
        }
        if (isset($_POST[self::UNIFORM_SOCKS_INCLUDED_META]) && is_string($_POST[self::UNIFORM_SOCKS_INCLUDED_META])) {
            $socks = wp_unslash($_POST[self::UNIFORM_SOCKS_INCLUDED_META]);
            update_post_meta($product_id, self::UNIFORM_SOCKS_INCLUDED_META, in_array($socks, ['yes', 'no'], true) ? $socks : '');
        }

        $term = term_exists(self::READY_MADE_CATEGORY_SLUG, 'product_cat');
        if (!$term && $ready_made === 'yes') {
            $term = wp_insert_term('Ready-Made Designs', 'product_cat', ['slug' => self::READY_MADE_CATEGORY_SLUG]);
            if (is_array($term) && !empty($term['term_id'])) {
                update_term_meta((int) $term['term_id'], 'c767_icon', 'ri-layout-grid-line');
            }
        }
        $term_id = is_array($term) ? (int) $term['term_id'] : (int) $term;
        if ($term_id) {
            if ($ready_made === 'yes') {
                wp_set_object_terms($product_id, [$term_id], 'product_cat', true);
            } else {
                wp_remove_object_terms($product_id, [$term_id], 'product_cat');
            }
        }
    }

    private static function product_meta_id($product)
    {
        return $product && $product->is_type('variation') ? (int) $product->get_parent_id() : (int) $product->get_id();
    }

    private static function store_availability_for_product($product)
    {
        if (!$product) {
            return 'both';
        }
        $value = sanitize_key((string) get_post_meta(self::product_meta_id($product), self::STORE_AVAILABILITY_META, true));
        return array_key_exists($value, self::store_availability_options()) ? $value : 'both';
    }

    private static function normalize_store_market($value)
    {
        $value = strtoupper(sanitize_text_field((string) $value));
        if (in_array($value, ['DM', 'DOMINICA'], true)) {
            return 'dominica';
        }
        if (in_array($value, ['US', 'USA', 'UNITED_STATES', 'UNITED STATES'], true)) {
            return 'united_states';
        }
        return '';
    }

    private static function product_is_available_in_market($product, $market)
    {
        $market = self::normalize_store_market($market);
        $availability = self::store_availability_for_product($product);
        return $market === '' || $availability === 'both' || $availability === $market;
    }

    private static function is_ready_made_product($product)
    {
        return $product && get_post_meta(self::product_meta_id($product), self::READY_MADE_META, true) === 'yes';
    }

    private static function ready_made_uniform_category($product)
    {
        return sanitize_key((string) get_post_meta(self::product_meta_id($product), self::UNIFORM_CATEGORY_META, true));
    }

    private static function uniform_catalog_details($product)
    {
        $id = self::product_meta_id($product);
        $socks = get_post_meta($id, self::UNIFORM_SOCKS_INCLUDED_META, true);
        return [
            'uniform_kit_contents' => sanitize_text_field((string) get_post_meta($id, self::UNIFORM_KIT_CONTENTS_META, true)),
            'uniform_socks_included' => in_array($socks, ['yes', 'no'], true) ? $socks === 'yes' : null,
            'production_timeline' => sanitize_text_field((string) get_post_meta($id, self::PRODUCTION_TIMELINE_META, true)),
        ];
    }

    /**
     * If a product has no real gallery image attached (sample-imported
     * products reference an external URL rather than a downloaded media
     * attachment — see class-importer.php), fall back to that URL so
     * mapWcProduct's `wc.images[0].src` still resolves to something.
     */
    public static function inject_fallback_image($response, $product, $request)
    {
        $data = $response->get_data();
        if (empty($data['images'])) {
            $fallback = get_post_meta($product->get_id(), 'fallback_image', true);
            if ($fallback) {
                $data['images'] = [['id' => 0, 'src' => $fallback, 'alt' => $product->get_name()]];
                $response->set_data($data);
            }
        }
        return $response;
    }

    // ---------- Category icon field ----------

    public static function render_icon_field_add()
    {
        ?>
        <div class="form-field">
            <label for="c767_icon">Icon (Remix Icon class)</label>
            <input type="text" name="c767_icon" id="c767_icon" placeholder="ri-t-shirt-line" />
            <p class="description">Used for the category pill icon on the Shop page. Browse icons at remixicon.com.</p>
        </div>
        <?php
    }

    public static function render_icon_field_edit($term)
    {
        $icon = get_term_meta($term->term_id, 'c767_icon', true);
        ?>
        <tr class="form-field">
            <th scope="row"><label for="c767_icon">Icon (Remix Icon class)</label></th>
            <td>
                <input type="text" name="c767_icon" id="c767_icon" value="<?php echo esc_attr($icon); ?>" placeholder="ri-t-shirt-line" />
                <p class="description">Used for the category pill icon on the Shop page. Browse icons at remixicon.com.</p>
            </td>
        </tr>
        <?php
    }

    public static function save_icon_field($term_id)
    {
        if (isset($_POST['c767_icon'])) {
            update_term_meta($term_id, 'c767_icon', sanitize_text_field(wp_unslash($_POST['c767_icon'])));
        }
    }

    public static function inject_icon_into_rest($response, $item, $request)
    {
        $icon = get_term_meta($item->term_id, 'c767_icon', true);
        $data = $response->get_data();
        $data['acf'] = ['icon' => $icon ?: 'ri-price-tag-3-line'];
        $response->set_data($data);
        return $response;
    }

    // ---------- Headless product/category proxy ----------

    /**
     * Real WooCommerce data via the plugin's own REST namespace instead of
     * the frontend hitting wc/v3 directly with a consumer key/secret baked
     * into the client-side JS bundle — anyone can read that out of the
     * built bundle in devtools, which is fine for local development but
     * not something that belongs in a production site. These proxy
     * endpoints read the data server-side (wc_get_products(), no API keys
     * involved) and return it pre-shaped to match what wc/v3 would have
     * returned, so src/lib/mappers.js's mapWcProduct/mapWcCategory don't
     * need to change — only the URL the frontend calls does (see
     * src/lib/config.js's customApiUrl vs wcApiUrl).
     */
    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/account/orders', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'account_orders'],
            'permission_callback' => [__CLASS__, 'can_view_account_orders'],
        ]);

        register_rest_route(self::NAMESPACE_, '/checkout', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'checkout'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/checkout/hosted/status', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'hosted_checkout_status'],
            'permission_callback' => '__return_true',
            'args' => [
                'orderId' => ['type' => 'integer', 'required' => true, 'minimum' => 1],
                'accessToken' => ['type' => 'string', 'required' => true],
            ],
        ]);

        register_rest_route(self::NAMESPACE_, '/checkout/local-dominica', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'local_dominica_checkout'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/checkout/coupon', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'validate_coupon'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/checkout/quote', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'quote_request_checkout'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/shop/products', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'list_products'],
            'permission_callback' => '__return_true',
        ]);

        C767_Shop_Reviews::register_routes();

        register_rest_route(self::NAMESPACE_, '/shop/categories', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'list_categories'],
            'permission_callback' => '__return_true',
        ]);
    }

    public static function can_view_account_orders(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        return is_wp_error($user) ? $user : true;
    }

    public static function account_orders(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) return $user;

        $page = max(1, (int) $request->get_param('page'));
        $result = wc_get_orders([
            'customer_id' => (int) $user->ID,
            'type' => 'shop_order',
            'limit' => 15,
            'paged' => $page,
            'paginate' => true,
            'orderby' => 'ID',
            'order' => 'DESC',
        ]);
        $orders = [];
        foreach ($result->orders as $order) {
            if ((int) $order->get_customer_id() !== (int) $user->ID) continue;
            $created = $order->get_date_created();
            $items = [];
            foreach ($order->get_items() as $item) {
                $items[] = [
                    'id' => $item->get_id(),
                    'name' => $item->get_name(),
                    'quantity' => $item->get_quantity(),
                ];
            }
            $orders[] = [
                'id' => $order->get_id(),
                'number' => $order->get_order_number(),
                'kind' => $order->get_meta('_c767_uniform_order') ? 'uniform' : 'shop',
                'status' => $order->get_status(),
                'statusLabel' => $order->get_meta('_c767_quote_request') === 'yes' && $order->has_status('on-hold')
                    ? 'Quote requested'
                    : wc_get_order_status_name($order->get_status()),
                'date' => $created ? $created->date(DATE_ATOM) : null,
                'total' => $order->get_total(),
                'currency' => $order->get_currency(),
                'shippingMethod' => $order->get_shipping_method(),
                'items' => $items,
            ];
        }
        $response = rest_ensure_response(['orders' => $orders, 'hasMore' => $page < $result->max_num_pages]);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    public static function checkout_customer_id(WP_REST_Request $request)
    {
        if (!C767_JWT::bearer_token_from_request($request)) return get_current_user_id();
        $user = C767_REST_Auth::user_from_request($request);
        return is_wp_error($user) ? 0 : (int) $user->ID;
    }

    // Keep WooCommerce's hosted payment page payable as a guest until it has been paid.
    public static function link_paid_hosted_order($order_id, $from_status, $to_status, $order)
    {
        if (!$order instanceof WC_Order || !$order->is_paid()) return;
        $customer_id = (int) $order->get_meta('_c767_hosted_checkout_customer');
        if (!$customer_id) return;
        if (!$order->get_customer_id() && get_user_by('id', $customer_id)) {
            $order->set_customer_id($customer_id);
        }
        $order->delete_meta_data('_c767_hosted_checkout_customer');
        $order->save();
    }

    private static function is_hosted_shop_order($order)
    {
        return $order instanceof WC_Order
            && $order->get_type() === 'shop_order'
            && $order->get_meta(self::HOSTED_CHECKOUT_META) === 'yes';
    }

    /**
     * Read WooCommerce's recorded order state. Gateway processing stays on the
     * native order-pay and order-received pages.
     */
    public static function hosted_checkout_status(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('shop-hosted-status', 60);
        if (is_wp_error($limited)) {
            return $limited;
        }

        $order = wc_get_order((int) $request->get_param('orderId'));
        if (!self::is_hosted_shop_order($order)) {
            return new WP_Error('c767_order_forbidden', 'Unable to access this checkout.', ['status' => 403]);
        }

        $access = C767_Stripe_Checkout::verify_order_access($order, $request->get_param('accessToken'));
        if (is_wp_error($access)) {
            return new WP_Error('c767_order_forbidden', 'Unable to access this checkout.', ['status' => 403]);
        }

        $data = ['orderId' => $order->get_id()];
        if ($order->has_status(['cancelled', 'refunded', 'trash'])) {
            $data['status'] = 'closed';
        } elseif ($order->is_paid() || $order->get_date_paid()) {
            $data['status'] = 'paid';
        } elseif ($order->needs_payment()) {
            $data['status'] = 'payable';
            $data['checkoutUrl'] = $order->get_checkout_payment_url();
        } else {
            $data['status'] = 'pending';
        }

        $response = rest_ensure_response($data);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    /** Leave Woo's gateway receipt hooks in place and give customers a way back to the app. */
    public static function render_hosted_checkout_return($order)
    {
        if (!$order instanceof WC_Order) {
            $order = wc_get_order((int) $order);
        }
        if (!self::is_hosted_shop_order($order) || self::$hosted_return_order_id === $order->get_id()) {
            return;
        }

        // The keyed Woo page must already be in use to reveal the app token.
        $key = isset($_GET['key']) && is_string($_GET['key']) ? wc_clean(wp_unslash($_GET['key'])) : '';
        $token = (string) $order->get_meta('_c767_checkout_access_token');
        if ($key === '' || $token === '' || !hash_equals($order->get_order_key(), $key)) {
            return;
        }

        $url = c767_frontend_url('/checkout#hosted-order=' . $order->get_id() . '&token=' . rawurlencode($token));
        self::$hosted_return_order_id = $order->get_id();
        printf('<p class="c767-hosted-checkout-return"><a href="%s">%s</a></p>', esc_url($url), esc_html('Return to Connect767 checkout'));

        if (current_filter() === 'before_woocommerce_pay_form' && $order->needs_payment()
            && !$order->get_date_paid() && current_user_can('cancel_order', $order->get_id())) {
            printf('<p><a href="%s">%s</a></p>', esc_url($order->get_cancel_order_url()), esc_html('Cancel unpaid order and return'));
        }
    }

    public static function render_hosted_receipt_return()
    {
        // WooCommerce can show its email or login gate before the thank-you action.
        if (is_order_received_page()) {
            self::render_hosted_checkout_return(get_query_var('order-received'));
        }
    }

    /** Keep the native cancellation URL and nonce. Only change its destination. */
    public static function hosted_cancel_redirect($url, $order, $redirect)
    {
        if ($redirect !== '' || !self::is_hosted_shop_order($order)) {
            return $url;
        }
        $url = add_query_arg('redirect', rawurlencode(c767_frontend_url('/checkout')), wp_specialchars_decode($url, ENT_QUOTES));
        return current_filter() === 'woocommerce_get_cancel_order_url' ? esc_url($url) : esc_url_raw($url);
    }

    private static function products_response($payload, $include_reviews)
    {
        if (!$include_reviews) {
            return self::public_shop_response($payload);
        }
        // Never persist review text in catalog transients or shared HTTP caches.
        $rows = C767_Shop_Reviews::pages(array_column($payload, 'id'));
        foreach ($payload as $index => $product) {
            $data = $rows[$product['id']];
            $payload[$index]['review_data'] = $data;
            $payload[$index]['rating_count'] = $data['ratingCount'];
            $payload[$index]['average_rating'] = (string) $data['averageRating'];
        }
        return new WP_REST_Response($payload, 200, ['Cache-Control' => 'no-store']);
    }

    public static function list_products(WP_REST_Request $request)
    {
        $slug = $request->get_param('slug');
        $catalog_view = !$slug && $request->get_param('view') === 'catalog';
        $include_reviews = $slug || rest_sanitize_boolean($request->get_param('include_reviews'));
        $market = self::normalize_store_market($request->get_param('store'));
        $market_scope = $market !== '' ? ':' . $market : ':all';
        $payload_scope = $catalog_view ? 'catalog' : 'products';
        $cache_key = self::shop_cache_key(($slug ? 'product:' . sanitize_title($slug) : $payload_scope) . $market_scope);
        $cached = get_transient($cache_key);
        if ($cached !== false) {
            return self::products_response($cached, $include_reviews);
        }

        // wc_get_products() doesn't recognize a 'slug' query var — WC_Product_Query
        // only matches post_name via 'name', so passing 'slug' here was silently
        // ignored and every request returned the entire catalog regardless of what
        // slug was asked for. That's why the product detail page always rendered
        // whichever product happened to come back first: the real bug behind
        // "every product link goes to the same item" (see WORDPRESS.md), not the
        // getProductBySlug() client-side filtering added as a defensive fix. Reuse
        // the same get_page_by_path() lookup product_id_from_slug() already uses
        // for checkout, which is known to resolve a WooCommerce product by slug
        // correctly.
        if ($slug) {
            $product_id = self::product_id_from_slug(sanitize_title($slug));
            $product = $product_id ? wc_get_product($product_id) : null;
            $products = ($product && $product->get_status() === 'publish' && self::product_is_available_in_market($product, $market)) ? [$product] : [];
            $payload = array_map([__CLASS__, 'format_product'], $products);
            set_transient($cache_key, $payload, self::SHOP_CACHE_TTL);
            return self::products_response($payload, $include_reviews);
        }

        // Preserve the manual order set in WordPress (Products > Sorting).
        // The frontend applies the Featured-first grouping without losing this
        // catalog order inside the featured and non-featured groups.
        $products = wc_get_products([
            'status' => 'publish',
            'limit' => -1,
            'orderby' => 'menu_order',
            'order' => 'ASC',
        ]);
        if ($market !== '') {
            $products = array_values(array_filter($products, function ($product) use ($market) {
                return self::product_is_available_in_market($product, $market);
            }));
        }
        $payload = array_map(
            $catalog_view ? [__CLASS__, 'format_product_catalog'] : [__CLASS__, 'format_product'],
            $products
        );
        set_transient($cache_key, $payload, self::SHOP_CACHE_TTL);
        return self::products_response($payload, $include_reviews);
    }

    /**
     * Return only fields used by the shop grid and search suggestions.
     *
     * The original collection response formatted every gallery image and
     * every variation for every product. That detail is still available from
     * the slug-specific request, but sending it for the catalog made a normal
     * shop visit download hundreds of kilobytes of unused JSON.
     */
    private static function format_product_catalog($product)
    {
        $image_id = (int) $product->get_image_id();
        $image = null;
        if ($image_id) {
            $src = wp_get_attachment_url($image_id);
            if ($src) {
                $metadata = wp_get_attachment_metadata($image_id);
                $image = [
                    'id' => $image_id,
                    'src' => $src,
                    'srcset' => wp_get_attachment_image_srcset($image_id) ?: '',
                    'sizes' => wp_get_attachment_image_sizes($image_id) ?: '',
                    'name' => get_the_title($image_id),
                    'alt' => get_post_meta($image_id, '_wp_attachment_image_alt', true),
                    'width' => (int) ($metadata['width'] ?? 0),
                    'height' => (int) ($metadata['height'] ?? 0),
                ];
            }
        }
        if (!$image) {
            $fallback = get_post_meta($product->get_id(), 'fallback_image', true);
            if ($fallback) {
                $image = ['id' => 0, 'src' => $fallback];
            }
        }

        $categories = array_map(function ($term) {
            return ['name' => $term->name, 'slug' => $term->slug];
        }, wc_get_product_terms($product->get_id(), 'product_cat'));
        $tags = array_map(function ($term) {
            return ['name' => $term->name];
        }, wc_get_product_terms($product->get_id(), 'product_tag'));
        $uniform_category = self::ready_made_uniform_category($product);

        return [
            'id' => $product->get_id(),
            'slug' => $product->get_slug(),
            'name' => $product->get_name(),
            'short_description' => $product->get_short_description(),
            'type' => $product->get_type(),
            'price' => $product->get_price(),
            'regular_price' => $product->get_regular_price(),
            'on_sale' => $product->is_on_sale(),
            'featured' => $product->is_featured(),
            'menu_order' => $product->get_menu_order(),
            'date_created' => $product->get_date_created()
                ? $product->get_date_created()->date(DATE_ATOM)
                : null,
            'average_rating' => $product->get_average_rating(),
            'rating_count' => $product->get_rating_count(),
            'stock_status' => $product->get_stock_status(),
            'stock_quantity' => $product->get_stock_quantity(),
            'backorders_allowed' => $product->backorders_allowed(),
            'purchasable' => $product->is_purchasable(),
            'needs_shipping' => (bool) $product->needs_shipping(),
            'categories' => $categories,
            'tags' => $tags,
            'images' => $image ? [$image] : [],
            'ready_made' => self::is_ready_made_product($product),
            'uniform_category' => $uniform_category,
            'minimum_order_quantity' => self::minimum_order_quantity_for_category($uniform_category),
            'store_availability' => self::store_availability_for_product($product),
        ];
    }

    private static function format_product($product)
    {
        $image_id = $product->get_image_id();
        $image_ids = array_values(array_unique(array_filter(array_merge(
            $image_id ? [$image_id] : [],
            $product->get_gallery_image_ids()
        ))));
        $description = $product->get_description();
        $description_mentions_size_guide = (bool) preg_match(
            '/size\s*(chart|guide)|sizing|measurement/i',
            wp_strip_all_tags($description . ' ' . $product->get_short_description())
        );
        $has_size_attribute = false;
        foreach ($product->get_attributes() as $attribute) {
            $attribute_name = self::normalize_image_match_text(wc_attribute_label($attribute->get_name()));
            if (in_array($attribute_name, ['size', 'sizes', 'sizing'], true)) {
                $has_size_attribute = true;
                break;
            }
        }
        $images = array_values(array_filter(array_map(function ($attachment_id) use ($description_mentions_size_guide, $has_size_attribute) {
            $src = wp_get_attachment_url($attachment_id);
            if (!$src) {
                return null;
            }

            $metadata = wp_get_attachment_metadata($attachment_id);
            $width = (int) ($metadata['width'] ?? 0);
            $height = (int) ($metadata['height'] ?? 0);
            $title = get_the_title($attachment_id);
            $alt = get_post_meta($attachment_id, '_wp_attachment_image_alt', true);
            $caption = wp_get_attachment_caption($attachment_id);
            $search_text = self::normalize_image_match_text(implode(' ', [
                $title,
                $alt,
                $caption,
                pathinfo(wp_parse_url($src, PHP_URL_PATH) ?: '', PATHINFO_FILENAME),
            ]));
            $explicit_size_chart = preg_match('/(sizechart|sizeguide|sizingchart|measurement)/', $search_text);
            $likely_legacy_chart = ($description_mentions_size_guide || $has_size_attribute)
                && $height > 0
                && ($width / $height) >= 2.5;

            return [
                'id' => $attachment_id,
                'src' => $src,
                'srcset' => wp_get_attachment_image_srcset($attachment_id) ?: '',
                'sizes' => wp_get_attachment_image_sizes($attachment_id) ?: '',
                'name' => $title,
                'alt' => $alt,
                'width' => $width,
                'height' => $height,
                'is_size_chart' => (bool) ($explicit_size_chart || $likely_legacy_chart),
            ];
        }, $image_ids)));
        if (empty($images)) {
            $fallback = get_post_meta($product->get_id(), 'fallback_image', true);
            if ($fallback) {
                $images[] = ['id' => 0, 'src' => $fallback];
            }
        }

        $categories = array_map(function ($term) {
            return ['name' => $term->name, 'slug' => $term->slug];
        }, wc_get_product_terms($product->get_id(), 'product_cat'));

        $tags = array_map(function ($term) {
            return ['name' => $term->name];
        }, wc_get_product_terms($product->get_id(), 'product_tag'));

        $result = [
            'id' => $product->get_id(),
            'slug' => $product->get_slug(),
            'name' => $product->get_name(),
            'description' => $description,
            'short_description' => $product->get_short_description(),
            'type' => $product->get_type(),
            'price' => $product->get_price(),
            'regular_price' => $product->get_regular_price(),
            'on_sale' => $product->is_on_sale(),
            'featured' => $product->is_featured(),
            'menu_order' => $product->get_menu_order(),
            'date_created' => $product->get_date_created()
                ? $product->get_date_created()->date(DATE_ATOM)
                : null,
            'average_rating' => $product->get_average_rating(),
            'rating_count' => $product->get_rating_count(),
            'stock_status' => $product->get_stock_status(),
            'stock_quantity' => $product->get_stock_quantity(),
            'backorders_allowed' => $product->backorders_allowed(),
            'purchasable' => $product->is_purchasable(),
            'needs_shipping' => (bool) $product->needs_shipping(),
            'categories' => $categories,
            'tags' => $tags,
            'images' => $images,
            'size_chart' => current(array_filter($images, function ($image) {
                return !empty($image['is_size_chart']);
            })) ?: null,
            'ready_made' => self::is_ready_made_product($product),
            'uniform_category' => self::ready_made_uniform_category($product),
            'minimum_order_quantity' => self::minimum_order_quantity_for_category(self::ready_made_uniform_category($product)),
            'store_availability' => self::store_availability_for_product($product),
        ];
        if ($result['ready_made']) {
            $result += self::uniform_catalog_details($product);
        }

        // Real size/color (etc.) support — previously this endpoint only
        // ever returned simple-product data, so a "T-Shirt" configured in
        // WooCommerce the normal way (a variable product with Size/Color
        // attributes) had no way for the frontend to show a size or color
        // picker at all, and "add to cart" had no variation ID to add.
        if ($product->is_type('variable')) {
            $color_image_map = self::build_color_image_map($product, $image_ids);
            $result['attributes'] = array_map(function ($attribute) {
                // WC_Product_Attribute::get_options() behaves differently
                // depending on attribute type: for a *global* attribute
                // (the standard, taxonomy-based way WooCommerce sites
                // usually set up Size/Color — anything named "pa_...")
                // it returns raw term IDs (integers), not label strings.
                // Only custom (non-taxonomy) attributes get real string
                // values directly. Passing a bare integer through to the
                // frontend crashed the variation picker entirely
                // (`n.toLowerCase is not a function` — a number has no
                // such method) the moment anyone selected an option.
                $options = $attribute->is_taxonomy()
                    ? array_map(function ($term_id) use ($attribute) {
                        $term = get_term($term_id, $attribute->get_name());
                        return $term && !is_wp_error($term) ? $term->name : (string) $term_id;
                    }, $attribute->get_options())
                    : $attribute->get_options();

                return [
                    'name' => wc_attribute_label($attribute->get_name()),
                    'options' => $options,
                ];
            }, array_values(array_filter($product->get_attributes(), static function ($attribute) {
                return $attribute->get_variation();
            })));

            $result['variations'] = array_map(function ($variation_id) use ($color_image_map) {
                $variation = wc_get_product($variation_id);
                if (!$variation || $variation->get_status() !== 'publish') {
                    return null;
                }
                // A variation may manage its own stock (the normal setup for
                // size-specific quantities) or inherit inventory from its
                // parent. Always expose the effective stock owner so the
                // storefront can prevent the cart from exceeding what
                // WooCommerce will accept at checkout.
                $stock_owner = self::product_stock_owner($variation);
                // `get_image_id()` in view context inherits the parent product's
                // thumbnail when the variation itself has no image. That made
                // every color report the exact same URL. Prefer a genuinely
                // assigned variation image, then the matching parent-gallery
                // color image built below.
                $variation_image_id = (int) $variation->get_image_id('edit');
                if (!$variation_image_id && !empty($color_image_map)) {
                    foreach ($variation->get_variation_attributes() as $attribute_name => $value) {
                        if (self::is_color_attribute($attribute_name)) {
                            $color_key = self::normalize_image_match_text($value);
                            $variation_image_id = (int) ($color_image_map[$color_key] ?? 0);
                            break;
                        }
                    }
                }
                return [
                    'id' => $variation->get_id(),
                    'attributes' => $variation->get_variation_attributes(),
                    'price' => $variation->get_price(),
                    'regular_price' => $variation->get_regular_price(),
                    'on_sale' => $variation->is_on_sale(),
                    'stock_status' => $variation->get_stock_status(),
                    'stock_quantity' => $stock_owner->get_stock_quantity(),
                    'backorders_allowed' => $stock_owner->backorders_allowed(),
                    'purchasable' => $variation->is_purchasable() && $variation->variation_is_active(),
                    'needs_shipping' => (bool) $variation->needs_shipping(),
                    'image' => $variation_image_id ? wp_get_attachment_url($variation_image_id) : null,
                ];
            }, $product->get_children());
            $result['variations'] = array_values(array_filter($result['variations']));
        }

        return $result;
    }

    /**
     * Match a variable product's color options to its product-gallery images.
     *
     * A large part of the imported catalog stores one mockup per color in the
     * parent gallery, but leaves every WC variation image blank. WooCommerce's
     * normal getter then inherits the same parent thumbnail for every color.
     * Use descriptive filenames first ("navy-blue", "brown", etc.), then pair
     * any remaining colors with the remaining gallery images in catalog order.
     */
    private static function build_color_image_map($product, array $image_ids)
    {
        $color_options = [];
        foreach ($product->get_attributes() as $attribute) {
            if (!self::is_color_attribute($attribute->get_name())) {
                continue;
            }
            $color_options = $attribute->is_taxonomy()
                ? array_map(function ($term_id) use ($attribute) {
                    $term = get_term($term_id, $attribute->get_name());
                    return $term && !is_wp_error($term) ? $term->name : (string) $term_id;
                }, $attribute->get_options())
                : $attribute->get_options();
            break;
        }

        if (empty($color_options) || empty($image_ids)) {
            return [];
        }

        $candidates = [];
        foreach ($image_ids as $attachment_id) {
            $file = get_attached_file($attachment_id);
            $search_text = self::normalize_image_match_text(implode(' ', [
                get_the_title($attachment_id),
                get_post_meta($attachment_id, '_wp_attachment_image_alt', true),
                $file ? pathinfo($file, PATHINFO_FILENAME) : '',
            ]));
            if (strpos($search_text, 'sizechart') !== false || strpos($search_text, 'measurement') !== false) {
                continue;
            }
            $candidates[(int) $attachment_id] = $search_text;
        }

        $map = [];
        $used = [];

        // These legacy products keep their color photography in the parent
        // gallery and use camera-generated filenames for several colors. A
        // blind gallery-order fallback paired Navy with Milk/Cream, Black
        // with Chocolate, and Blue with a red crew-neck photo. Pin the
        // visually verified filename fragments before applying the generic
        // filename and order matching below. This remains product-wide: every
        // size variation for a color receives the same correct image.
        $verified_overrides = self::verified_color_image_overrides($product->get_slug());
        foreach ($verified_overrides as $color => $filename_fragment) {
            $color_key = self::normalize_image_match_text($color);
            $image_key = self::normalize_image_match_text($filename_fragment);
            foreach ($candidates as $attachment_id => $search_text) {
                if (!isset($used[$attachment_id]) && strpos($search_text, $image_key) !== false) {
                    $map[$color_key] = $attachment_id;
                    $used[$attachment_id] = true;
                    break;
                }
            }
        }

        $sortable_options = $color_options;
        usort($sortable_options, function ($a, $b) {
            return strlen(self::normalize_image_match_text($b)) <=> strlen(self::normalize_image_match_text($a));
        });

        foreach ($sortable_options as $option) {
            $color_key = self::normalize_image_match_text($option);
            if (isset($map[$color_key]) || strlen($color_key) < 3) {
                continue;
            }
            foreach ($candidates as $attachment_id => $search_text) {
                if (!isset($used[$attachment_id]) && strpos($search_text, $color_key) !== false) {
                    $map[$color_key] = $attachment_id;
                    $used[$attachment_id] = true;
                    break;
                }
            }
        }

        $remaining_images = array_values(array_filter(array_keys($candidates), function ($attachment_id) use ($used) {
            return !isset($used[$attachment_id]);
        }));
        foreach ($color_options as $option) {
            $color_key = self::normalize_image_match_text($option);
            if (!isset($map[$color_key]) && !empty($remaining_images)) {
                $map[$color_key] = array_shift($remaining_images);
            }
        }

        return $map;
    }

    private static function verified_color_image_overrides($product_slug)
    {
        $overrides = [
            'unisex-stay-connected-t-shirt' => [
                'black' => 'WhatsAppImage2023-01-19at1.55.11AM',
                'chocolate' => 'WhatsAppImage2023-01-19at1.56.56AM',
                'cream' => 'MilkC767',
                'navy' => 'WhatsAppImage2023-01-19at1.52.39AM',
                'ocean-blue' => 'BlueC767',
                'white' => 'WhiteC767',
            ],
            'unisex-sissarou-t-shirt' => [
                'black' => 'WhatsAppImage2023-01-19at2.11.09AM',
                'chocolate' => 'WhatsAppImage2023-01-19at2.06.55AM_1',
                'cream' => 'Milkparrot',
                'green' => 'Greenparrot',
                'navy' => 'WhatsAppImage2023-01-19at2.08.59AM',
                'white' => 'Whiteparrot',
            ],
            'cotton-crew-neck-t-shirts' => [
                'blue' => '174A0524-Edit-scaled-1-scaled',
                'red' => '174A9975-Edit-scaled-1-scaled',
            ],
        ];

        return $overrides[$product_slug] ?? [];
    }

    private static function is_color_attribute($name)
    {
        $name = strtolower((string) $name);
        return strpos($name, 'color') !== false || strpos($name, 'colour') !== false;
    }

    private static function normalize_image_match_text($value)
    {
        return preg_replace('/[^a-z0-9]+/', '', strtolower(remove_accents((string) $value)));
    }

    public static function list_categories()
    {
        $cache_key = self::shop_cache_key('categories');
        $cached = get_transient($cache_key);
        if ($cached !== false) {
            return self::public_shop_response($cached);
        }

        $terms = get_terms(['taxonomy' => 'product_cat', 'hide_empty' => false]);
        if (is_wp_error($terms)) {
            return self::public_shop_response([]);
        }

        $payload = array_map(function ($term) {
            $icon = get_term_meta($term->term_id, 'c767_icon', true);
            return [
                'slug' => $term->slug,
                'name' => $term->name,
                'acf' => ['icon' => $icon ?: 'ri-price-tag-3-line'],
            ];
        }, $terms);
        set_transient($cache_key, $payload, self::SHOP_CACHE_TTL);
        return self::public_shop_response($payload);
    }

    // ---------- Headless checkout ----------

    /**
     * Build one shipment-ready WooCommerce order for every Shop payment path.
     * Stripe, PayPal, and the hosted WooCommerce fallback all call this method
     * so customer addresses, shipping lines, taxes, and totals stay identical.
     */
    public static function build_pending_order(array $items, $email, array $shipping, $allow_local_arrangement = false, array $order_context = [], $customer_id = 0, $hosted_payment = false)
    {
        if (empty($items)) {
            return new WP_Error('c767_empty_cart', 'Cart is empty.', ['status' => 400]);
        }

        $email = sanitize_email((string) $email);
        if (!$email || !is_email($email)) {
            return new WP_Error('c767_invalid_email', 'A valid email address is required.', ['status' => 400]);
        }

        $address = self::sanitize_shipping_address($shipping, false);
        $cart_products = self::checkout_products($items);
        if (is_wp_error($cart_products)) {
            return $cart_products;
        }
        $stock_quantities = [];
        foreach ($cart_products as [$product, $qty]) {
            if (!$customer_id && self::is_ready_made_product($product)) {
                return self::ready_made_account_error();
            }
            if (!self::product_is_available_in_market($product, $address['country'])) {
                return new WP_Error('c767_product_store_unavailable', sprintf('%s is not available in the selected store.', $product->get_name()), ['status' => 409]);
            }
            $stock_check = self::validate_requested_stock($product, $qty);
            if (is_wp_error($stock_check)) {
                return $stock_check;
            }
            $stock_owner = self::product_stock_owner($product);
            $stock_id = $stock_owner->get_id();
            $stock_quantities[$stock_id] = ($stock_quantities[$stock_id] ?? 0) + $qty;
            $stock_check = self::validate_requested_stock($stock_owner, $stock_quantities[$stock_id]);
            if (is_wp_error($stock_check)) {
                return $stock_check;
            }
        }

        // Hosted payment takes place on WooCommerce, outside the storefront's sign-in session.
        $order = wc_create_order(['customer_id' => $hosted_payment ? 0 : (int) $customer_id]);
        if (is_wp_error($order)) {
            return new WP_Error('c767_order_failed', $order->get_error_message(), ['status' => 400]);
        }
        foreach ($cart_products as [$product, $qty]) {
            $order->add_product($product, $qty);
        }
        if (!$order->get_items('line_item')) {
            $order->delete(true);
            return new WP_Error('c767_no_valid_items', 'None of the cart items matched a real product.', ['status' => 400]);
        }

        $needs_shipping = self::needs_shipping($order);
        $address = self::sanitize_shipping_address($shipping, $needs_shipping);
        if (is_wp_error($address)) {
            $order->delete(true);
            return $address;
        }
        $reviewed_address = $address;
        $evidence = [];
        if ($needs_shipping && C767_US_Shipping_Address::requires_verification($address)) {
            $review = sanitize_text_field((string) ($shipping['addressReviewToken'] ?? ''));
            $evidence = C767_US_Shipping_Address::require_evidence($address, $review);
            if (is_wp_error($evidence)) {
                $order->delete(true);
                return $evidence;
            }
            $address = array_replace($address, $evidence['address']);
        }

        $minimum_check = self::validate_ready_made_order_minimums($order);
        if (is_wp_error($minimum_check)) {
            $order->delete(true);
            return $minimum_check;
        }

        $roster = self::validate_ready_made_roster($order, (array) ($order_context['readyMadeRoster'] ?? []));
        if (is_wp_error($roster)) {
            $order->delete(true);
            return $roster;
        }
        if (!empty($roster)) {
            $order->update_meta_data('_c767_ready_made_roster', wp_json_encode($roster));
            $order->update_meta_data('Connect767 Team Roster', sprintf('%d roster row%s attached', count($roster), count($roster) === 1 ? '' : 's'));
            $roster_lines = array_map(function ($row) {
                return sprintf(
                    '%s%s — %s top / %s bottom / %s sleeve — Qty %d%s',
                    $row['name'],
                    $row['number'] !== '' ? ' #' . $row['number'] : '',
                    $row['shirt_size'],
                    $row['bottom_size'],
                    $row['sleeve'],
                    $row['quantity'],
                    $row['product_title'] !== '' ? ' — ' . $row['product_title'] : ''
                );
            }, $roster);
            $order->add_order_note("Ready-Made Team Roster:\n" . implode("\n", $roster_lines), false);
        }

        $ready_made_units = self::ready_made_unit_counts($order);
        $artwork_designs = [];
        foreach ($order->get_items('line_item') as $artwork_item) {
            $artwork_product = $artwork_item->get_product();
            if (self::is_ready_made_product($artwork_product)) {
                $artwork_parent = $artwork_product->is_type('variation') ? wc_get_product($artwork_product->get_parent_id()) : $artwork_product;
                if ($artwork_parent) $artwork_designs[$artwork_parent->get_slug()] = $artwork_parent->get_name();
            }
        }
        $ready_made_artwork = C767_Ready_Made_Artwork::validate($order_context['readyMadeArtwork'] ?? [], $artwork_designs);
        if (is_wp_error($ready_made_artwork)) {
            $order->delete(true);
            return $ready_made_artwork;
        }
        $ready_made_extras = self::validate_ready_made_extras($ready_made_units, (array) ($order_context['readyMadeExtras'] ?? []), $roster);
        if (is_wp_error($ready_made_extras)) {
            $order->delete(true);
            return $ready_made_extras;
        }
        $ready_made_contact = self::validate_ready_made_order_contact((array) ($order_context['readyMadeOrderContact'] ?? []), !empty($ready_made_units));
        if (is_wp_error($ready_made_contact)) {
            $order->delete(true);
            return $ready_made_contact;
        }
        $ready_made_additional_details = !empty($ready_made_units)
            ? mb_substr(sanitize_textarea_field((string) ($order_context['readyMadeAdditionalDetails'] ?? '')), 0, 2000)
            : '';
        if (!empty($ready_made_units)) {
            $address_check = C767_Uniform_Checkout::validate_north_american_address($address);
            if (is_wp_error($address_check)) {
                $order->delete(true);
                return $address_check;
            }
        }

        if ($ready_made_extras['supporter_total'] > 0) {
            $fee = new WC_Order_Item_Fee();
            $fee->set_name(sprintf('Supporter jerseys · %d × $15.00', $ready_made_extras['supporter_quantity']));
            $fee->set_amount($ready_made_extras['supporter_total']);
            $fee->set_total($ready_made_extras['supporter_total']);
            $fee->set_tax_status('taxable');
            $fee->add_meta_data('Sizes', $ready_made_extras['supporter_summary'], true);
            $order->add_item($fee);
        }
        if ($ready_made_extras['extra_socks_total'] > 0) {
            $fee = new WC_Order_Item_Fee();
            $fee->set_name(sprintf('Extra socks · %d × $5.00', $ready_made_extras['extra_socks']));
            $fee->set_amount($ready_made_extras['extra_socks_total']);
            $fee->set_total($ready_made_extras['extra_socks_total']);
            $fee->set_tax_status('taxable');
            $order->add_item($fee);
        }
        $production_fees = [
            ['total' => $ready_made_extras['polo_collar_total'], 'name' => sprintf('Polo style collars · %d × $2.00', $ready_made_extras['kit_quantity'])],
            ['total' => $ready_made_extras['long_sleeve_total'], 'name' => sprintf('Long-sleeve upgrades · %d × $2.00', $ready_made_extras['long_sleeve_quantity'])],
            ['total' => $ready_made_extras['embroidery_total'], 'name' => sprintf('Embroidered team logos · %d × $1.50', $ready_made_extras['kit_quantity'])],
            ['total' => $ready_made_extras['inside_collar_total'], 'name' => sprintf('Inside-collar logo or message · %d × $1.00', $ready_made_extras['kit_quantity'])],
        ];
        foreach ($production_fees as $production_fee) {
            if ($production_fee['total'] <= 0) continue;
            $fee = new WC_Order_Item_Fee();
            $fee->set_name($production_fee['name']);
            $fee->set_amount($production_fee['total']);
            $fee->set_total($production_fee['total']);
            $fee->set_tax_status('taxable');
            $order->add_item($fee);
        }
        if (!empty($ready_made_units)) {
            $collar_attachment = $ready_made_extras['inside_collar_attachment'];
            C767_Ready_Made_Artwork::store($order, $ready_made_artwork);
            if ($collar_attachment) {
                $order->update_meta_data('_c767_ready_made_collar_attachment', wp_json_encode($collar_attachment));
            }
            $stored_extras = $ready_made_extras;
            $stored_extras['inside_collar_attachment'] = $collar_attachment ? array_diff_key($collar_attachment, ['src' => true]) : null;
            $order->update_meta_data('_c767_ready_made_extras', wp_json_encode($stored_extras));
            $order->update_meta_data('Ready-Made Fit Type', $ready_made_extras['fit_type']);
            if ($ready_made_contact['enabled']) {
                $order->update_meta_data('_c767_ready_made_order_contact', wp_json_encode($ready_made_contact));
                $order->add_order_note(sprintf('Order contact: %s <%s>%s', $ready_made_contact['name'], $ready_made_contact['email'], $ready_made_contact['phone'] !== '' ? ' · ' . $ready_made_contact['phone'] : ''), false);
            }
            if ($ready_made_additional_details !== '') {
                $order->update_meta_data('Additional Order Details', $ready_made_additional_details);
                $order->add_order_note("Additional order details:\n" . $ready_made_additional_details, false);
            }
            if ($ready_made_extras['inside_collar_enabled']) {
                $order->add_order_note('Inside-collar customization: ' . ($ready_made_extras['inside_collar_message'] !== '' ? $ready_made_extras['inside_collar_message'] : 'Artwork attached'), false);
            }
        }

        $billing = $address;
        $billing['email'] = $email;
        if ($ready_made_contact['enabled']) {
            $name_parts = preg_split('/\s+/', trim($ready_made_contact['name']), 2);
            $billing['first_name'] = $name_parts[0] ?? '';
            $billing['last_name'] = $name_parts[1] ?? '';
            $billing['email'] = $ready_made_contact['email'];
            $billing['phone'] = $ready_made_contact['phone'];
            if ($ready_made_contact['club'] !== '') $billing['company'] = $ready_made_contact['club'];
        }
        $order->set_address($billing, 'billing');
        $order->set_address($address, 'shipping');
        $order->update_meta_data('Connect767 Store', self::normalize_store_market($address['country']) === 'dominica' ? 'Dominica' : 'United States');
        $coupon_result = self::apply_coupon_to_order($order, $order_context['couponCode'] ?? '');
        if (is_wp_error($coupon_result)) {
            $order->delete(true);
            return $coupon_result;
        }
        $order->calculate_totals(false);

        $shipping_item = null;
        if ($needs_shipping && $allow_local_arrangement && $address['country'] === 'DM') {
            $shipping_item = new WC_Order_Item_Shipping();
            $shipping_item->set_method_title('Local delivery / pickup arrangement');
            $shipping_item->set_method_id('c767_local_arrangement');
            $shipping_item->set_total(0);
            $shipping_item->set_taxes([]);
        } elseif ($needs_shipping && !empty($ready_made_units)) {
            $shipping_units = array_sum($ready_made_units) + $ready_made_extras['supporter_quantity'];
            $shipping_rate = C767_Uniform_Checkout::uniform_shipping_rate($address['country'], $shipping_units, 'shipping', 'ready-made');
            if (is_wp_error($shipping_rate)) {
                $order->delete(true);
                return $shipping_rate;
            }
            $shipping_item = new WC_Order_Item_Shipping();
            $shipping_item->set_method_title($shipping_rate['label']);
            $shipping_item->set_method_id('c767_uniform_zone_rate');
            $shipping_item->set_instance_id(0);
            $shipping_item->set_total($shipping_rate['amount']);
            $shipping_item->add_meta_data('Shipping zone', $shipping_rate['zoneLabel'], true);
            $shipping_item->add_meta_data('Total order units', $shipping_units, true);
        } elseif ($needs_shipping) {
            $shipping_rate = self::calculate_shipping_rate($order, $address, $evidence);
            if (is_wp_error($shipping_rate)) {
                $order->delete(true);
                return $shipping_rate;
            }
            $shipping_item = new WC_Order_Item_Shipping();
            $shipping_item->set_method_title($shipping_rate->get_label());
            $shipping_item->set_method_id($shipping_rate->get_method_id());
            $shipping_item->set_instance_id($shipping_rate->get_instance_id());
            $shipping_item->set_total((float) $shipping_rate->get_cost());
            $shipping_item->set_taxes($shipping_rate->get_taxes());
        }
        if ($shipping_item) {
            if (!self::shipping_service_allowed($evidence, $shipping_item->get_method_id(), $shipping_item->get_method_title())) {
                $order->delete(true);
                return self::shipping_service_error();
            }
            if ($evidence) {
                $evidence['carrier'] = $shipping_item->get_method_title();
                C767_US_Address_Admin::record_order_verification($order, $evidence);
            }
            $order->add_item($shipping_item);
        }

        if ($needs_shipping) {
            C767_Delivery_Address::record_order_review($order, $shipping, $reviewed_address);
        }
        $order->calculate_totals();
        $order->set_status('pending');
        $order->save();

        return $order;
    }

    private static function apply_coupon_to_order(WC_Order $order, $coupon_code)
    {
        $coupon_code = wc_format_coupon_code(wp_unslash((string) $coupon_code));
        if ($coupon_code === '') return true;

        $coupon = new WC_Coupon($coupon_code);
        if (!$coupon->get_id()) {
            return new WP_Error('c767_invalid_coupon', 'That coupon code is not valid.', ['status' => 400]);
        }
        $result = $order->apply_coupon($coupon_code);
        if (is_wp_error($result)) {
            return new WP_Error('c767_invalid_coupon', $result->get_error_message(), ['status' => 400]);
        }
        return true;
    }

    public static function validate_coupon(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('shop-coupon', 30, 600);
        if (is_wp_error($limited)) return $limited;

        $coupon_code = wc_format_coupon_code(wp_unslash((string) $request->get_param('couponCode')));
        if ($coupon_code === '') {
            return new WP_Error('c767_coupon_required', 'Enter a coupon or discount code.', ['status' => 400]);
        }

        $products = self::checkout_products((array) $request->get_param('items'));
        if (is_wp_error($products)) {
            return $products;
        }
        $order = wc_create_order();
        if (is_wp_error($order)) {
            return new WP_Error('c767_coupon_check_failed', $order->get_error_message(), ['status' => 400]);
        }
        foreach ($products as [$product, $qty]) {
            $order->add_product($product, $qty);
        }
        if (count($order->get_items()) === 0) {
            $order->delete(true);
            return new WP_Error('c767_no_valid_items', 'None of the cart items matched a real product.', ['status' => 400]);
        }

        $email = sanitize_email((string) $request->get_param('email'));
        if ($email) $order->set_billing_email($email);
        $order->calculate_totals(false);
        $result = self::apply_coupon_to_order($order, $coupon_code);
        if (is_wp_error($result)) {
            $order->delete(true);
            return $result;
        }
        $order->calculate_totals(false);
        $response = [
            'code' => strtoupper($coupon_code),
            'subtotal' => (float) $order->get_subtotal(),
            'discount' => (float) $order->get_discount_total(),
            'total' => (float) $order->get_total(),
            'currency' => $order->get_currency(),
        ];
        $order->delete(true);
        return rest_ensure_response($response);
    }

    private static function checkout_products(array $items)
    {
        if (!$items) {
            return new WP_Error('c767_empty_cart', 'Cart is empty.', ['status' => 400]);
        }

        $products = [];
        foreach ($items as $item) {
            if (!is_array($item) || !is_string($item['slug'] ?? null)) {
                return new WP_Error('c767_invalid_cart_item', 'Refresh your cart and try again.', ['status' => 400]);
            }
            $slug = sanitize_title($item['slug']);
            $qty = filter_var($item['qty'] ?? 1, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            $variation_id = filter_var($item['variationId'] ?? 0, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
            if ($qty === false || $variation_id === false) {
                return new WP_Error('c767_invalid_cart_item', 'Check your cart quantities and selected options.', ['status' => 400]);
            }
            $product_id = self::product_id_from_slug($slug);
            $product = $product_id ? wc_get_product($product_id) : null;
            if (!$product || $product->get_status() !== 'publish') {
                return new WP_Error('c767_unavailable_cart_product', 'A product in your cart is no longer available. Refresh your cart.', ['status' => 409]);
            }

            if ($product->is_type('variable')) {
                $variation = $variation_id ? wc_get_product($variation_id) : null;
                if (!$variation || !$variation->is_type('variation')
                    || (int) $variation->get_parent_id() !== (int) $product_id
                    || $variation->get_status() !== 'publish' || !$variation->variation_is_active()
                ) {
                    return new WP_Error('c767_invalid_variation', sprintf('Choose an available option for %s.', $product->get_name()), ['status' => 409]);
                }
                $product = $variation;
            } elseif ($variation_id) {
                return new WP_Error('c767_invalid_variation', sprintf('Check the selected options for %s.', $product->get_name()), ['status' => 409]);
            }

            if (!$product->is_purchasable()) {
                return new WP_Error('c767_unavailable_cart_product', sprintf('%s is no longer available for purchase.', $product->get_name()), ['status' => 409]);
            }
            $products[] = [$product, $qty];
        }
        return $products;
    }

    private static function product_stock_owner($product)
    {
        $stock_id = method_exists($product, 'get_stock_managed_by_id') ? (int) $product->get_stock_managed_by_id() : (int) $product->get_id();
        return $stock_id === (int) $product->get_id() ? $product : (wc_get_product($stock_id) ?: $product);
    }

    /**
     * Recheck stock on the server immediately before creating an order.
     * The storefront warning is helpful feedback, but checkout must remain
     * authoritative when inventory changes in another session or a request
     * is submitted without using the storefront UI.
     */
    private static function validate_requested_stock($product, $quantity)
    {
        if (!$product->is_in_stock()) {
            return new WP_Error(
                'c767_out_of_stock',
                sprintf('%s is currently out of stock.', $product->get_name()),
                ['status' => 409]
            );
        }

        if (!$product->has_enough_stock($quantity)) {
            $available = $product->get_stock_quantity();
            $message = is_numeric($available)
                ? sprintf('Only %d of %s are currently available.', max(0, (int) $available), $product->get_name())
                : sprintf('%s is not available in the requested quantity.', $product->get_name());

            return new WP_Error('c767_insufficient_stock', $message, ['status' => 409]);
        }

        return true;
    }

    private static function ready_made_account_error()
    {
        return new WP_Error(
            'c767_ready_made_account_required',
            'Sign in or create an account before ordering a ready-made uniform design.',
            ['status' => 401, 'requiresAccount' => true]
        );
    }

    private static function validate_ready_made_order_minimums(WC_Order $order)
    {
        $totals = [];
        foreach ($order->get_items('line_item') as $item) {
            $product = $item->get_product();
            if (!self::is_ready_made_product($product)) {
                continue;
            }
            $category = self::ready_made_uniform_category($product);
            if (!$category) {
                return new WP_Error(
                    'c767_ready_made_category_required',
                    sprintf('The ready-made design “%s” needs a uniform category before it can be ordered.', $item->get_name()),
                    ['status' => 400]
                );
            }
            $totals[$category] = ($totals[$category] ?? 0) + max(1, (int) $item->get_quantity());
        }

        foreach ($totals as $category => $quantity) {
            $minimum = self::minimum_order_quantity_for_category($category);
            if ($quantity < $minimum) {
                return new WP_Error(
                    'c767_ready_made_minimum',
                    sprintf('Minimum order: %d ready-made %s units. Your cart currently has %d.', $minimum, $category, $quantity),
                    ['status' => 400, 'category' => $category, 'minimumQuantity' => $minimum, 'quantity' => $quantity]
                );
            }
        }

        if (!empty($totals['goalkeeper']) && empty($totals['soccer'])) {
            return new WP_Error(
                'c767_goalkeeper_requires_soccer',
                'Ready-made goalkeeper designs must be ordered with a ready-made soccer order.',
                ['status' => 400]
            );
        }

        return true;
    }

    private static function validate_ready_made_roster(WC_Order $order, array $rows)
    {
        $required = 0;
        foreach ($order->get_items('line_item') as $item) {
            if (self::is_ready_made_product($item->get_product())) {
                $required += max(1, (int) $item->get_quantity());
            }
        }
        if ($required === 0) {
            return [];
        }
        if (empty($rows)) {
            return new WP_Error('c767_ready_made_roster_required', 'Complete the Team Roster before checking out.', ['status' => 400]);
        }

        $clean = [];
        $assigned = 0;
        $sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
        foreach ($rows as $row) {
            $name = sanitize_text_field((string) ($row['name'] ?? ''));
            $quantity = $row['quantity'] ?? null;
            if ($name === '' || !(is_int($quantity) || is_string($quantity)) || !preg_match('/^[1-9][0-9]?$/D', (string) $quantity)
                || !in_array($row['shirtSize'] ?? '', $sizes, true) || !in_array($row['bottomSize'] ?? '', $sizes, true)) {
                return new WP_Error('c767_ready_made_roster_invalid', 'Each Team Roster row needs a player name, valid sizes and a whole quantity from 1 to 99.', ['status' => 400]);
            }
            $quantity = (int) $quantity;
            $assigned += $quantity;
            $clean[] = [
                'product_slug' => sanitize_title((string) ($row['productSlug'] ?? '')),
                'product_title' => sanitize_text_field((string) ($row['productTitle'] ?? '')),
                'name' => $name,
                'number' => sanitize_text_field((string) ($row['number'] ?? '')),
                'shirt_size' => sanitize_text_field((string) ($row['shirtSize'] ?? '')),
                'bottom_size' => sanitize_text_field((string) ($row['bottomSize'] ?? '')),
                'sleeve' => (($row['sleeve'] ?? 'Short') === 'Long') ? 'Long' : 'Short',
                'quantity' => $quantity,
                'notes' => sanitize_textarea_field((string) ($row['notes'] ?? '')),
            ];
        }
        if ($assigned !== $required) {
            return new WP_Error('c767_ready_made_roster_quantity', sprintf('Team Roster quantity must equal the %d ready-made uniforms in this order.', $required), ['status' => 400]);
        }
        return $clean;
    }

    private static function ready_made_unit_counts(WC_Order $order)
    {
        $counts = [];
        foreach ($order->get_items('line_item') as $item) {
            $product = $item->get_product();
            if (!self::is_ready_made_product($product)) {
                continue;
            }
            $category = self::ready_made_uniform_category($product);
            if ($category) {
                $counts[$category] = ($counts[$category] ?? 0) + max(1, (int) $item->get_quantity());
            }
        }
        return $counts;
    }

    private static function validate_ready_made_extras(array $unit_counts, array $extras, array $roster = [])
    {
        if (empty($unit_counts)) {
            return [
                'required_socks' => 0,
                'socks_quantity' => 0,
                'extra_socks' => 0,
                'extra_socks_total' => 0.00,
                'supporter_jerseys' => [],
                'supporter_quantity' => 0,
                'supporter_total' => 0.00,
                'supporter_summary' => '',
                'kit_quantity' => 0,
                'polo_collar' => false,
                'polo_collar_total' => 0.00,
                'mixed_sleeves' => false,
                'long_sleeve_quantity' => 0,
                'long_sleeve_total' => 0.00,
                'embroidered_logo' => false,
                'embroidery_total' => 0.00,
                'inside_collar_enabled' => false,
                'inside_collar_message' => '',
                'inside_collar_attachment' => null,
                'inside_collar_total' => 0.00,
                'fit_type' => '',
            ];
        }
        $fit_type = sanitize_text_field((string) ($extras['fitType'] ?? ''));
        if (!in_array($fit_type, ['Men', 'Women', 'Youth'], true)) {
            return new WP_Error('c767_ready_made_fit_required', 'Select Men, Women or Youth as the required fit type.', ['status' => 400]);
        }
        $required_socks = (int) (($unit_counts['soccer'] ?? 0) + ($unit_counts['goalkeeper'] ?? 0));
        $socks_quantity = $required_socks > 0 ? max(0, (int) ($extras['socksQuantity'] ?? 0)) : 0;
        if ($required_socks > 0 && $socks_quantity < $required_socks) {
            return new WP_Error(
                'c767_ready_made_socks_required',
                sprintf('Sock quantity must be at least %d to match the full-uniform order.', $required_socks),
                ['status' => 400]
            );
        }

        $supporter_rows = [];
        $supporter_quantity = 0;
        $allowed_sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
        if (rest_sanitize_boolean($extras['supporterEnabled'] ?? false)) {
            foreach ((array) ($extras['supporterJerseys'] ?? []) as $row) {
                $size = sanitize_text_field((string) ($row['size'] ?? ''));
                $quantity = max(0, (int) ($row['quantity'] ?? 0));
                if (in_array($size, $allowed_sizes, true) && $quantity > 0) {
                    $supporter_rows[] = [
                        'size' => $size,
                        'sleeve' => ($row['sleeve'] ?? 'Short') === 'Long' ? 'Long' : 'Short',
                        'quantity' => $quantity,
                    ];
                    $supporter_quantity += $quantity;
                }
            }
            if ($supporter_quantity < 1) {
                return new WP_Error('c767_ready_made_supporter_required', 'Add at least one supporter jersey size and quantity.', ['status' => 400]);
            }
        }

        $extra_socks = max(0, $socks_quantity - $required_socks);
        $kit_quantity = array_sum($unit_counts);
        $polo_collar = rest_sanitize_boolean($extras['poloCollar'] ?? false);
        $mixed_sleeves = rest_sanitize_boolean($extras['mixedSleeves'] ?? false);
        $long_sleeve_quantity = 0;
        if ($mixed_sleeves) {
            foreach ($roster as $row) {
                if (($row['sleeve'] ?? 'Short') === 'Long') {
                    $long_sleeve_quantity += max(0, (int) ($row['quantity'] ?? 0));
                }
            }
        }
        foreach ($supporter_rows as $row) {
            if (($row['sleeve'] ?? 'Short') === 'Long') {
                $long_sleeve_quantity += max(0, (int) ($row['quantity'] ?? 0));
            }
        }
        $embroidered_logo = rest_sanitize_boolean($extras['embroideredLogo'] ?? false);
        $inside_collar_enabled = rest_sanitize_boolean($extras['insideCollarEnabled'] ?? false);
        $inside_collar_message = $inside_collar_enabled ? sanitize_text_field((string) ($extras['insideCollarMessage'] ?? '')) : '';
        $inside_collar_attachment = $inside_collar_enabled
            ? C767_REST_Uniform_Quotes::sanitize_collar_attachment($extras['insideCollarAttachment'] ?? null)
            : null;
        if ($inside_collar_enabled && $inside_collar_message === '' && !$inside_collar_attachment) {
            return new WP_Error(
                'c767_ready_made_inside_collar_required',
                'Enter an inside-collar message or attach a valid logo/artwork file.',
                ['status' => 400]
            );
        }
        return [
            'required_socks' => $required_socks,
            'socks_quantity' => $socks_quantity,
            'extra_socks' => $extra_socks,
            'extra_socks_total' => $extra_socks * 5.00,
            'supporter_jerseys' => $supporter_rows,
            'supporter_quantity' => $supporter_quantity,
            'supporter_total' => $supporter_quantity * 15.00,
            'supporter_summary' => implode(', ', array_map(function ($row) {
                return $row['size'] . ' / ' . $row['sleeve'] . ' sleeve × ' . $row['quantity'];
            }, $supporter_rows)),
            'kit_quantity' => $kit_quantity,
            'polo_collar' => $polo_collar,
            'polo_collar_total' => $polo_collar ? $kit_quantity * 2.00 : 0.00,
            'mixed_sleeves' => $mixed_sleeves,
            'long_sleeve_quantity' => $long_sleeve_quantity,
            'long_sleeve_total' => $long_sleeve_quantity * 2.00,
            'embroidered_logo' => $embroidered_logo,
            'embroidery_total' => $embroidered_logo ? $kit_quantity * 1.50 : 0.00,
            'inside_collar_enabled' => $inside_collar_enabled,
            'inside_collar_message' => $inside_collar_message,
            'inside_collar_attachment' => $inside_collar_attachment,
            'inside_collar_total' => $inside_collar_enabled ? $kit_quantity * 1.00 : 0.00,
            'fit_type' => $fit_type,
        ];
    }

    private static function validate_ready_made_order_contact(array $contact, $required_context)
    {
        $enabled = $required_context && rest_sanitize_boolean($contact['enabled'] ?? false);
        if (!$enabled) {
            return ['enabled' => false, 'name' => '', 'email' => '', 'phone' => '', 'club' => '', 'notes' => ''];
        }
        $name = sanitize_text_field((string) ($contact['name'] ?? ''));
        $email = sanitize_email((string) ($contact['email'] ?? ''));
        if (strlen($name) < 2 || !is_email($email)) {
            return new WP_Error('c767_ready_made_contact_required', 'Enter the order contact name and a valid email address.', ['status' => 400]);
        }
        return [
            'enabled' => true,
            'name' => $name,
            'email' => $email,
            'phone' => sanitize_text_field((string) ($contact['phone'] ?? '')),
            'club' => sanitize_text_field((string) ($contact['club'] ?? '')),
            'notes' => sanitize_textarea_field((string) ($contact['notes'] ?? '')),
        ];
    }

    public static function sanitize_shipping_address(array $shipping, $required = true)
    {
        $address = [
            'first_name' => sanitize_text_field((string) ($shipping['firstName'] ?? '')),
            'last_name' => sanitize_text_field((string) ($shipping['lastName'] ?? '')),
            'company' => sanitize_text_field((string) ($shipping['company'] ?? '')),
            'address_1' => sanitize_text_field((string) ($shipping['address1'] ?? '')),
            'address_2' => sanitize_text_field((string) ($shipping['address2'] ?? '')),
            'city' => sanitize_text_field((string) ($shipping['city'] ?? '')),
            'state' => strtoupper(sanitize_text_field((string) ($shipping['state'] ?? ''))),
            'postcode' => sanitize_text_field((string) ($shipping['postcode'] ?? '')),
            'country' => strtoupper(sanitize_text_field((string) ($shipping['country'] ?? 'US'))),
            'phone' => wc_sanitize_phone_number((string) ($shipping['phone'] ?? '')),
        ];

        if (!$required) {
            return $address;
        }
        $required_fields = ['first_name', 'last_name', 'address_1', 'city', 'country'];
        if ($address['country'] === 'US') {
            $required_fields[] = 'state';
            $required_fields[] = 'postcode';
        }

        foreach ($required_fields as $field) {
            if ($address[$field] === '') {
                return new WP_Error('c767_incomplete_shipping_address', 'Complete every required shipping-address field.', ['status' => 400]);
            }
        }

        $countries = WC()->countries->get_countries();
        if (!isset($countries[$address['country']])) {
            return new WP_Error('c767_invalid_shipping_country', 'Choose a valid shipping country.', ['status' => 400]);
        }

        if ($address['country'] === 'US') {
            $states = WC()->countries->get_states('US');
            if (!$address['state'] || !isset($states[$address['state']])) {
                return new WP_Error('c767_invalid_shipping_state', 'Choose a valid U.S. state.', ['status' => 400]);
            }
        }

        return $address;
    }

    public static function calculate_shipping_rate(WC_Order $order, array $address, array $evidence = [])
    {
        $contents = [];
        $contents_cost = 0.0;

        foreach ($order->get_items('line_item') as $item_id => $item) {
            $product = $item->get_product();
            if (!$product || !$product->needs_shipping()) {
                continue;
            }
            $contents[$item_id] = [
                'key' => (string) $item_id,
                'product_id' => $item->get_product_id(),
                'variation_id' => $item->get_variation_id(),
                'variation' => [],
                'quantity' => $item->get_quantity(),
                'data' => $product,
                'line_total' => (float) $item->get_total(),
                'line_tax' => 0,
                'line_subtotal' => (float) $item->get_subtotal(),
                'line_subtotal_tax' => 0,
            ];
            $contents_cost += (float) $item->get_total();
        }

        if (empty($contents)) {
            return new WP_Error('c767_no_shippable_items', 'This order does not contain shippable products.', ['status' => 400]);
        }

        $package = [
            'contents' => $contents,
            'contents_cost' => $contents_cost,
            'applied_coupons' => $order->get_coupon_codes(),
            'user' => ['ID' => get_current_user_id()],
            'destination' => [
                'country' => $address['country'],
                'state' => $address['state'],
                'postcode' => $address['postcode'],
                'city' => $address['city'],
                'address' => $address['address_1'],
                'address_1' => $address['address_1'],
                'address_2' => $address['address_2'],
            ],
        ];

        $zone = WC_Shipping_Zones::get_zone_matching_package($package);
        $rates = [];
        foreach ($zone->get_shipping_methods(true) as $method) {
            $method->rates = [];
            $method->calculate_shipping($package);
            foreach ($method->rates as $rate) {
                if (self::shipping_service_allowed($evidence, $rate->get_method_id(), $rate->get_label())) {
                    $rates[] = $rate;
                }
            }
        }

        if (empty($rates)) {
            if (($evidence['carrier_status'] ?? '') === 'postal_only') {
                return self::shipping_service_error();
            }
            return new WP_Error('c767_no_shipping_method', 'No shipping method is available for this address.', ['status' => 400]);
        }

        usort($rates, function ($a, $b) {
            return (float) $a->get_cost() <=> (float) $b->get_cost();
        });

        return $rates[0];
    }

    public static function postal_address_hash(array $address)
    {
        $fields = array_map(static function ($value) {
            return strtoupper(preg_replace('/\s+/', ' ', $value));
        }, C767_US_Shipping_Address::postal_address($address));
        return hash_hmac('sha256', wp_json_encode($fields), wp_salt('auth'));
    }

    private static function needs_shipping($order)
    {
        foreach ($order->get_items('line_item') as $item) {
            $product = $item->get_product();
            if ($product && $product->needs_shipping()) {
                return true;
            }
        }
        return false;
    }

    public static function shipping_service_allowed(array $evidence, $method_id, $label = '')
    {
        if (($evidence['carrier_status'] ?? '') !== 'postal_only') {
            return true;
        }
        $method = strtolower((string) $method_id);
        $supported = $method === 'c767_uniform_zone_rate'
            ? C767_US_Shipping_Address::supports_postal_only()
            : (bool) preg_match('/(?:^|[_:-])usps(?:$|[_:-])/', $method);
        return (bool) apply_filters('c767_us_postal_shipping_method_supported', $supported, $method, $label, $evidence);
    }

    public static function shipping_service_error()
    {
        return new WP_Error('c767_address_carrier_unavailable', 'This address requires a postal delivery service. Choose a street address or request manual review.', ['status' => 400]);
    }

    public static function require_order_shipping_verification($order)
    {
        $address = $order->get_address('shipping');
        $required = $order->get_meta('_c767_shipping_verification_required', true) === 'yes';
        if (!$required && !(self::needs_shipping($order) && C767_US_Shipping_Address::requires_verification($address))) {
            return true;
        }
        $audit = $order->get_meta('_c767_shipping_verification', true);
        if (
            !is_array($audit) || !in_array($audit['status'] ?? '', ['verified', 'manual_approved'], true)
            || !is_string($audit['address_hash'] ?? null)
            || !hash_equals($audit['address_hash'] ?? '', self::postal_address_hash($address))
        ) {
            return new WP_Error('c767_us_address_verification_required', 'The shipping address requires verification before payment or fulfillment.', ['status' => 400]);
        }
        $shipping_items = $order->get_items('shipping');
        if (!$shipping_items && ($audit['carrier_status'] ?? '') === 'postal_only') {
            return self::shipping_service_error();
        }
        foreach ($shipping_items as $item) {
            if (!self::shipping_service_allowed($audit, $item->get_method_id(), $item->get_method_title())) {
                return self::shipping_service_error();
            }
        }
        return true;
    }

    public static function hold_unverified_shipping($order)
    {
        $changes = $order->get_changes();
        if (
            ($order->get_meta('_c767_shipping_verification_required', true) === 'yes' || isset($changes['status']) || isset($changes['shipping']))
            && in_array($order->get_status(), ['processing', 'completed', 'shipped'], true)
            && is_wp_error(self::require_order_shipping_verification($order))
        ) {
            $order->update_meta_data('_c767_shipping_verification_required', 'yes');
            $order->update_meta_data('_c767_shipping_verification_hold', 'yes');
            $order->set_status('on-hold', 'Shipping address requires verification.');
        }
    }

    public static function validate_order_pay_address($order)
    {
        $verified = self::require_order_shipping_verification($order);
        if (is_wp_error($verified)) {
            wc_add_notice($verified->get_error_message(), 'error');
        }
    }

    public static function track_captured_shipping($order)
    {
        if (is_wp_error(self::require_order_shipping_verification($order))) {
            $order->update_meta_data('_c767_shipping_verification_required', 'yes');
            $order->update_meta_data('_c767_shipping_verification_hold', 'yes');
        }
    }

    private static function validate_native_order($order)
    {
        if (!$order->get_customer_id() && !$order->get_meta('_c767_hosted_checkout_customer')) {
            foreach ($order->get_items('line_item') as $item) {
                if (self::is_ready_made_product($item->get_product())) {
                    return self::ready_made_account_error();
                }
            }
        }

        $minimum_check = self::validate_ready_made_order_minimums($order);
        if (is_wp_error($minimum_check)) {
            return $minimum_check;
        }

        $address = $order->get_address('shipping');
        if (!C767_US_Shipping_Address::requires_verification($address) || !self::needs_shipping($order)) {
            return true;
        }
        $evidence = C767_US_Shipping_Address::verification_evidence($address);
        if (!$evidence) {
            return self::require_order_shipping_verification($order);
        }
        foreach ($order->get_items('shipping') as $item) {
            if (!self::shipping_service_allowed($evidence, $item->get_method_id(), $item->get_method_title())) {
                return self::shipping_service_error();
            }
        }
        C767_US_Address_Admin::record_order_verification($order, $evidence);
        return true;
    }

    public static function verify_native_order_address($order)
    {
        $verified = self::validate_native_order($order);
        if (is_wp_error($verified)) {
            throw new Exception($verified->get_error_message());
        }
    }

    public static function verify_store_api_order_address($order)
    {
        $verified = self::validate_native_order($order);
        if (is_wp_error($verified)) {
            throw new \Automattic\WooCommerce\StoreApi\Exceptions\RouteException(
                $verified->get_error_code(), $verified->get_error_message(), $verified->get_error_data()['status'] ?? 400
            );
        }
        if ($order->get_meta('_c767_shipping_verification_required', true) === 'yes') {
            $order->save_meta_data();
        }
    }

    public static function checkout(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('shop-hosted');
        if (is_wp_error($limited)) {
            return $limited;
        }
        $items = (array) $request->get_param('items');
        $shipping = (array) $request->get_param('shipping');
        $customer_id = self::checkout_customer_id($request);
        $order = self::build_pending_order($items, $request->get_param('email'), $shipping, false, [
            'readyMadeArtwork' => $request->get_param('readyMadeArtwork') ?? [],

            'readyMadeRoster' => (array) $request->get_param('readyMadeRoster'),
            'readyMadeExtras' => (array) $request->get_param('readyMadeExtras'),
            'readyMadeOrderContact' => (array) $request->get_param('readyMadeOrderContact'),
            'readyMadeAdditionalDetails' => sanitize_textarea_field((string) $request->get_param('readyMadeAdditionalDetails')),
            'couponCode' => $request->get_param('couponCode'),
        ], $customer_id, true);
        if (is_wp_error($order)) {
            return $order;
        }

        $access_token = C767_Stripe_Checkout::ensure_order_access_token($order);
        $order->update_meta_data(self::HOSTED_CHECKOUT_META, 'yes');
        if ($customer_id) {
            $order->update_meta_data('_c767_hosted_checkout_customer', $customer_id);
        }
        $order->save_meta_data();
        do_action('c767_checkout_order_created', $order);

        $response = rest_ensure_response([
            'orderId' => $order->get_id(),
            'accessToken' => $access_token,
            'checkoutUrl' => $order->get_checkout_payment_url(),
            'total' => $order->get_total(),
        ]);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    /**
     * Reserve a normal Shop order for payment in person in Dominica.
     * The country is checked again server-side so this route cannot be used
     * to bypass online payment for orders outside Dominica.
     */
    public static function local_dominica_checkout(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('shop-local-dominica');
        if (is_wp_error($limited)) {
            return $limited;
        }

        $shipping = (array) $request->get_param('shipping');
        $order = self::build_pending_order(
            (array) $request->get_param('items'),
            $request->get_param('email'),
            $shipping,
            true,
            [
                'readyMadeArtwork' => $request->get_param('readyMadeArtwork') ?? [],

                'readyMadeRoster' => (array) $request->get_param('readyMadeRoster'),
                'readyMadeExtras' => (array) $request->get_param('readyMadeExtras'),
                'readyMadeOrderContact' => (array) $request->get_param('readyMadeOrderContact'),
                'readyMadeAdditionalDetails' => sanitize_textarea_field((string) $request->get_param('readyMadeAdditionalDetails')),
                'couponCode' => $request->get_param('couponCode'),
            ],
            self::checkout_customer_id($request)
        );
        if (is_wp_error($order)) {
            return $order;
        }

        if ($order->get_shipping_country() !== 'DM') {
            $order->delete(true);
            return new WP_Error(
                'c767_local_payment_country',
                'Pay Locally in Dominica is only available for delivery addresses in Dominica.',
                ['status' => 400]
            );
        }

        $instructions = 'Complete payment locally in Dominica. The Connect767 team will email the customer with the payment location and instructions.';
        $order->set_payment_method('c767_local_dominica');
        $order->set_payment_method_title('Pay Locally in Dominica');
        $order->set_customer_note($instructions);
        $order->update_meta_data('_c767_local_dominica_payment', 'yes');
        $order->save();
        $order->update_status('on-hold', $instructions, true);

        if (!self::send_quote_request_confirmation($order)) {
            error_log('Connect767 quote request confirmation email could not be sent for order ' . $order->get_id() . '.');
        }

        do_action('c767_checkout_order_created', $order);

        return rest_ensure_response([
            'orderId' => $order->get_id(),
            'status' => $order->get_status(),
            'subtotal' => (float) $order->get_subtotal(),
            'tax' => (float) $order->get_total_tax(),
            'shipping' => (float) $order->get_shipping_total(),
            'total' => (float) $order->get_total(),
            'currency' => $order->get_currency(),
            'instructions' => $instructions,
        ]);
    }

    /** Save a complete Shop or Ready-Made checkout as an unpaid quote request. */
    public static function quote_request_checkout(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('shop-quote-request', 10, 600);
        if (is_wp_error($limited)) {
            return $limited;
        }

        $order = self::build_pending_order(
            (array) $request->get_param('items'),
            $request->get_param('email'),
            (array) $request->get_param('shipping'),
            false,
            [
                'readyMadeArtwork' => $request->get_param('readyMadeArtwork') ?? [],
                'readyMadeRoster' => (array) $request->get_param('readyMadeRoster'),
                'readyMadeExtras' => (array) $request->get_param('readyMadeExtras'),
                'readyMadeOrderContact' => (array) $request->get_param('readyMadeOrderContact'),
                'readyMadeAdditionalDetails' => sanitize_textarea_field((string) $request->get_param('readyMadeAdditionalDetails')),
                'couponCode' => $request->get_param('couponCode'),
            ],
            self::checkout_customer_id($request)
        );
        if (is_wp_error($order)) {
            return $order;
        }

        $instructions = 'The customer requested a quote. Review the order details and contact the customer before requesting payment or starting production.';
        $order->set_payment_method('c767_quote_request');
        $order->set_payment_method_title('Quote Requested');
        $order->set_customer_note($instructions);
        $order->update_meta_data('_c767_quote_request', 'yes');
        $order->save();
        $order->update_status('on-hold', $instructions, true);

        do_action('c767_checkout_order_created', $order);

        return rest_ensure_response([
            'orderId' => $order->get_id(),
            'status' => $order->get_status(),
            'subtotal' => (float) $order->get_subtotal(),
            'tax' => (float) $order->get_total_tax(),
            'shipping' => (float) $order->get_shipping_total(),
            'total' => (float) $order->get_total(),
            'currency' => $order->get_currency(),
            'instructions' => $instructions,
        ]);
    }

    private static function product_id_from_slug($slug)
    {
        if (!$slug) {
            return 0;
        }
        $post = get_page_by_path($slug, OBJECT, 'product');
        return $post ? $post->ID : 0;
    }
}
