<?php
/** Local provider-contract checks. All upstream responses are fixtures. */
define('ABSPATH', __DIR__);
define('MINUTE_IN_SECONDS', 60);
define('HOUR_IN_SECONDS', 3600);
define('C767_US_ADDRESS_VERIFICATION', true);
define('C767_SMARTY_AUTH_ID', 'local-test-id');
define('C767_SMARTY_AUTH_TOKEN', 'local-test-token');
define('C767_US_ADDRESS_REGIONS', ['TX', 'NY', 'AE', 'AK', 'HI']);

class WP_Error
{
    public $code;
    public function __construct($code) { $this->code = $code; }
}
class WP_REST_Request
{
    private $params;
    public function __construct($params) { $this->params = $params; }
    public function get_param($key) { return $this->params[$key] ?? null; }
}
class WP_REST_Response
{
    public $data;
    public function __construct($data) { $this->data = $data; }
}
class C767_Stripe_Checkout
{
    public static function check_public_rate_limit() { return true; }
}
class C767_US_Address_Admin
{
    public static function approved_review() { return null; }
    public static function review_status() { return 'pending'; }
}
class LookupDatabase
{
    public $options = 'wp_options';
    public $reserved = true;
    public function prepare($query, ...$values) { return $query; }
    public function query($query) { return $this->reserved ? 1 : 0; }
}
function wp_html_excerpt($text, $length) { return substr($text, 0, $length); }
function sanitize_text_field($text) { return strip_tags($text); }
function absint($value) { return abs((int) $value); }
function wp_json_encode($value) { return json_encode($value); }
function wp_salt($context) { return 'test-secret-' . $context; }
function is_wp_error($value) { return $value instanceof WP_Error; }
function apply_filters($tag, $value) { return $value; }
function do_action($tag, ...$args) { $GLOBALS['events'][] = $args; }
function get_transient($key) { return $GLOBALS['transients'][$key] ?? false; }
function set_transient($key, $value, $seconds) { $GLOBALS['transients'][$key] = $value; }
function delete_transient($key) { unset($GLOBALS['transients'][$key]); }
function wp_remote_retrieve_response_code($reply) { return $reply['code']; }
function wp_remote_retrieve_body($reply) { return json_encode($reply['body']); }
function wp_safe_remote_get($url, $options)
{
    $GLOBALS['provider_calls'][] = ['url' => $url, 'options' => $options];
    return $GLOBALS['provider_reply'];
}
function check_address($condition, $message)
{
    if (!$condition) { throw new RuntimeException($message); }
    $GLOBALS['checks']++;
}

require __DIR__ . '/../connect767-cms/includes/class-us-shipping-address.php';
require __DIR__ . '/../connect767-cms/includes/class-woocommerce.php';
$wpdb = new LookupDatabase();
$checks = 0;
$events = [];
$transients = [];
$provider_calls = [];
$shipping = ['address1' => '10 Test Ave', 'address2' => 'APT 2', 'city' => 'Houston', 'state' => 'TX', 'postcode' => '77044', 'country' => 'US'];
$candidate = [
    'delivery_line_1' => '10 TEST AVE APT 2',
    'components' => ['secondary_designator' => 'APT', 'secondary_number' => '2', 'city_name' => 'HOUSTON', 'state_abbreviation' => 'TX', 'zipcode' => '77044', 'plus4_code' => '1234'],
    'analysis' => ['dpv_match_code' => 'Y', 'dpv_vacant' => 'N', 'dpv_no_stat' => 'N', 'dpv_footnotes' => 'AABB'],
    'metadata' => ['rdi' => 'Residential', 'record_type' => 'H'],
];
$verify = static function ($address, $token = '') {
    return C767_US_Shipping_Address::verify(new WP_REST_Request(['shipping' => $address, 'reviewToken' => $token]))->data;
};
$woo = C767_US_Shipping_Address::postal_address($shipping);
check_address(is_wp_error(C767_US_Shipping_Address::require_verified($woo)), 'Unverified checkout must fail.');
check_address(C767_US_Shipping_Address::require_verified(array_replace($woo, ['country' => 'DM']))['country'] === 'DM', 'International checkout stays in its usual flow.');
check_address($verify(array_replace($shipping, ['state' => 'PR']))['status'] === 'carrier_unavailable', 'Unsupported regions are excluded.');
check_address($verify(array_replace($shipping, ['postcode' => '123']))['status'] === 'unverified' && count($provider_calls) === 0, 'Incomplete inputs do not spend a lookup.');

foreach (['D' => 'secondary_required', 'S' => 'secondary_invalid', 'N' => 'unverified', '' => 'unverified'] as $dpv => $status) {
    $fixture = $candidate;
    $fixture['analysis']['dpv_match_code'] = $dpv;
    $provider_reply = ['code' => 200, 'body' => [$fixture]];
    check_address($verify($shipping)['status'] === $status, 'Unexpected DPV result ' . $dpv);
}
foreach (['dpv_vacant' => 'Y', 'dpv_no_stat' => 'Y', 'dpv_footnotes' => 'AABBR7'] as $indicator => $value) {
    $fixture = $candidate;
    $fixture['analysis'][$indicator] = $value;
    $provider_reply = ['code' => 200, 'body' => [$fixture]];
    check_address($verify($shipping)['status'] === 'manual_review', 'Postal restriction was ignored: ' . $indicator);
}
foreach ([[], [$candidate, $candidate]] as $matches) {
    $provider_reply = ['code' => 200, 'body' => $matches];
    check_address($verify($shipping)['status'] === 'unverified', 'Empty or ambiguous provider results must be rejected.');
}
foreach ([401, 402, 429, 503] as $code) {
    $provider_reply = ['code' => $code, 'body' => []];
    check_address($verify($shipping)['status'] === 'unavailable', 'Provider error must fail closed: ' . $code);
}
$provider_reply = new WP_Error('http_request_failed');
check_address($verify($shipping)['status'] === 'unavailable', 'Network error must fail closed.');
check_address($verify($shipping, 'unreleased-review')['status'] === 'manual_review', 'Pending review cannot supply evidence.');

$provider_reply = ['code' => 200, 'body' => [$candidate]];
$suggested = $verify($shipping);
check_address($suggested['status'] === 'correction' && $suggested['address']['postcode'] === '77044-1234', 'Show the full standardized destination.');
$updated = C767_US_Shipping_Address::postal_address($suggested['address']);
check_address(is_wp_error(C767_US_Shipping_Address::require_verified($updated)), 'A proposed correction alone does not verify this address.');
check_address($verify($suggested['address'])['status'] === 'verified', 'Confirmed correction is independently verified.');
$evidence = C767_US_Shipping_Address::verification_evidence($updated);
check_address($evidence['original']['postcode'] === '77044' && $evidence['classification'] === 'Residential', 'Record the original and the verified classification.');
check_address(is_wp_error(C767_US_Shipping_Address::require_verified(array_replace($updated, ['address_2' => 'APT 5']))), 'Edited units require fresh evidence.');
$calls = count($provider_calls);
check_address($verify($suggested['address'])['status'] === 'verified' && count($provider_calls) === $calls, 'Reuse exact evidence and avoid duplicate lookups.');

$po_box = array_replace($shipping, ['address1' => 'PO BOX 321', 'address2' => '', 'postcode' => '77044-1234']);
$fixture = $candidate;
$fixture['delivery_line_1'] = 'PO BOX 321';
unset($fixture['components']['secondary_designator'], $fixture['components']['secondary_number']);
$fixture['metadata'] = ['rdi' => 'Residential', 'record_type' => 'P'];
$provider_reply = ['code' => 200, 'body' => [$fixture]];
check_address($verify($po_box)['status'] === 'verified', 'A confirmed PO Box has postal evidence.');
check_address(C767_US_Shipping_Address::verification_evidence(C767_US_Shipping_Address::postal_address($po_box))['carrier_status'] === 'postal_only', 'PO Boxes require a postal-compatible shipping method.');

$provider_reply = ['code' => 200, 'body' => ['suggestions' => [
    ['street_line' => '10 Test Ave', 'secondary' => '', 'city' => 'Houston', 'state' => 'TX', 'zipcode' => '77044', 'entries' => 5, 'entry_id' => 'expand123'],
    ['street_line' => '10 Test Ave', 'city' => 'San Juan', 'state' => 'PR', 'zipcode' => '00901'],
]]];
$response = C767_US_Shipping_Address::suggest(new WP_REST_Request(['search' => '10 Te']));
check_address(count($response->data['suggestions']) === 1 && $response->data['suggestions'][0]['selection'] === 'expand123', 'Use only provider suggestions in supported regions.');
$last_call = end($provider_calls);
check_address(strpos($last_call['url'], 'https://us-autocomplete.api.smarty.com/v2/lookup?') === 0, 'Use current HTTPS autocomplete endpoint.');
check_address(strpos($last_call['url'], 'local-test-token') === false && isset($last_call['options']['headers']['Authorization']), 'Use server-only header authentication.');
$wpdb->reserved = false;
$calls = count($provider_calls);
check_address($verify($shipping)['status'] === 'unavailable' && count($provider_calls) === $calls, 'The daily cap blocks new provider calls.');

class CheckoutOrderFixture
{
    public $address;
    public $meta = [];
    public $physical = true;
    public $status = 'processing';
    public $method = 'usps';

    public function get_address() { return $this->address; }
    public function get_meta($key) { return $this->meta[$key] ?? ''; }
    public function update_meta_data($key, $value) { $this->meta[$key] = $value; }
    public function get_status() { return $this->status; }
    public function set_status($status) { $this->status = $status; }
    public function get_changes() { return ['shipping' => $this->address]; }
    public function get_items($type)
    {
        return $type === 'line_item' || $this->method !== '' ? [$this] : [];
    }
    public function get_product() { return $this; }
    public function needs_shipping() { return $this->physical; }
    public function get_method_id() { return $this->method; }
    public function get_method_title() { return $this->method; }
}

$order = new CheckoutOrderFixture();
$order->address = $updated;
check_address(is_wp_error(C767_WooCommerce::require_order_shipping_verification($order)), 'Payment requires persisted evidence on a physical US order.');
$order->physical = false;
check_address(C767_WooCommerce::require_order_shipping_verification($order) === true, 'A digital product bypasses the postal gate.');
$order->physical = true;
$order->address = array_replace($updated, ['country' => 'DM']);
check_address(C767_WooCommerce::require_order_shipping_verification($order) === true, 'Dominica orders bypass the postal gate.');
$order->address = $updated;
$order->meta['_c767_shipping_verification_required'] = 'yes';
$order->meta['_c767_shipping_verification'] = [
    'status' => 'verified', 'address_hash' => C767_WooCommerce::postal_address_hash($updated),
    'carrier_status' => 'eligible_for_rate_check',
];
check_address(C767_WooCommerce::require_order_shipping_verification($order) === true, 'Eligible order evidence can proceed.');
$order->address['address_2'] = 'APT 8';
C767_WooCommerce::hold_unverified_shipping($order);
check_address($order->status === 'on-hold' && $order->meta['_c767_shipping_verification_hold'] === 'yes', 'Address edits hold an otherwise releasable order.');
$order->address = $updated;
$order->meta['_c767_shipping_verification']['carrier_status'] = 'postal_only';
check_address(C767_WooCommerce::require_order_shipping_verification($order) === true, 'An explicit USPS service accepts postal-only addresses.');
$order->method = 'ups';
check_address(is_wp_error(C767_WooCommerce::require_order_shipping_verification($order)), 'A private carrier is blocked for a postal-only address.');
$order->method = '';
check_address(is_wp_error(C767_WooCommerce::require_order_shipping_verification($order)), 'A postal-only order needs a compatible shipping method on file.');

echo $checks . " Smarty response, checkout evidence, and scope checks passed.\n";
