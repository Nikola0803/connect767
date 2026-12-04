<?php
/**
 * Isolated regression checks for review tokens, geographic scope, and order audits.
 * Run with php scripts/test-us-address-admin.php.
 */

define('ABSPATH', __DIR__);
define('HOUR_IN_SECONDS', 3600);
define('DAY_IN_SECONDS', 86400);

class WP_Error
{
    public $code;

    public function __construct($code)
    {
        $this->code = $code;
    }
}

class WP_REST_Request
{
    private $params;

    public function __construct(array $params)
    {
        $this->params = $params;
    }

    public function get_param($name)
    {
        return $this->params[$name] ?? null;
    }
}

class WP_REST_Response
{
    public $data;
    public $status;
    public $headers;

    public function __construct($data, $status, $headers)
    {
        $this->data = $data;
        $this->status = $status;
        $this->headers = $headers;
    }
}

class C767_Stripe_Checkout
{
    public static $limited = false;

    public static function check_public_rate_limit()
    {
        return self::$limited ? new WP_Error('c767_checkout_rate_limit') : true;
    }
}

class C767_US_Shipping_Address
{
    public static $enabled = true;

    public static function postal_address(array $address)
    {
        return $address;
    }

    public static function requires_verification(array $address)
    {
        return self::$enabled && ($address['country'] ?? '') === 'US';
    }

    public static function allowed_region($state)
    {
        return in_array($state, ['CA', 'TX', 'NY'], true);
    }
}

class C767_WooCommerce
{
    public static function postal_address_hash(array $address)
    {
        return hash('sha256', json_encode(array_map('strtoupper', [
            $address['address_1'], $address['address_2'], $address['city'],
            $address['state'], $address['postcode'], $address['country'],
        ])));
    }
}

class TestOrder
{
    public $meta = [];

    public function get_meta($key)
    {
        return $this->meta[$key] ?? null;
    }

    public function update_meta_data($key, $value)
    {
        $this->meta[$key] = $value;
    }
}

class TestLookupBudget
{
    public $options = 'wp_options';
    public $counts = [];

    public function prepare($sql, ...$args)
    {
        return [$sql, $args];
    }

    public function query($prepared)
    {
        [$sql, $args] = $prepared;
        $key = $args[0];
        if (strpos($sql, 'INSERT IGNORE') !== false) {
            $this->counts[$key] = $this->counts[$key] ?? 0;
            return 1;
        }
        if (strpos($sql, ') + 1') !== false && $this->counts[$key] < $args[1]) {
            $this->counts[$key]++;
            return 1;
        }
        if (strpos($sql, ') - 1') !== false && $this->counts[$key] > 0) {
            $this->counts[$key]--;
            return 1;
        }
        return 0;
    }
}

function apply_filters($hook, $value)
{
    return $hook === 'c767_us_address_daily_lookup_limit' ? C767_US_Address_Admin::daily_limit($value) : $value;
}

function is_wp_error($value)
{
    return $value instanceof WP_Error;
}

function sanitize_email($value)
{
    return filter_var($value, FILTER_SANITIZE_EMAIL);
}

function is_email($value)
{
    return filter_var($value, FILTER_VALIDATE_EMAIL);
}

function sanitize_textarea_field($value)
{
    return strip_tags(trim($value));
}

function wp_html_excerpt($value, $length)
{
    return substr($value, 0, $length);
}

function wp_salt()
{
    return 'manual-address-review-test-salt';
}

function wp_insert_post($post)
{
    $id = count($GLOBALS['review_posts']) + 1;
    $GLOBALS['review_posts'][$id] = (object) [
        'ID' => $id,
        'post_type' => $post['post_type'],
        'post_status' => $post['post_status'],
    ];
    $GLOBALS['review_meta'][$id] = $post['meta_input'];
    return $id;
}

function get_post($id)
{
    return $GLOBALS['review_posts'][$id] ?? null;
}

function get_post_meta($id, $key)
{
    return $GLOBALS['review_meta'][$id][$key] ?? '';
}

function get_option($key, $default)
{
    return $GLOBALS['review_settings'][$key] ?? $default;
}

function address_check($passed, $message)
{
    if (!$passed) {
        throw new RuntimeException($message);
    }
    $GLOBALS['address_checks']++;
}

$GLOBALS['review_posts'] = [];
$GLOBALS['review_meta'] = [];
$GLOBALS['review_settings'] = [];
$GLOBALS['address_checks'] = 0;
require __DIR__ . '/../connect767-cms/includes/class-us-address-admin.php';

$original = ['address_1' => '10 TEST STREET', 'address_2' => 'APT 2', 'city' => 'TEST CITY', 'state' => 'TX', 'postcode' => '77044', 'country' => 'US'];
$request = static function ($address, $email = 'test@example.com') {
    return C767_US_Address_Admin::request_review(new WP_REST_Request(['shipping' => $address, 'email' => $email]));
};

$response = $request($original);
$token = $response->data['reviewToken'];
address_check($response->status === 201 && $response->data['status'] === 'manual_review', 'A complete in-scope address can request review.');
address_check($response->headers['Cache-Control'] === 'private, no-store', 'The browser review token is non-cacheable.');
address_check(strpos(json_encode($GLOBALS['review_meta']), explode('.', $token)[1]) === false, 'Only a token hash is stored.');
address_check(C767_US_Address_Admin::approved_review($original, $token) === null, 'Pending requests cannot be used for checkout.');
address_check(C767_US_Address_Admin::review_status($original, $token) === 'pending', 'A verified bearer token can see its current review state.');

$decision = ['status' => 'approved', 'at' => '2026-12-03T20:00:00Z', 'expires' => time() + HOUR_IN_SECONDS, 'reviewer' => 12, 'reason' => 'New construction', 'evidence' => 'Carrier confirmed the delivery point.'];
$GLOBALS['review_meta'][1]['_c767_address_resolution'] = $decision;
$verified = C767_US_Address_Admin::approved_review($original, $token);
address_check($verified['status'] === 'manual_approved' && $verified['provider'] === 'manual' && $verified['dpv'] === '', 'Manual approval is distinct from postal confirmation.');
address_check($verified['review_reference'] === 'C767-ADR-1' && $verified['address'] === $original, 'Approval identifies the exact request and address.');
address_check(C767_US_Address_Admin::approved_review(array_replace($original, ['address_2' => 'APT 3']), $token) === null, 'A changed apartment cannot reuse approval.');
address_check(C767_US_Address_Admin::approved_review($original, '1.' . str_repeat('0', 64)) === null, 'A guessed review token is rejected.');
address_check(C767_US_Address_Admin::review_status($original, '1.' . str_repeat('0', 64)) === '', 'Review status is private even when a request ID is known.');
$GLOBALS['review_meta'][1]['_c767_address_resolution'] = array_replace($decision, ['expires' => time() - 1]);
address_check(C767_US_Address_Admin::approved_review($original, $token) === null, 'Expired approval cannot be used.');
$GLOBALS['review_meta'][1]['_c767_address_resolution'] = array_replace($decision, ['status' => 'rejected']);
address_check(C767_US_Address_Admin::approved_review($original, $token) === null, 'Rejected approval cannot be used.');

foreach ([['country' => 'DM'], ['state' => 'PR'], ['postcode' => 'ABC'], ['address_1' => '']] as $invalid) {
    address_check(is_wp_error($request(array_replace($original, $invalid))), 'Unsupported or incomplete addresses must not enter the queue.');
}
address_check(is_wp_error($request($original, 'invalid')), 'Review requires a valid contact email.');
C767_Stripe_Checkout::$limited = true;
address_check($request($original)->code === 'c767_checkout_rate_limit', 'Review requests obey anonymous rate limits.');
C767_Stripe_Checkout::$limited = false;
C767_US_Shipping_Address::$enabled = false;
address_check(is_wp_error($request($original)), 'Reviews are scoped to enabled U.S. verification.');
C767_US_Shipping_Address::$enabled = true;

$order = new TestOrder();
C767_US_Address_Admin::record_order_verification($order, $verified);
$audit = $order->meta['_c767_shipping_verification'];
address_check($audit['status'] === 'manual_approved' && $audit['address_hash'] === C767_WooCommerce::postal_address_hash($original), 'Approved checkout evidence is persisted with an exact address identity.');
address_check($order->meta['_c767_shipping_verification_required'] === 'yes' && strpos(json_encode($audit), $token) === false, 'The order retains the verification requirement without storing the browser token.');
address_check($audit['review_decision']['reviewer'] === 12 && $audit['review_decision']['evidence'] === $decision['evidence'], 'Manual approvals preserve staff evidence after the review queue expires.');
C767_US_Address_Admin::record_order_verification($order, array_replace($verified, ['address' => array_replace($original, ['address_2' => 'APT 3'])]));
address_check($order->meta['_c767_shipping_verification']['history'][0]['address'] === $original, 'Address changes retain the prior verification record.');

$GLOBALS['review_settings']['c767_us_address_settings'] = ['daily_limit' => 400, 'daily_budget' => 100, 'suggest_cost' => 420, 'verify_cost' => 1700, 'regions' => ['TX', 'NY', 'PR']];
address_check(C767_US_Address_Admin::daily_limit(1000) === 58, 'The spending cap bounds the total using the highest unit price.');
address_check(C767_US_Address_Admin::limit_regions(['TX', 'CA', 'DC']) === ['TX'], 'Administrator settings only narrow server-supported coverage.');

$wpdb = new TestLookupBudget();
$GLOBALS['review_settings']['c767_us_address_settings'] = [];
$day_key = 'c767_us_addr_budget_' . gmdate('Ymd');
$month_key = 'c767_us_addr_lob_verify_' . gmdate('Ym');
$prior_month_key = 'c767_us_addr_lob_verify_' . gmdate('Ym', strtotime('first day of last month UTC'));
$wpdb->counts[$prior_month_key] = 300;
address_check(C767_US_Address_Admin::claim_lookup('verify') === 'ok' && $wpdb->counts[$month_key] === 1, 'A new UTC month has its own quota.');
$wpdb->counts[$month_key] = 299;
address_check(C767_US_Address_Admin::claim_lookup('verify') === 'ok' && $wpdb->counts[$month_key] === 300, 'The 300th verification is allowed.');
address_check(C767_US_Address_Admin::claim_lookup('verify') === 'monthly_limit' && $wpdb->counts[$month_key] === 300, 'The 301st verification is rejected.');
address_check($wpdb->counts[$day_key] === 2, 'A rejected monthly reservation does not use the daily allowance.');
address_check(C767_US_Address_Admin::claim_lookup('suggest') === 'ok' && $wpdb->counts[$day_key] === 3, 'Autocomplete remains available under the daily cap.');
address_check($wpdb->counts[$month_key] === 300, 'Autocomplete does not consume the monthly verification quota.');
$GLOBALS['review_settings']['c767_us_address_settings'] = ['daily_limit' => 3];
address_check(C767_US_Address_Admin::claim_lookup('suggest') === 'budget_exhausted' && $wpdb->counts[$day_key] === 3, 'The shared daily limit still stops autocomplete.');
address_check(C767_US_Address_Admin::claim_lookup('verify') === 'budget_exhausted', 'Verification respects the shared daily limit.');

echo $GLOBALS['address_checks'] . " manual review, usage limits, and address administration checks passed.\n";
