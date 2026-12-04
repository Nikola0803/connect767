<?php
/** Local provider-contract checks. All upstream responses are fixtures. */
define('ABSPATH', __DIR__);
define('MINUTE_IN_SECONDS', 60);
define('HOUR_IN_SECONDS', 3600);
define('C767_US_ADDRESS_VERIFICATION', true);
define('C767_LOB_API_KEY', 'live_local_fixture_only');
define('C767_US_ADDRESS_REGIONS', ['TX', 'NY', 'AE', 'AK', 'HI']);

class WP_Error
{
    public $code;
    public function __construct($code) { $this->code = $code; }
    public function get_error_code() { return $this->code; }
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
    public static $lookup_status = 'ok';
    public static function claim_lookup($operation)
    {
        $GLOBALS['lookup_operations'][] = $operation;
        return self::$lookup_status;
    }
    public static function approved_review() { return null; }
    public static function review_status() { return 'pending'; }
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
function set_transient($key, $value, $seconds) { $GLOBALS['transients'][$key] = $value; return true; }
function delete_transient($key) { unset($GLOBALS['transients'][$key]); }
function wp_remote_retrieve_response_code($reply) { return $reply['code']; }
function wp_remote_retrieve_body($reply) { return $reply['raw_body'] ?? json_encode($reply['body']); }
function wp_safe_remote_post($url, $options)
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
$checks = 0;
$events = [];
$transients = [];
$provider_calls = [];
$lookup_operations = [];
$_SERVER['REMOTE_ADDR'] = '192.0.2.44';
$shipping = [
    'address1' => '10 Test Ave', 'address2' => 'APT 2', 'city' => 'Houston',
    'state' => 'TX', 'postcode' => '77044', 'country' => 'US',
    'first_name' => 'Fixture', 'email' => 'fixture@example.test', 'phone' => '555-0100',
];
$candidate = [
    'id' => 'us_ver_fixture',
    'object' => 'us_verification',
    'primary_line' => '10 TEST AVE APT 2',
    'secondary_line' => '',
    'deliverability' => 'deliverable',
    'components' => [
        'secondary_designator' => 'APT', 'secondary_number' => '2',
        'city' => 'HOUSTON', 'state' => 'TX', 'zip_code' => '77044', 'zip_code_plus_4' => '1234',
        'address_type' => 'residential', 'record_type' => 'highrise', 'default_building_address' => false,
    ],
    'deliverability_analysis' => [
        'dpv_confirmation' => 'Y', 'dpv_vacant' => 'N', 'dpv_active' => 'Y',
        'dpv_inactive_reason' => '', 'dpv_cmra' => 'N', 'dpv_footnotes' => ['AA', 'BB'],
    ],
];
$verify = static function ($address, $token = '') {
    return C767_US_Shipping_Address::verify(new WP_REST_Request(['shipping' => $address, 'reviewToken' => $token]))->data;
};
$woo = C767_US_Shipping_Address::postal_address($shipping);
check_address(is_wp_error(C767_US_Shipping_Address::require_verified($woo)), 'Unverified checkout must fail.');
$former_key = 'c767_us_verified_' . hash_hmac('sha256', wp_json_encode(array_map('strtoupper', $woo)), wp_salt('auth'));
$transients[$former_key] = ['provider' => 'Smarty', 'address' => $woo];
check_address(is_wp_error(C767_US_Shipping_Address::require_verified($woo)), 'Old Smarty transients do not authorize a Lob checkout.');
check_address(C767_US_Shipping_Address::require_verified(array_replace($woo, ['country' => 'DM']))['country'] === 'DM', 'International checkout stays in its usual flow.');
check_address($verify(array_replace($shipping, ['state' => 'PR']))['status'] === 'carrier_unavailable', 'Unsupported regions are excluded.');
check_address($verify(array_replace($shipping, ['postcode' => '123']))['status'] === 'unverified' && !$lookup_operations, 'Incomplete inputs do not spend a lookup.');

$deliverability_cases = [
    ['deliverable_missing_unit', 'D', 'secondary_required'],
    ['deliverable_incorrect_unit', 'S', 'secondary_invalid'],
    ['deliverable_unnecessary_unit', 'S', 'secondary_invalid'],
    ['undeliverable', 'N', 'unverified'],
    ['deliverable', 'N', 'unverified'],
    ['deliverable', '', 'unverified'],
    ['undeliverable', 'Y', 'unverified'],
];
foreach ($deliverability_cases as [$deliverability, $dpv, $status]) {
    $fixture = $candidate;
    $fixture['deliverability'] = $deliverability;
    $fixture['deliverability_analysis']['dpv_confirmation'] = $dpv;
    $provider_reply = ['code' => 200, 'body' => $fixture];
    check_address($verify($shipping)['status'] === $status, 'Unexpected deliverability outcome for ' . $deliverability . '/' . $dpv);
}
foreach (['dpv_vacant' => 'Y', 'dpv_active' => 'N', 'dpv_cmra' => 'Y', 'dpv_footnotes' => ['AA', 'BB', 'R7']] as $indicator => $value) {
    $fixture = $candidate;
    $fixture['deliverability_analysis'][$indicator] = $value;
    $provider_reply = ['code' => 200, 'body' => $fixture];
    check_address($verify($shipping)['status'] === 'manual_review', 'Postal restriction was ignored: ' . $indicator);
}
foreach ([[], [$candidate, $candidate], array_replace($candidate, ['object' => 'us_autocompletion'])] as $bad_response) {
    $provider_reply = ['code' => 200, 'body' => $bad_response];
    check_address($verify($shipping)['status'] === 'unavailable', 'Unexpected response shape must fail closed.');
}
$provider_reply = ['code' => 200, 'raw_body' => 'invalid JSON'];
check_address($verify($shipping)['status'] === 'unavailable', 'An invalid provider response cannot authorize checkout.');
foreach ([401, 402, 403, 429, 503] as $code) {
    $provider_reply = ['code' => $code, 'body' => ['error' => ['message' => 'private fixture detail ' . C767_LOB_API_KEY]]];
    $result = $verify($shipping);
    check_address($result['status'] === 'unavailable' && $result['reviewAvailable'], 'Provider error must preserve manual review: ' . $code);
    check_address(strpos(wp_json_encode($result), 'private fixture detail') === false, 'Provider details are kept server-side.');
}
$provider_reply = new WP_Error('http_request_failed');
check_address($verify($shipping)['status'] === 'unavailable', 'Network error must fail closed.');
check_address($verify($shipping, 'unreleased-review')['status'] === 'manual_review', 'Pending review cannot supply evidence.');

$fixture = $candidate;
$fixture['components'] = array_replace($fixture['components'], ['city' => 'SAN JUAN', 'state' => 'PR', 'zip_code' => '00901']);
$provider_reply = ['code' => 200, 'body' => $fixture];
check_address($verify($shipping)['status'] === 'carrier_unavailable', 'A provider correction must remain inside the configured regions.');

$provider_reply = ['code' => 200, 'body' => $candidate];
$suggested = $verify($shipping);
check_address($suggested['status'] === 'correction' && $suggested['address']['postcode'] === '77044-1234'
    && $suggested['address']['address1'] === '10 TEST AVE' && $suggested['address']['address2'] === 'APT 2', 'Show the full standardized destination and unit.');
$last_call = end($provider_calls);
check_address($last_call['url'] === 'https://api.lob.com/v1/us_verifications', 'Verify through the Lob POST endpoint.');
check_address($last_call['options']['headers']['Authorization'] === 'Basic ' . base64_encode(C767_LOB_API_KEY . ':')
    && ($last_call['options']['redirection'] ?? null) === 0, 'Keep the private key in the server authorization header.');
check_address(json_decode($last_call['options']['body'], true) == [
    'primary_line' => '10 Test Ave', 'secondary_line' => 'APT 2', 'city' => 'Houston', 'state' => 'TX', 'zip_code' => '77044',
], 'Send only postal verification fields to Lob.');
$updated = C767_US_Shipping_Address::postal_address($suggested['address']);
check_address(is_wp_error(C767_US_Shipping_Address::require_verified($updated)), 'A proposed correction alone does not verify this address.');
$provider_reply = new WP_Error('http_request_failed');
$calls = count($provider_calls);
check_address($verify(array_replace($suggested['address'], ['address2' => 'APT 5']))['status'] === 'unavailable'
    && count($provider_calls) === $calls + 1, 'Editing a proposed correction requires a fresh Lob lookup.');
$calls = count($provider_calls);
check_address($verify($suggested['address'])['status'] === 'verified' && count($provider_calls) === $calls, 'Confirming the exact proposed correction uses the existing Lob result.');
$evidence = C767_US_Shipping_Address::verification_evidence($updated);
check_address($evidence['provider'] === 'Lob' && $evidence['original']['postcode'] === '77044'
    && $evidence['classification'] === 'residential', 'Record Lob evidence, the original ZIP, and the verified classification.');
check_address(is_wp_error(C767_US_Shipping_Address::require_verified(array_replace($updated, ['address_2' => 'APT 5']))), 'Edited units require fresh evidence.');
$calls = count($provider_calls);
check_address($verify($suggested['address'])['status'] === 'verified' && count($provider_calls) === $calls, 'Reuse exact evidence and avoid duplicate lookups.');

$fixture = array_replace($candidate, ['primary_line' => '11 TEST AVE', 'secondary_line' => 'APT 2']);
$provider_reply = ['code' => 200, 'body' => $fixture];
$separate_unit = $verify(array_replace($shipping, ['address1' => '11 Test Ave', 'postcode' => '77044-1234']));
check_address($separate_unit['status'] === 'verified' && $separate_unit['address']['address2'] === 'APT 2', 'A confirmed unit can appear on the separate secondary line.');

$po_box = array_replace($shipping, ['address1' => 'PO BOX 321', 'address2' => '', 'postcode' => '77044-1234']);
$fixture = $candidate;
$fixture['primary_line'] = 'PO BOX 321';
unset($fixture['components']['secondary_designator'], $fixture['components']['secondary_number']);
$fixture['components']['record_type'] = 'po_box';
$provider_reply = ['code' => 200, 'body' => $fixture];
check_address($verify($po_box)['status'] === 'verified', 'A confirmed PO Box has postal evidence.');
check_address(C767_US_Shipping_Address::verification_evidence(C767_US_Shipping_Address::postal_address($po_box))['carrier_status'] === 'postal_only', 'PO Boxes require a postal-compatible shipping method.');

$provider_reply = ['code' => 200, 'body' => [
    'id' => 'us_auto_fixture', 'object' => 'us_autocompletion',
    'suggestions' => [
        ['primary_line' => '10 TEST AVE', 'city' => 'HOUSTON', 'state' => 'TX', 'zip_code' => '77044'],
        ['primary_line' => '10 TEST AVE', 'city' => 'SAN JUAN', 'state' => 'PR', 'zip_code' => '00901'],
    ],
]];
$response = C767_US_Shipping_Address::suggest(new WP_REST_Request(['search' => '10 Te']));
check_address($response->data['suggestions'] === [[
    'address1' => '10 TEST AVE', 'address2' => '', 'city' => 'HOUSTON', 'state' => 'TX',
    'postcode' => '77044', 'entries' => 0, 'selection' => '',
]], 'Return flat suggestions only in supported regions.');
$selected = array_replace($response->data['suggestions'][0], ['country' => 'US']);
check_address(is_wp_error(C767_US_Shipping_Address::require_verified(C767_US_Shipping_Address::postal_address($selected))), 'Selecting an autocomplete suggestion does not authorize checkout.');
$last_call = end($provider_calls);
check_address($last_call['url'] === 'https://api.lob.com/v1/us_autocompletions'
    && (json_decode($last_call['options']['body'], true)['address_prefix'] ?? '') === '10 Te', 'Send the typed prefix to the Lob autocomplete POST endpoint.');
check_address($last_call['options']['headers']['Authorization'] === 'Basic ' . base64_encode(C767_LOB_API_KEY . ':')
    && !isset($last_call['options']['headers']['X-Forwarded-For']), 'Authenticate autocomplete without forwarding the client IP.');
$calls = count($provider_calls);
$response = C767_US_Shipping_Address::suggest(new WP_REST_Request(['selected' => 'obsolete-entry-id']));
check_address($response->data['suggestions'] === [] && count($provider_calls) === $calls, 'Obsolete expansion requests do not spend a lookup.');

C767_US_Address_Admin::$lookup_status = 'budget_exhausted';
check_address(is_wp_error(C767_US_Shipping_Address::suggest(new WP_REST_Request(['search' => '10 Te'])))
    && count($provider_calls) === $calls, 'An exhausted autocomplete budget lets the customer enter the address manually.');
check_address($verify($shipping)['status'] === 'unavailable' && count($provider_calls) === $calls, 'The daily cap blocks new provider calls.');
C767_US_Address_Admin::$lookup_status = 'monthly_limit';
$result = $verify($shipping);
check_address($result['status'] === 'manual_review' && $result['reviewAvailable'] && count($provider_calls) === $calls, 'The monthly verification cap routes new addresses to manual review without calling Lob.');
check_address($verify($suggested['address'])['status'] === 'verified' && count($provider_calls) === $calls, 'Existing verification remains usable at the monthly cap.');
check_address(is_wp_error(C767_US_Shipping_Address::require_verified($woo)), 'Exhausted verification cannot authorize checkout.');
check_address(in_array(['verify', 'monthly_limit'], $events, true) && in_array('suggest', $lookup_operations, true), 'Account for verification and autocomplete by operation.');
check_address(strpos(wp_json_encode($events), C767_LOB_API_KEY) === false
    && strpos(wp_json_encode($events), $shipping['address1']) === false, 'Lookup metrics exclude credentials and customer addresses.');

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

echo $checks . " Lob response, checkout evidence, and scope checks passed.\n";
