<?php
/** Run in a disposable local WordPress/WooCommerce installation. */

if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !class_exists('C767_WooCommerce')) {
    throw new RuntimeException('This test requires a disposable local WordPress/WooCommerce installation.');
}

add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
add_filter('pre_http_request', static function () {
    return new WP_Error('fixture_offline', 'Hosted Shop fixture cannot make HTTP requests.');
}, PHP_INT_MAX);
update_option('c767_frontend_url', 'https://connect767-shop.example.test');

$check = static function ($condition, $label) {
    if (!$condition) {
        throw new RuntimeException($label);
    }
    echo 'PASS ' . $label . PHP_EOL;
};

$request = static function ($path, array $body, $login_token = '') {
    $request = new WP_REST_Request('POST', '/connect767/v1/checkout' . $path);
    $request->set_body_params($body);
    if ($login_token !== '') {
        $request->set_header('Authorization', 'Bearer ' . $login_token);
    }
    return rest_do_request($request);
};

$product = new WC_Product_Simple();
$product->set_name('Hosted Shop fixture');
$product->set_slug('hosted-shop-fixture');
$product->set_status('publish');
$product->set_virtual(true);
$product->set_regular_price('25');
$product->set_price('25');
$product->set_manage_stock(true);
$product->set_stock_quantity(20);
$product->save();

$cart = [
    'items' => [['slug' => $product->get_slug(), 'qty' => 1]],
    'email' => 'shop-hosted-fixture@example.test',
    'shipping' => ['firstName' => 'Shop', 'lastName' => 'Fixture', 'country' => 'DM'],
];

$hosted = $request('', $cart);
$handoff = $hosted->get_data();
$check($hosted->get_status() === 200 && $handoff['accessToken'] !== ''
    && $hosted->get_headers()['Cache-Control'] === 'private, no-store',
    'A hosted Shop order returns a private capability alongside its payment link');

$proof = ['orderId' => $handoff['orderId'], 'accessToken' => $handoff['accessToken']];
$order = wc_get_order($proof['orderId']);
$order_key = $order->get_order_key();
$unpaid = $request('/hosted/status', $proof);
$check($unpaid->get_data() === [
    'orderId' => $order->get_id(), 'status' => 'payable', 'checkoutUrl' => $handoff['checkoutUrl'],
] && $unpaid->get_headers()['Cache-Control'] === 'private, no-store',
    'Unpaid status resumes the same native payment order without creating another order');

$check($request('/hosted/status', ['orderId' => $order->get_id()])->get_status() === 400
    && $request('/hosted/status', array_replace($proof, ['accessToken' => $order_key]))->get_status() === 403,
    'Hosted status requires the app capability rather than the Woo order key');

$regular = wc_create_order();
$regular_proof = ['orderId' => $regular->get_id(), 'accessToken' => C767_Stripe_Checkout::ensure_order_access_token($regular)];
$check($request('/hosted/status', $regular_proof)->get_status() === 403,
    'A native non-hosted order cannot use the hosted Shop status route');

parse_str((string) wp_parse_url($regular->get_cancel_order_url_raw(), PHP_URL_QUERY), $native_cancel);
$check(($native_cancel['redirect'] ?? '') === '',
    'The native cancellation destination remains in place for other Woo orders');

foreach ([$order->get_cancel_order_url_raw(), wp_specialchars_decode($order->get_cancel_order_url(), ENT_QUOTES)] as $cancel) {
    parse_str((string) wp_parse_url($cancel, PHP_URL_QUERY), $query);
    $check($query['redirect'] === c767_frontend_url('/checkout') && $query['order'] === $order_key
        && wp_verify_nonce($query['_wpnonce'], 'woocommerce-cancel_order')
        && strpos($cancel, $proof['accessToken']) === false,
        'Native cancellation keeps the Woo order key and nonce and returns to the app without its capability in the URL');
}

$gateway_return = home_url('/gateway-return');
parse_str((string) wp_parse_url($order->get_cancel_order_url_raw($gateway_return), PHP_URL_QUERY), $explicit_cancel);
$check($explicit_cancel['redirect'] === $gateway_return, 'A gateway-supplied cancellation destination is preserved');

$link = static function ($hook, $arg, $key) {
    $previous = $_GET;
    $_GET['key'] = $key;
    ob_start();
    try {
        do_action($hook, $arg);
        return ob_get_contents();
    } finally {
        ob_end_clean();
        $_GET = $previous;
    }
};

$return_path = '#hosted-order=' . $order->get_id() . '&token=' . $proof['accessToken'];
$check(strpos($link('before_woocommerce_pay_form', $order, 'invalid'), $proof['accessToken']) === false
    && strpos($link('woocommerce_thankyou', $order->get_id(), ''), $proof['accessToken']) === false,
    'Missing or mismatched Woo receipt keys cannot disclose the app capability');
$pay_form = wp_specialchars_decode($link('before_woocommerce_pay_form', $order, $order_key), ENT_QUOTES);
$check(strpos($pay_form, $return_path) !== false && strpos($pay_form, 'Cancel unpaid order and return') !== false,
    'The keyed guest order-pay page provides both a return link and Woo native cancellation');

$order->update_status('on-hold');
$pending = $request('/hosted/status', $proof);
$check($pending->get_data() === ['orderId' => $order->get_id(), 'status' => 'pending'],
    'An order awaiting settlement remains pending and is not offered for another payment');

$order->update_status('pending');
WC()->initialize_session();
parse_str((string) wp_parse_url($order->get_cancel_order_url_raw(), PHP_URL_QUERY), $native_cancellation);
$original_query = $_GET;
$_GET = $native_cancellation;
$capture_redirect = static function ($location) {
    throw new DomainException($location);
};
add_filter('wp_redirect', $capture_redirect);
$cancel_location = '';
try {
    WC_Form_Handler::cancel_order();
} catch (DomainException $redirect) {
    $cancel_location = $redirect->getMessage();
} finally {
    remove_filter('wp_redirect', $capture_redirect);
    $_GET = $original_query;
}
$check($cancel_location === c767_frontend_url('/checkout'),
    'WooCommerce processes the native cancellation and safely redirects to the separate frontend host');
$check($request('/hosted/status', $proof)->get_data() === ['orderId' => $order->get_id(), 'status' => 'closed'],
    'Cancellation is terminal and the status check returns no payable URL');

$buyer_id = wp_insert_user([
    'user_login' => 'hosted-shop-fixture-buyer',
    'user_email' => 'hosted-shop-fixture-buyer@example.test',
    'user_pass' => wp_generate_password(20),
    'role' => 'customer',
]);
$check(is_int($buyer_id) && $buyer_id > 0, 'An account is available for the hosted Shop fixture');
$second = $request('', $cart, C767_JWT::issue(['user_id' => $buyer_id]))->get_data();
$paid_proof = ['orderId' => $second['orderId'], 'accessToken' => $second['accessToken']];
$paid_order = wc_get_order($paid_proof['orderId']);
$check($paid_order->get_customer_id() === 0, 'A signed-in Shop checkout remains payable on WooCommerce as a guest');
$stock_before = (int) wc_get_product($product->get_id())->get_stock_quantity();
$paid_order->payment_complete('local-hosted-payment-fixture');
$paid = ['orderId' => $paid_order->get_id(), 'status' => 'paid'];
$check($request('/hosted/status', $paid_proof)->get_data() === $paid
    && $request('/hosted/status', $paid_proof)->get_data() === $paid
    && (int) wc_get_product($product->get_id())->get_stock_quantity() === $stock_before - 1,
    'WooCommerce payment produces a stable paid result without a duplicate stock adjustment');
$check((int) wc_get_order($paid_order->get_id())->get_customer_id() === $buyer_id,
    'Payment links the hosted Shop order to its signed-in buyer');

add_filter('woocommerce_is_order_received_page', '__return_true');
set_query_var('order-received', $paid_order->get_id());
$check(strpos($link('wp_footer', null, $paid_order->get_order_key()), $paid_proof['accessToken']) !== false,
    'A keyed receipt still offers the return link when WooCommerce does not run the thank-you hook');
$check(strpos($link('woocommerce_thankyou', $paid_order->get_id(), $paid_order->get_order_key()), $paid_proof['accessToken']) === false,
    'The native receipt prints the return link only once');
