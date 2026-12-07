<?php
/**
 * Record the customer's delivery-address review separately from any carrier
 * or postal verification. The map link opens a search when clicked.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_Delivery_Address
{
    private const ORDER_META = '_c767_delivery_address_review';
    private const POSTAL_FIELDS = ['address_1', 'address_2', 'city', 'state', 'postcode', 'country'];

    public static function init()
    {
        add_action('woocommerce_admin_order_data_after_shipping_address', [__CLASS__, 'render_order_review']);
    }

    private static function clean_field($value, $limit, $multiline = false)
    {
        if (!is_string($value)) {
            return '';
        }
        $cleaned = $multiline ? sanitize_textarea_field($value) : sanitize_text_field($value);
        return mb_substr($cleaned, 0, $limit);
    }

    private static function has_destination(array $address)
    {
        return !empty($address['address_1']) && !empty($address['city']) && !empty($address['country']);
    }

    private static function address_fingerprint(array $address, array $details)
    {
        $postal = [];
        foreach (self::POSTAL_FIELDS as $field) {
            $postal[$field] = trim((string) ($address[$field] ?? ''));
        }

        $reviewed = [
            $postal,
            (string) ($address['phone'] ?? ''),
            (string) ($details['landmark'] ?? ''),
            (string) ($details['instructions'] ?? ''),
        ];
        return hash_hmac('sha256', wp_json_encode($reviewed), wp_salt('auth'));
    }

    public static function record_order_review(WC_Order $order, array $shipping, array $reviewed_address)
    {
        $details = [
            'landmark' => self::clean_field($shipping['landmark'] ?? '', 150),
            'instructions' => self::clean_field($shipping['deliveryInstructions'] ?? '', 500, true),
        ];
        $saved_address = $order->get_address('shipping');
        if (($shipping['addressConfirmed'] ?? false) === true
            && self::has_destination($saved_address) && !empty($saved_address['phone'])) {
            $reviewed_fingerprint = self::address_fingerprint($reviewed_address, $details);
            if (hash_equals($reviewed_fingerprint, self::address_fingerprint($saved_address, $details))) {
                $details['confirmed_address_hash'] = $reviewed_fingerprint;
            }
        }
        $order->update_meta_data(self::ORDER_META, $details);
    }

    public static function get_order_review(WC_Order $order)
    {
        $stored = $order->get_meta(self::ORDER_META, true);
        $details = is_array($stored) ? $stored : [];
        $previous_hash = (string) ($details['confirmed_address_hash'] ?? '');
        $current_address = $order->get_address('shipping');
        $confirmed = $previous_hash !== ''
            && hash_equals($previous_hash, self::address_fingerprint($current_address, $details));

        return [
            'status' => $confirmed ? 'Customer confirmed' : 'Needs review',
            'landmark' => (string) ($details['landmark'] ?? ''),
            'instructions' => (string) ($details['instructions'] ?? ''),
        ];
    }

    private static function map_url(array $address)
    {
        if (!self::has_destination($address)) {
            return '';
        }

        $countries = WC()->countries->get_countries();
        $address['country'] = $countries[$address['country']] ?? $address['country'];
        $parts = [];
        foreach (['address_1', 'city', 'state', 'postcode', 'country'] as $field) {
            $value = trim((string) ($address[$field] ?? ''));
            if ($value !== '') {
                $parts[] = $value;
            }
        }

        return 'https://www.google.com/maps/search/?api=1&query=' . rawurlencode(implode(', ', $parts));
    }

    public static function render_order_review(WC_Order $order)
    {
        if (!current_user_can('manage_woocommerce')
            || $order->get_meta('_c767_uniform_fulfillment_method', true) === 'local-pickup') {
            return;
        }

        $address = $order->get_address('shipping');
        if (empty($address['address_1']) && empty($address['city'])) {
            return;
        }
        $review = self::get_order_review($order);
        $map_url = self::map_url($address);
        echo '<p><strong>Delivery address review</strong><br>' . esc_html($review['status']) . '</p>';
        if ($review['landmark'] !== '') {
            echo '<p><strong>Nearby landmark</strong><br>' . esc_html($review['landmark']) . '</p>';
        }
        if ($review['instructions'] !== '') {
            echo '<p><strong>Delivery instructions</strong><br>' . nl2br(esc_html($review['instructions'])) . '</p>';
        }
        if ($map_url !== '') {
            echo '<p><a href="' . esc_url($map_url) . '" target="_blank" rel="noopener noreferrer">Open in Google Maps</a></p>';
        }
    }
}
