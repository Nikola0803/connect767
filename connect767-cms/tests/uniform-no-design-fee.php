<?php
// Exercises uniform checkout and quote PDFs without WordPress, gateways or mail.
if (PHP_SAPI !== 'cli') {
    exit;
}

define('ABSPATH', __DIR__);
define('DAY_IN_SECONDS', 86400);
define('HOUR_IN_SECONDS', 3600);

class WP_REST_Request
{
    private $params;

    public function __construct(array $params) { $this->params = $params; }
    public function get_param($key) { return $this->params[$key] ?? null; }
}

class WC_Product {}
class WP_Error
{
    public function __construct($code, $message, $data) {}
}

class WC_Order_Item_Shipping
{
    private $total;
    private $title;

    public function set_method_title($title) { $this->title = $title; }
    public function set_method_id($id) {}
    public function set_instance_id($id) {}
    public function set_total($total) { $this->total = $total; }
    public function add_meta_data($key, $value, $unique) {}
    public function get_method_title() { return $this->title; }
    public function get_total() { return $this->total; }
}

class WC_Order
{
    private $subtotal = 0.0;
    private $tax = 0.0;
    private $shipping = null;
    private $addresses = [];

    public function add_product($product, $quantity, $prices) { $this->subtotal += $prices['subtotal']; }
    public function get_item($id) { return null; }
    public function add_item(WC_Order_Item_Shipping $item) { $this->shipping = $item; }
    public function get_items($kind) { return $kind === 'shipping' && $this->shipping ? [$this->shipping] : []; }
    public function set_address($address, $kind) { $this->addresses[$kind] = $address; }
    public function get_address($kind) { return $this->addresses[$kind]; }
    public function get_billing_email() { return $this->addresses['billing']['email']; }
    public function calculate_taxes($address) { $this->tax = 12.34; }
    public function calculate_totals($taxes) {}
    public function get_subtotal() { return $this->subtotal; }
    public function get_total_tax() { return $this->tax; }
    public function get_shipping_total() { return $this->shipping ? $this->shipping->get_total() : 0.0; }
    public function get_total() { return $this->subtotal + $this->tax + $this->get_shipping_total(); }
    public function get_id() { return 1001; }
    public function get_currency() { return 'USD'; }
    public function get_meta($key, $single) { return []; }
    public function update_meta_data($key, $value) {}
    public function set_status($status) {}
    public function update_status($status, $note, $manual) {}
    public function set_payment_method($method) {}
    public function set_payment_method_title($title) {}
    public function set_customer_note($note) {}
    public function save() {}
    public function delete($force) {}
}

class C767_WooCommerce
{
    public static function sanitize_shipping_address(array $shipping) { return $shipping; }
}

class C767_US_Shipping_Address
{
    public static function requires_verification(array $shipping) { return false; }
}

class C767_Design_Studio_Security
{
    public static function attach_order_project($order, $request, $payload) { return true; }
}

class C767_Delivery_Address
{
    public static function record_order_review($order, $request_shipping, $reviewed_address) {}
}

class C767_Stripe_Checkout
{
    public static $intent;

    public static function check_public_rate_limit(...$args) { return true; }
    public static function ensure_order_access_token($order) { return 'test-access-token'; }
    public static function stripe_request($route, $args)
    {
        self::$intent = $args;
        return ['id' => 'pi_test', 'client_secret' => 'test-client-secret'];
    }
}

class C767_PayPal_Checkout
{
    public static $order;

    public static function access_token() { return 'test-paypal-token'; }
    public static function with_verified_shipping($body, $shipping, $verification) { return $body; }
    public static function paypal_request($method, $endpoint, $token, $body)
    {
        self::$order = $body;
        return ['id' => 'test-paypal-order'];
    }
}

class C767_REST_Auth
{
    public static function user_from_request($request) { return (object) ['ID' => 1]; }
}

class C767_Notifications
{
    public static $pdf;

    public static function branded_email_html($body, $heading, $options) { return $body; }
    public static function send_branded_mail($to, $subject, $body, $headers, $options)
    {
        self::$pdf = file_get_contents($options['attachments'][0]);
        return true;
    }
}

function absint($value) { return abs((int) $value); }
function is_wp_error($value) { return $value instanceof WP_Error; }
function is_email($email) { return filter_var($email, FILTER_VALIDATE_EMAIL); }
function sanitize_email($email) { return $email; }
function sanitize_key($key) { return preg_replace('/[^a-z0-9_-]/', '', strtolower($key)); }
function sanitize_text_field($value) { return trim(strip_tags($value)); }
function sanitize_textarea_field($value) { return sanitize_text_field($value); }
function sanitize_file_name($filename) { return $filename; }
function rest_sanitize_boolean($value) { return filter_var($value, FILTER_VALIDATE_BOOLEAN); }
function rest_ensure_response($response) { return $response; }
function get_option($key) { return 1; }
function wc_get_product($id) { return new WC_Product(); }
function wc_create_order($args) { return new WC_Order(); }
function current_time($format, $gmt = false) { return $format === 'timestamp' ? 1764590400 : '2025-12-01 12:00:00'; }
function wp_json_encode($value) { return json_encode($value); }
function wp_parse_args($args, $defaults) { return array_replace($defaults, $args); }
function wp_strip_all_tags($value) { return strip_tags($value); }
function esc_html($value) { return htmlspecialchars($value); }
function wp_date($format, $timestamp) { return gmdate($format, $timestamp); }
function apply_filters($hook, $value) { return $value; }
function c767_frontend_url($path) { return 'https://example.test' . $path; }
function get_temp_dir() { return sys_get_temp_dir(); }
function trailingslashit($path) { return rtrim($path, '/\\') . '/'; }
function wp_unique_filename($directory, $filename) { return uniqid('c767-test-', true) . '-' . $filename; }

require_once __DIR__ . '/../includes/class-uniform-checkout.php';
require_once __DIR__ . '/../includes/class-rest-uniform-quotes.php';

function check($condition, $message)
{
    if (!$condition) throw new RuntimeException($message);
}

$params = [
    'order' => [
        'sport' => 'soccer',
        'roster' => [['name' => 'Test Team', 'quantity' => 22, 'shirtSize' => 'M', 'shortSize' => 'M']],
        'logoApplication' => 'Embroidery',
        'fanJerseyAdded' => true,
        'supporterJerseys' => [['size' => 'M', 'sleeve' => 'Long', 'quantity' => 1]],
        'customOrderTermsAccepted' => true,
        'customOrderTermsVersion' => C767_Uniform_Checkout::CUSTOM_ORDER_TERMS_VERSION,
    ],
    'email' => 'checkout@example.test',
    'shipping' => ['country' => 'DM', 'fulfillmentMethod' => 'shipping'],
];
$prepare = new ReflectionMethod(C767_Uniform_Checkout::class, 'prepare_design_payload');
$prepare->setAccessible(true);
$row = $params['order']['roster'][0];
foreach ([['quantity' => 0], ['quantity' => ''], ['quantity' => '8.9'], ['quantity' => 100], ['quantity' => 125], ['shirtSize' => 'UNKNOWN'], ['shortSize' => '']] as $invalid) {
    $bad = [$row, $invalid + $row];
    check(is_wp_error(C767_REST_Uniform_Quotes::sanitize_roster($bad)), 'Quote silently accepted an invalid roster row.');
    check(is_wp_error($prepare->invoke(null, ['sport' => 'basketball', 'roster' => $bad], 0)), 'Checkout silently accepted an invalid roster row.');
}
$split = [['quantity' => 99] + $row, ['quantity' => '26'] + $row];
$prepared = $prepare->invoke(null, ['sport' => 'basketball', 'roster' => $split], 0);
check($prepared['unit_count'] === 125 && $prepared['kits_total'] === 3750.0, 'Split rows did not retain all units.');
check($prepared['payload']['roster'] === C767_REST_Uniform_Quotes::sanitize_roster($split), 'Quote and stored checkout roster must match.');
$request = new WP_REST_Request($params);
$subtotal = 820.00; // 22 kits with embroidery and one long-sleeved supporter jersey.
$tax = 12.34;
$shipping = 650.00;
$expected_total = 1482.34;
foreach (['quote', 'create_intent', 'create_paypal_order'] as $method) {
    $totals = C767_Uniform_Checkout::$method($request);
    check($totals['subtotal'] === $subtotal, $method . ' changed a product or add-on price.');
    check($totals['tax'] === $tax && $totals['shipping'] === $shipping, $method . ' changed taxes or shipping.');
    check($totals['total'] === $expected_total && !isset($totals['designerFee']), $method . ' returned a design fee.');
}
check(C767_Stripe_Checkout::$intent['amount'] === 148234, 'Stripe received an incorrect amount.');
$paypal = C767_PayPal_Checkout::$order['purchase_units'][0]['amount'];
check($paypal['value'] === '1482.34' && !isset($paypal['breakdown']['handling']), 'PayPal received a design fee.');

$params['shipping']['fulfillmentMethod'] = 'local-pickup';
$local = C767_Uniform_Checkout::create_local_dominica_order(new WP_REST_Request($params));
check($local['status'] === 'on-hold' && $local['shipping'] === 60.00 && $local['total'] === 892.34, 'Local pickup totals are incorrect.');

$legacy_quote = [
    'contact' => ['name' => 'Test Team', 'email' => 'checkout@example.test'],
    'lineItems' => [['label' => 'Team kit', 'quantity' => 22, 'unitPrice' => 35, 'total' => 770]],
    'totals' => ['subtotal' => 770, 'tax' => 12.34, 'shipping' => 650, 'designerFee' => 50, 'total' => 1482.34],
];
$email = C767_REST_Uniform_Quotes::email_copy(new WP_REST_Request($legacy_quote));
check($email['sent'] && strpos(C767_Notifications::$pdf, '$1,432.34 USD') !== false, 'Official quote kept the legacy fee in its total.');
check(stripos(C767_Notifications::$pdf, 'design fee') === false, 'Official quote still names a design fee.');

$ready_made = $legacy_quote;
$ready_made['details'] = ['sourceLabel' => 'Ready-Made Uniform Checkout'];
$ready_made['lineItems'][] = ['label' => 'Coupon / Discount', 'quantity' => 1, 'unitPrice' => -25, 'total' => -25];
$ready_made['totals'] = ['subtotal' => 745, 'tax' => 12.34, 'shipping' => 600, 'total' => 1357.34];
$email = C767_REST_Uniform_Quotes::email_copy(new WP_REST_Request($ready_made));
check($email['sent'] && strpos(C767_Notifications::$pdf, '$1,357.34 USD') !== false, 'Pre-Design quote changed the discounted total.');
check(stripos(C767_Notifications::$pdf, 'design fee') === false, 'Pre-Design quote still names a design fee.');

echo "Uniform quote, Stripe, PayPal, local pickup and shared official PDF checks passed.\n";
