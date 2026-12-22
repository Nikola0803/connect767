<?php
/** Run only in a disposable WordPress installation with the CMS active. */
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL) {
    throw new RuntimeException('Use a disposable offline local WordPress installation.');
}

add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
wp_set_current_user(0);
$type = C767_Post_Types::PRODUCT_REVIEW;
$check = static function ($ok, $label) {
    if (!$ok) {
        throw new RuntimeException($label);
    }
    echo "PASS $label\n";
};
$check(post_type_exists($type) && strlen($type) <= 20, 'Review type is registered');
$product = wp_insert_post(['post_type' => 'vendor_product', 'post_title' => 'Review test', 'post_status' => 'publish']);
$make_order = static function () use ($product) {
    return wp_insert_post([
        'post_type' => 'vendor_order', 'post_title' => 'Fixture', 'post_status' => 'publish',
        'meta_input' => ['buyer_name' => 'Buyer', 'buyer_email' => 'buyer@example.test', 'product_id' => $product, 'status' => 'paid'],
    ]);
};
$call = static function ($params = null) use ($product) {
    $request = new WP_REST_Request($params ? 'POST' : 'GET', '/connect767/v1/vendor-products/' . $product . '/reviews');
    if ($params) {
        $request->set_body_params($params);
    }
    return rest_do_request($request);
};
$order = $make_order();
$form = ['orderId' => $order, 'email' => 'buyer@example.test', 'rating' => 5, 'text' => 'Great fit'];
$check($call(['email' => 'other@example.test'] + $form)->get_status() === 403, 'Wrong buyer rejected');
update_post_meta($order, 'status', 'pending');
$check($call($form)->get_status() === 403, 'Unpaid purchase rejected');
update_post_meta($order, 'status', 'paid');
$check($call(['rating' => 0] + $form)->get_status() === 400, 'Invalid rating rejected');
$result = $call($form);
$id = $result->get_data()['id'] ?? 0;
$check($result->get_status() === 200 && $id && get_post_type($id) === $type, 'Verified review persisted');
$check($call($form)->get_status() === 409, 'Duplicate denied');
$rows = $call()->get_data();
$check(count($rows) === 1 && $rows[0]['rating'] === 5 && $rows[0]['verified'] && !isset($rows[0]['email']), 'Public review visible without email');
$totals = static function ($count, $mean) use ($product) {
    return (int) get_post_meta($product, 'review_count', true) === $count && (float) get_post_meta($product, 'review_average', true) === (float) $mean;
};
$check($totals(1, 5), 'Initial aggregate');
wp_update_post(['ID' => $id, 'post_status' => 'draft']);
$check($totals(0, 0) && !$call()->get_data() && $call($form)->get_status() === 409, 'Unpublishing hides rating and prevents duplicate');
wp_publish_post($id);
$check($totals(1, 5), 'Republish restores rating');
$legacy = wp_insert_post([
    'post_type' => 'vendor_product_revie', 'post_status' => 'publish', 'post_title' => 'Truncated review type',
    'meta_input' => ['order_id' => $make_order(), 'product_id' => $product, 'rating' => 3, 'buyer_name' => 'Other buyer'],
]);
delete_option('c767_product_review_migrated');
C767_Rest_Vendor_Products::migrate_reviews();
C767_Rest_Vendor_Products::migrate_reviews();
$check(get_post_type($legacy) === $type && $totals(2, 4) && count($call()->get_data()) === 2, 'Legacy ID preserved and ratings reconciled once');
wp_delete_post($legacy, true);
$check($totals(1, 5), 'Deleting a review updates the aggregate');
