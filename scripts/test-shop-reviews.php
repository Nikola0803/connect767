<?php
/** Exercise WooCommerce reviews in a disposable offline WordPress install only. */
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !defined('WP_HTTP_BLOCK_EXTERNAL')
    || !WP_HTTP_BLOCK_EXTERNAL || !class_exists('WooCommerce')) {
    throw new RuntimeException('Use disposable, offline WordPress with WooCommerce.');
}
add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
add_filter('pre_http_request', static function () {
    return new WP_Error('fixture_offline', 'Offline Shop review test');
}, PHP_INT_MIN);
wp_set_current_user(0);
update_option('woocommerce_enable_reviews', 'yes');
update_option('woocommerce_enable_review_rating', 'yes');
update_option('comment_registration', '0');
$_SERVER['REMOTE_ADDR'] = '192.0.2.11';

$check = static function ($ok, $label) {
    if (!$ok) {
        throw new RuntimeException($label);
    }
    echo 'PASS ' . $label . PHP_EOL;
};
$request = static function ($path, $data = [], $method = 'GET', $account = null) {
    $req = new WP_REST_Request($method, '/connect767/v1/shop/products' . $path);
    if ($method === 'GET') {
        $req->set_query_params($data);
    } else {
        $req->set_header('Content-Type', 'application/json');
        $req->set_body(wp_json_encode($data));
    }
    if ($account) {
        $req->set_header('Authorization', 'Bearer ' . C767_JWT::issue(['user_id' => (int) $account]));
    }
    return rest_do_request($req);
};
$shirt = new WC_Product_Variable();
$shirt->set_name('Review shirt');
$shirt->set_slug('review-shirt');
$shirt->set_status('publish');
$shirt->set_reviews_allowed(true);
$id = $shirt->save();
$variant = new WC_Product_Variation();
$variant->set_parent_id($id);
$variant->set_status('publish');
$variant->set_regular_price('20');
$variant->set_virtual(true);
$variant->set_manage_stock(true);
$variant->set_stock_quantity(5);
$variant->save();
$other = new WC_Product_Simple();
$other->set_name('Different product');
$other->set_status('publish');
$other->set_reviews_allowed(true);
$other_id = $other->save();
$path = '/' . $id . '/reviews';
$read = static function ($page = 1) use ($request, $path) {
    return $request($path, ['page' => $page])->get_data();
};
$detail = static function () use ($request, $shirt) {
    return $request('', ['slug' => $shirt->get_slug()])->get_data()[0];
};

$buyer = 'buyer@example.test';
$order = wc_create_order();
$order->set_billing_email($buyer);
$order->add_product($variant, 1);
$order->calculate_totals();
$order->save();
$form = ['orderId' => $order->get_id(), 'email' => $buyer, 'rating' => 4, 'author' => "O'Neill", 'text' => 'Great fit!'];
$submitReview = static function ($changes = [], $account = null) use ($request, $form, $path) {
    return $request($path, $changes + $form, 'POST', $account);
};
$check($read()['reviewsOpen'] && $detail()['review_data']['ratingCount'] === 0, 'No rating invented for an empty Shop product');
$check($submitReview()->get_status() === 403, 'Unpaid order rejected');
$order->update_status('processing');
$commerce_state = static function () use ($order, $variant) {
    $saved = wc_get_order($order->get_id());
    return [
        $saved->get_status(), $saved->get_total(), $saved->get_transaction_id(),
        wc_get_product($variant->get_id())->get_stock_quantity(),
        did_action('woocommerce_payment_complete'), did_action('woocommerce_order_status_changed'),
    ];
};
$paid_state = $commerce_state();
$check($submitReview(['email' => 'wrong@example.test'])->get_status() === 403, 'Wrong buyer rejected');
$check($request('/' . $other_id . '/reviews', $form, 'POST')->get_status() === 403, 'Unpurchased product rejected');
$check($submitReview(['rating' => 3.5])->get_status() === 400 && $submitReview(['rating' => 0])->get_status() === 400, 'Only one to five whole stars allowed');
$check($submitReview(['author' => $buyer])->get_status() === 400 && $submitReview(['text' => 'mail ' . $buyer])->get_status() === 400, 'Reject email in public fields');
$check($submitReview(['text' => str_repeat('a', 1001)])->get_status() === 400, 'Long review rejected');

$_SERVER['REMOTE_ADDR'] = '192.0.2.12';
$created = $submitReview(['email' => strtoupper($buyer), 'comment_approved' => 1, 'verified' => false]);
$check($created->get_status() === 201 && $created->get_data() === ['status' => 'pending'], 'Guest review of paid variation awaits moderation');
$check($commerce_state() === $paid_state, 'Submitting a review preserves order, payment and stock');
$comments = get_comments(['post_id' => $id, 'status' => 'hold', 'type' => 'review']);
$check(count($comments) === 1 && !$read()['reviews'] && !$detail()['review_data']['ratingCount'], 'Native Woo review pending and absent from product and rating');
$cid = $comments[0]->comment_ID;
$check($submitReview()->get_status() === 409, 'Duplicate pending review blocked');
wp_set_comment_status($cid, 'approve');
$public = $read();
$row = $public['reviews'][0];
$check($public['averageRating'] == 4 && $public['ratingCount'] === 1 && $row['author'] === "O'Neill" && $row['text'] === 'Great fit!' && $row['verified'], 'Approved review, rating and verified badge visible');
$check(array_keys($row) === ['id','author','rating','text','date','verified'] && strpos(wp_json_encode($public), $buyer) === false && substr($row['date'], -1) === 'Z', 'Public data restricted to safe fields and UTC date');
$check($submitReview()->get_status() === 409 && $detail()['review_data'] === $public, 'Duplicate approved review blocked and slug response refreshed');
$catalog = $request('', ['view' => 'catalog'])->get_data();
$export = $request('', ['include_reviews' => 1])->get_data();
$check(!isset($catalog[0]['review_data']) && array_column($export, 'review_data', 'id')[$id] === $public, 'SEO export matches public reviews without inflating catalog payload');
$check($request($path)->get_headers()['Cache-Control'] === 'no-store'
    && $request('', ['slug' => $shirt->get_slug()])->get_headers()['Cache-Control'] === 'no-store',
    'Review and product detail reads prevent cached moderation results');
wp_update_comment(['comment_ID' => $cid, 'comment_author' => 'Revised name', 'comment_content' => 'Revised fit']);
$edited = $read();
$check($edited['reviews'][0]['author'] === 'Revised name' && $edited['reviews'][0]['text'] === 'Revised fit'
    && $edited['averageRating'] == 4 && $detail()['review_data'] === $edited,
    'Author and text edits refresh both views even when the rating is unchanged');
foreach (['spam', 'trash'] as $action) {
    $remove = 'wp_' . $action . '_comment';
    $restore = 'wp_un' . $action . '_comment';
    $check($remove($cid) && !$read()['reviews'] && $detail()['review_data']['ratingCount'] === 0,
        "Moving the only review to $action clears both views");
    $check($restore($cid) && $read() === $edited && $detail()['review_data'] === $edited,
        "Restoring from $action returns the edited review once");
}
wp_set_comment_status($cid, 'hold');
$check($read()['total'] === 0 && $detail()['review_data']['averageRating'] == 0, 'Removing approval clears both public views');
wp_set_comment_status($cid, 'approve');
update_comment_meta($cid, 'rating', 5);
$check($detail()['review_data']['averageRating'] == 5, 'Edited rating reflected immediately');

$native = static function ($rating, $parent = 0, $status = 1) use ($id, $buyer) {
    return wp_insert_comment([
        'comment_post_ID' => $id, 'comment_type' => 'review', 'comment_parent' => $parent,
        'comment_author' => $buyer, 'comment_content' => 'Native review', 'comment_approved' => $status,
        'comment_meta' => ['rating' => $rating],
    ]);
};
$reply = $native(1, $cid);
$native(19);
$native(1, 0, 'spam');
for ($i = 0; $i < 5; $i++) {
    $latest = $native(2);
}
$first = $read();
$second = $read(2);
$check($first['ratingCount'] === 6 && $first['averageRating'] == 2.5 && $first['totalPages'] === 2
    && count($first['reviews']) === 5 && count($second['reviews']) === 1 && $second['reviews'][0]['id'] == $cid,
    'Newest-first pages and average exclude replies, invalid ratings and spam');
$check($first['reviews'][0]['id'] == $latest && $first['reviews'][0]['author'] === '' && !$first['reviews'][0]['verified'], 'Never expose native email as author or invent a verified badge');
wp_set_comment_status($latest, 'hold');
$shifted = $read();
$check($shifted['ratingCount'] === 5 && $shifted['reviews'][4]['id'] == $cid && !$read(2)['reviews']
    && $detail()['review_data'] === $shifted, 'Withdrawing a first-page review brings the next eligible review forward');
wp_set_comment_status($latest, 'approve');
// Remove the synthetic rated reply first, as WordPress reparents replies on permanent deletion.
wp_delete_comment($reply, true);
wp_delete_comment($cid, true);
$check($read()['averageRating'] == 2 && !$read(2)['reviews'], 'Deleting a review updates counts and pagination');
$check($request($path, ['page' => 0])->get_status() === 400, 'Invalid page rejected');

update_option('woocommerce_enable_review_rating', 'no');
$check(!$read()['reviewsOpen'] && !$read()['reviews'] && $submitReview()->get_status() === 403, 'Disabled Woo ratings suppress scores and submissions');
update_option('woocommerce_enable_review_rating', 'yes');
wp_update_post(['ID' => $id, 'comment_status' => 'closed']);
$closed = $read();
$check(!$closed['reviewsOpen'] && $closed['ratingCount'] === 5 && $submitReview()->get_status() === 403,
    'Closing submissions preserves existing ratings');
foreach ($closed['reviews'] as $review) {
    wp_delete_comment($review['id'], true);
}
$empty = $read();
$check(!$empty['reviews'] && $empty['ratingCount'] === 0 && $empty['averageRating'] == 0
    && $detail()['review_data'] === $empty, 'Deleting the final rating removes all public score and review data');
$check($commerce_state() === $paid_state, 'Moderation preserves order, payment and stock');
wp_update_post(['ID' => $id, 'comment_status' => 'open']);
update_option('comment_registration', '1');
$check($read()['loginRequired'] && $submitReview()->get_status() === 401, 'Login-only setting applies to guest reviews');
$owner = wp_create_user('review-owner', wp_generate_password(), $buyer);
$wrong = wp_create_user('other-owner', wp_generate_password(), 'other@example.test');
$check($submitReview([], $wrong)->get_status() === 403 && $submitReview([], $owner)->get_status() === 201, 'Signed-in customer must match checkout');
$order->set_customer_id($wrong);
$order->save();
$check($submitReview([], $owner)->get_status() === 403, 'Billing email alone cannot override a different signed-in order owner');
update_option('comment_registration', '0');
$order->update_status('refunded');
$check($submitReview()->get_status() === 403, 'Refunded order rejected');
$_SERVER['REMOTE_ADDR'] = '192.0.2.13';
for ($i = 0; $i < 10; $i++) {
    $submitReview();
}
$check($submitReview()->get_status() === 429, 'Repeated submissions are rate limited');
wp_update_post(['ID' => $id, 'post_status' => 'draft']);
$check($request($path)->get_status() === 404 && $submitReview()->get_status() === 404, 'Unpublished product reviews are unavailable');
$check($request('/0/reviews')->get_status() === 404, 'Invalid product never falls back to a global WordPress post');
