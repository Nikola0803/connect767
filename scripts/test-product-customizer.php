<?php
/** wp eval-file scripts/test-product-customizer.php in disposable WordPress. */
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local'
    || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL
    || !class_exists('C767_REST_Product_Quotes')) {
    throw new RuntimeException('Use a disposable, offline local WordPress site with Connect767 CMS active.');
}

$emails = [];
add_filter('pre_wp_mail', static function ($value, $args) use (&$emails) {
    $emails[] = $args['message'];
    return true;
}, PHP_INT_MAX, 2);
$check = static function ($ok, $message) {
    if (!$ok) throw new RuntimeException($message);
    echo 'PASS ' . $message . PHP_EOL;
};
$preview = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZQAAAAASUVORK5CYII=';
$params = [
    'productType' => 'T-Shirt',
    'email' => 'fixture@example.test',
    'quantity' => 12,
    'layers' => [['type' => 'text', 'text' => 'TEAM "767"', 'view' => 'front']],
    'previewImage' => $preview,
];
$submit = static function ($overrides) use ($params) {
    wp_set_current_user(0);
    $request = new WP_REST_Request('POST', '/connect767/v1/product-quotes');
    $request->set_body_params($overrides + $params);
    return rest_do_request($request);
};
$admin = get_users(['role' => 'administrator', 'number' => 1])[0];
foreach (C767_REST_Product_Quotes::SLEEVE_LABELS as $style => $label) {
    $result = $submit(['sleeveStyle' => $style]);
    $check($result->get_status() === 200, 'Customer can submit ' . $style);
    $post = get_post($result->get_data()['id']);
    $record = json_decode(get_post_meta($post->ID, 'quote_payload', true), true);
    $check($post->post_status === 'private' && $record['layers'] === $params['layers']
        && $record['sleeveStyle'] === $style, 'Private record preserves sleeve and escaped layer text');
    ob_start();
    C767_REST_Product_Quotes::render_proof($post);
    $check(ob_get_clean() === '', 'Guest cannot read the admin view');
    wp_set_current_user($admin->ID);
    ob_start();
    C767_REST_Product_Quotes::render_proof($post);
    $html = ob_get_clean();
    $check(str_contains($html, $label) && str_contains($html, $preview), 'Admin sees the submitted proof with sleeve');
    $check(str_contains(end($emails), $label), 'Captured notification includes the sleeve');
}
$check($submit(['sleeveStyle' => 'unsupported'])->get_status() === 400, 'Unknown sleeve is rejected');
$check($submit(['sleeveStyle' => 'long', 'previewImage' => ''])->get_status() === 400, 'Missing proof is rejected');
$check(count($emails) === 3, 'Only accepted orders generated notifications');
