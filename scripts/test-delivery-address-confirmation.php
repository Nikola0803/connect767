<?php
/** Run locally with php scripts/test-delivery-address-confirmation.php. */

define('ABSPATH', __DIR__);

class WC_Order
{
    public $shipping;
    private $meta = [];

    public function __construct(array $shipping)
    {
        $this->shipping = $shipping;
    }

    public function get_address($type)
    {
        return $type === 'shipping' ? $this->shipping : [];
    }

    public function update_meta_data($key, $value)
    {
        $this->meta[$key] = $value;
    }

    public function get_meta($key, $single = true)
    {
        return $this->meta[$key] ?? '';
    }
}

class Delivery_Test_Countries
{
    public function get_countries() { return ['DM' => 'Dominica', 'US' => 'United States']; }
    public function get_states($country) { return $country === 'US' ? ['TX' => 'Texas'] : []; }
}

class WP_Error
{
    public $code;
    public function __construct($code) { $this->code = $code; }
}

function WC() { return (object) ['countries' => new Delivery_Test_Countries()]; }
function wp_json_encode($value) { return json_encode($value); }
function wp_salt($scheme) { return 'delivery-confirmation-test-' . $scheme; }
function sanitize_text_field($value) { return trim(strip_tags($value)); }
function sanitize_textarea_field($value) { return trim(strip_tags($value)); }
function wc_sanitize_phone_number($value) { return preg_replace('/[^0-9+ .()-]/', '', $value); }
function esc_html($value) { return htmlspecialchars($value, ENT_QUOTES, 'UTF-8'); }
function esc_url($value) { return esc_html($value); }
function current_user_can($capability) { return $GLOBALS['delivery_test_admin']; }

if (!function_exists('mb_substr')) {
    function mb_substr($value, $start, $length)
    {
        return implode('', array_slice(preg_split('//u', $value, -1, PREG_SPLIT_NO_EMPTY), $start, $length));
    }
}

require __DIR__ . '/../connect767-cms/includes/class-delivery-address.php';
require __DIR__ . '/../connect767-cms/includes/class-woocommerce.php';

$count = 0;
$check = static function ($condition, $label) use (&$count) {
    if (!$condition) {
        throw new RuntimeException($label);
    }
    $count++;
};
$render = static function ($order) {
    ob_start();
    C767_Delivery_Address::render_order_review($order);
    return ob_get_clean();
};
$GLOBALS['delivery_test_admin'] = true;

$fields = [
    'firstName' => 'Jordan', 'lastName' => 'Example', 'country' => 'DM',
    'city' => 'Roseau', 'address1' => "Queen's Lane & Hill Road", 'address2' => 'Unit 4',
    'postcode' => '', 'phone' => '+1 767 555 0100', 'landmark' => 'The yellow gate',
    'deliveryInstructions' => "Call first.\nPlease use the side gate.", 'addressConfirmed' => true,
];
$shipping = C767_WooCommerce::sanitize_shipping_address($fields);
$check(is_array($shipping) && $shipping['postcode'] === '', 'Dominica shipping accepts a street description without a postal code.');
$order = new WC_Order($shipping);
$check(C767_Delivery_Address::get_order_review($order)['status'] === 'Needs review', 'A legacy order requires manual review.');
C767_Delivery_Address::record_order_review($order, $fields, $shipping);
$review = C767_Delivery_Address::get_order_review($order);
$check($review['status'] === 'Customer confirmed', 'A customer-confirmed address is recorded.');
$check($review['landmark'] === $fields['landmark'] && $review['instructions'] === $fields['deliveryInstructions'],
    'Delivery landmark and multiline instructions persist with the order.');

$html = $render($order);
$check(strpos($html, 'Customer confirmed') !== false && strpos($html, 'Open in Google Maps') !== false, 'The admin panel exposes the review and Maps link.');
$check((bool) preg_match('/href="([^"]+)"/', $html, $link), 'The admin link is rendered as an anchor.');
$url = html_entity_decode($link[1], ENT_QUOTES, 'UTF-8');
parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
$check(parse_url($url, PHP_URL_HOST) === 'www.google.com' && ($query['api'] ?? null) === '1', 'The link uses the standard Google Maps URL.');
$check(($query['query'] ?? '') === "Queen's Lane & Hill Road, Roseau, Dominica",
    'The encoded street-level query excludes unit, phone, landmark, and notes.');
$check(stripos($html, 'Google verified') === false, 'The link is never represented as provider verification.');

$order->shipping['address_2'] = 'Unit 5';
$check(C767_Delivery_Address::get_order_review($order)['status'] === 'Needs review', 'An edit to the unit makes the former confirmation stale.');
$order->shipping['address_2'] = 'Unit 4';
$order->shipping['city'] = 'Portsmouth';
$check(C767_Delivery_Address::get_order_review($order)['status'] === 'Needs review', 'An admin address edit makes the former confirmation stale.');
$check(strpos($render($order), 'Portsmouth') !== false, 'The admin link reflects the current address after edits.');

$saved = new WC_Order($shipping);
C767_Delivery_Address::record_order_review($saved, array_replace($fields, ['addressConfirmed' => false]), $shipping);
$check(C767_Delivery_Address::get_order_review($saved)['status'] === 'Needs review', 'An explicitly unconfirmed address is never marked confirmed.');
C767_Delivery_Address::record_order_review($saved, $fields, array_replace($shipping, ['address_1' => 'Old street']));
$check(C767_Delivery_Address::get_order_review($saved)['status'] === 'Needs review', 'The saved WooCommerce address must match the reviewed address.');

$us = C767_WooCommerce::sanitize_shipping_address(array_replace($fields, ['country' => 'US', 'state' => 'TX']));
$check($us instanceof WP_Error && $us->code === 'c767_incomplete_shipping_address', 'U.S. ZIP requirements remain in place.');
$GLOBALS['delivery_test_admin'] = false;
$check($render($order) === '', 'Unauthorised viewers cannot see private delivery details.');

echo $count . " delivery address confirmation checks passed.\n";
