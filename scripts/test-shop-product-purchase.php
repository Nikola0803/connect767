<?php
/** Run in a disposable WordPress/WooCommerce fixture with Connect767 CMS active. */

if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !class_exists('C767_WooCommerce')) {
    throw new RuntimeException('This test requires a disposable local WordPress/WooCommerce installation.');
}

add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
add_filter('pre_http_request', static function () {
    return new WP_Error('fixture_offline', 'Shop fixture cannot make HTTP requests.');
}, PHP_INT_MIN);

$check = static function ($condition, $label) {
    if (!$condition) {
        throw new RuntimeException($label);
    }
    echo 'PASS ' . $label . PHP_EOL;
};
$expect_error = static function ($result, $code) use ($check) {
    $check(is_wp_error($result) && $result->get_error_code() === $code, 'Checkout rejected ' . $code);
};
$checkout = static function (array $items, $customer = 0, array $context = []) {
    return C767_WooCommerce::build_pending_order(
        $items,
        'shop-fixture@example.test',
        ['firstName' => 'Shop', 'lastName' => 'Fixture', 'country' => 'DM'],
        false,
        $context,
        $customer
    );
};
$variable = static function ($slug) {
    $attribute = new WC_Product_Attribute();
    $attribute->set_name('Color');
    $attribute->set_options(['Navy Blue', 'Black']);
    $attribute->set_variation(true);
    $product = new WC_Product_Variable();
    $product->set_name($slug);
    $product->set_slug($slug);
    $product->set_status('publish');
    $product->set_attributes([$attribute]);
    $product->set_manage_stock(true);
    $product->set_stock_quantity(5);
    $product->set_stock_status('instock');
    $product->save();
    return $product;
};
$variation = static function ($parent, $color, $stock_status = 'instock', $backorder = false) {
    $variation = new WC_Product_Variation();
    $variation->set_parent_id($parent->get_id());
    $variation->set_status('publish');
    $variation->set_attributes(['color' => $color]);
    $variation->set_virtual(true);
    $variation->set_regular_price('28');
    $variation->set_price('28');
    if ($backorder) {
        $variation->set_manage_stock(true);
        $variation->set_stock_quantity(0);
        $variation->set_backorders('yes');
    }
    $variation->set_stock_status($stock_status);
    $variation->save();
    return $variation;
};

$shirt = $variable('shop-fixture-shirt');
$navy = $variation($shirt, 'Navy Blue');
$black = $variation($shirt, 'Black', 'outofstock');
$other_shirt = $variable('shop-fixture-other-shirt');
$other_navy = $variation($other_shirt, 'Navy Blue', 'onbackorder', true);

$line = ['slug' => $shirt->get_slug(), 'qty' => 1];
$expect_error($checkout([$line]), 'c767_invalid_variation');
$expect_error($checkout([$line + ['variationId' => $other_navy->get_id()]]), 'c767_invalid_variation');
$expect_error($checkout([$line + ['variationId' => $black->get_id()]]), 'c767_out_of_stock');
$expect_error($checkout([array_replace($line, ['qty' => -1])]), 'c767_invalid_cart_item');
$stock_line = array_replace($line, ['variationId' => $navy->get_id(), 'qty' => 3]);
$expect_error($checkout([$stock_line, $stock_line]), 'c767_insufficient_stock');

$guest_order = $checkout([$line + ['variationId' => $navy->get_id(), 'price' => 1]]);
$check($guest_order instanceof WC_Order && $guest_order->get_customer_id() === 0
    && (float) $guest_order->get_subtotal() === 28.0,
    'Selected variation checks out as a guest at the catalog price');
$backorder = $checkout([['slug' => $other_shirt->get_slug(), 'variationId' => $other_navy->get_id(), 'qty' => 1]]);
$check($backorder instanceof WC_Order, 'The existing backorder rule still permits a zero-stock variation');

$basketball = new WC_Product_Simple();
$basketball->set_name('Shop fixture basketball kit');
$basketball->set_slug('shop-fixture-basketball');
$basketball->set_status('publish');
$basketball->set_virtual(true);
$basketball->set_price('25');
$basketball->set_regular_price('25');
$basketball->save();
update_post_meta($basketball->get_id(), C767_WooCommerce::READY_MADE_META, 'yes');
update_post_meta($basketball->get_id(), C767_WooCommerce::UNIFORM_CATEGORY_META, 'basketball');
$kit = ['slug' => $basketball->get_slug(), 'qty' => 9];
$context = [
    'readyMadeRoster' => [['name' => 'Synthetic team', 'shirtSize' => 'M', 'bottomSize' => 'M', 'quantity' => 10]],
    'readyMadeExtras' => ['fitType' => 'Men'],
];
$expect_error($checkout([$kit], 1, $context), 'c767_ready_made_minimum');
foreach ([['quantity' => 10.9], ['quantity' => '10.0'], ['shirtSize' => 'UNKNOWN'], ['bottomSize' => '']] as $invalid) {
    $bad = $context;
    $bad['readyMadeRoster'][0] = $invalid + $bad['readyMadeRoster'][0];
    $expect_error($checkout([array_replace($kit, ['qty' => 10])], 1, $bad), 'c767_ready_made_roster_invalid');
}
$uniform_order = $checkout([array_replace($kit, ['qty' => 10, 'price' => 1])], 1, $context);
$check($uniform_order instanceof WC_Order && (float) $uniform_order->get_subtotal() === 250.0,
    'Ten verified basketball kit units use server-calculated $250 merchandise subtotal');
