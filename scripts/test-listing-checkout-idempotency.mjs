// Run with C767_PLAYGROUND_DIR as documented for scripts/test-draft-sync.mjs.
// Real isolated WP database + lease, fake auth identity and payment transport.
// All HTTP requests are intercepted in memory. No live credentials or payments.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const lab = resolve(process.env.C767_PLAYGROUND_DIR || join(repo, '../wordpress-recovery-lab'));
const moduleUrl = (name) => pathToFileURL(join(lab, 'node_modules', name, 'index.js')).href;
const { loadNodeRuntime } = await import(moduleUrl('@php-wasm/node'));
const { bootWordPressAndRequestHandler } = await import(moduleUrl('@wp-playground/wordpress'));
const zip = async (path) => new File([await readFile(join(lab, path))], path.split('/').at(-1));
const server = await bootWordPressAndRequestHandler({
  createPhpRuntime: () => loadNodeRuntime('8.3', { emscriptenOptions: { processId: 1 } }),
  maxPhpInstances: 1,
  phpVersion: '8.3',
  siteUrl: 'http://draft-checkout.test',
  wordPressZip: await zip('wordpress.zip'),
  sqliteIntegrationPluginZip: await zip('node_modules/@wp-playground/cli/sqlite-database-integration.zip'),
  wordpressInstallMode: 'download-and-install',
  constants: { DISABLE_WP_CRON: true, WP_HTTP_BLOCK_EXTERNAL: true, WP_ENVIRONMENT_TYPE: 'local' },
});
const php = await server.getPrimaryPhp();
for (const name of [
  'class-rest-listings', 'trait-listing-draft-routes', 'class-draft-sync', 'class-listing-draft-media', 'class-classified-terms',
  'class-stripe-listing-checkout', 'class-stripe-checkout', 'class-paypal-checkout',
]) {
  php.writeFile('/tmp/' + name + '.php', await readFile(join(repo, 'connect767-cms/includes', name + '.php')));
}
const response = await php.run({ code: `<?php
require_once '/wordpress/wp-load.php';
require_once '/tmp/class-rest-listings.php';
require_once '/tmp/class-stripe-listing-checkout.php';
require_once '/tmp/class-stripe-checkout.php';
require_once '/tmp/class-paypal-checkout.php';
class C767_REST_Auth {
    public static function user_from_request($request) { return (object) ['ID' => 1]; }
}
add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
register_post_type('listing', ['public' => true]);
update_option('c767_stripe_secret_key', 'fixture-only');
update_option('c767_paypal_client_id', 'fixture-only');
update_option('c767_paypal_secret', 'fixture-only');

function expect_case($ok, $label) {
    if (!$ok) throw new Exception($label);
    echo "PASS " . $label . PHP_EOL;
}
function ok_response($data) {
    return ['response' => ['code' => 200], 'body' => wp_json_encode($data), 'headers' => []];
}
function pending_listing() {
    $id = wp_insert_post(['post_type' => 'listing', 'post_title' => 'Fixture', 'post_status' => 'draft', 'post_author' => 1]);
    update_post_meta($id, 'tier', 'Classified');
    update_post_meta($id, 'payment_status', 'unpaid');
    update_post_meta($id, 'email', 'first@example.test');
    update_post_meta($id, '_c767_listing_submission_setup', 'ready');
    $request = new WP_REST_Request('POST');
    $request->set_param('listingId', $id);
    $request->set_param('id', $id);
    return [$id, $request];
}

$attempts = $sessions = $posts = [];
$drop = true;
add_filter('pre_http_request', static function ($pre, $args, $url) use (&$attempts, &$sessions, &$posts, &$drop) {
    $path = parse_url($url, PHP_URL_PATH);
    if ($path === '/v1/oauth2/token') return ok_response(['access_token' => 'stub']);
    if ($path === '/v1/unrelated') return ok_response(['hasKey' => isset($args['headers']['Idempotency-Key'])]);
    if ($args['method'] === 'GET' && isset($sessions[basename($path)])) return ok_response($sessions[basename($path)]);
    if ($args['method'] !== 'POST' || !in_array($path, ['/v1/payment_intents', '/v2/checkout/orders'], true)) {
        throw new Exception('Unexpected external call in offline test');
    }
    $stripe = $path === '/v1/payment_intents';
    $key = $args['headers'][$stripe ? 'Idempotency-Key' : 'PayPal-Request-Id'] ?? '';
    if (!wp_is_uuid($key, 4)) throw new Exception('Missing request identity');
    $posts[] = $key;
    if (isset($attempts[$key]) && $attempts[$key]['body'] !== $args['body']) throw new Exception('Retry body changed');
    if (!isset($attempts[$key])) {
        $id = ($stripe ? 'pi_' : 'order_') . count($attempts);
        $attempts[$key] = ['id' => $id, 'body' => $args['body']];
        $sessions[$id] = $stripe
            ? $args['body'] + ['id' => $id, 'status' => 'requires_payment_method', 'client_secret' => 'fake']
            : ['id' => $id, 'status' => 'CREATED'];
    }
    return $drop ? new WP_Error('simulated_timeout') : ok_response($sessions[$attempts[$key]['id']]);
}, PHP_INT_MIN, 3);

[$listing, $request] = pending_listing();
$meta = '_c767_classified_checkout';
$blocked = C767_REST_Listings::with_listing_plan_lock($listing, static function () use ($request) {
    return C767_Stripe_Listing_Checkout::create_intent($request);
});
expect_case(is_wp_error($blocked) && $blocked->get_error_code() === 'c767_listing_plan_busy' && !$posts
    && !get_post_meta($listing, $meta, true), 'Contending plan action does not issue or replace a request ID');
$deny = static function ($old, $post_id, $key) use ($meta) { return $key === $meta ? false : $old; };
add_filter('add_post_metadata', $deny, 10, 3);
$denied = C767_Stripe_Listing_Checkout::create_intent($request);
remove_filter('add_post_metadata', $deny);
expect_case(is_wp_error($denied) && $denied->get_error_code() === 'c767_listing_payment_save_failed' && !$posts,
    'Failed attempt persistence prevents provider creation');

$a = C767_Stripe_Listing_Checkout::create_intent($request);
$b = C767_Stripe_Listing_Checkout::create_paypal_order($request);
expect_case(is_wp_error($a) && is_wp_error($b) && count($attempts) === 2 && $posts[0] !== $posts[1],
    'Lost responses persist independent provider request IDs');
delete_option('c767_stripe_secret_key');
$missing = C767_Stripe_Listing_Checkout::create_intent($request);
expect_case(is_wp_error($missing) && get_post_meta($listing, $meta, true)['stripe']['key'] === $posts[0],
    'Configuration outage during retry preserves the unknown first outcome');
update_option('c767_stripe_secret_key', 'fixture-only');
update_post_meta($listing, 'email', 'second@example.test');
$drop = false;
$a = C767_Stripe_Listing_Checkout::create_intent($request);
$b = C767_Stripe_Listing_Checkout::create_paypal_order($request);
expect_case(!is_wp_error($a) && !is_wp_error($b) && count($attempts) === 2 && $posts[0] === $posts[2] && $posts[1] === $posts[3]
    && !get_post_meta($listing, $meta, true), 'Both retries use original request ID and identical parameters, then clear pending state');
$a = C767_Stripe_Listing_Checkout::create_intent($request);
$b = C767_Stripe_Listing_Checkout::create_paypal_order($request);
expect_case(!is_wp_error($a) && !is_wp_error($b) && count($posts) === 4, 'Known sessions are resumed without new creation');
$sessions['pi_0']['status'] = 'canceled';
$sessions['order_1']['status'] = 'VOIDED';
$a = C767_Stripe_Listing_Checkout::create_intent($request);
$b = C767_Stripe_Listing_Checkout::create_paypal_order($request);
expect_case(!is_wp_error($a) && !is_wp_error($b) && count($attempts) === 4, 'Canceled and voided sessions permit fresh checkout');

[$next, $next_request] = pending_listing();
$denyLink = static function ($old, $post_id, $key) { return $key === '_c767_stripe_payment_intent' ? false : $old; };
add_filter('update_post_metadata', $denyLink, 10, 3);
$failed = C767_Stripe_Listing_Checkout::create_intent($next_request);
remove_filter('update_post_metadata', $denyLink);
$recovered = C767_Stripe_Listing_Checkout::create_intent($next_request);
expect_case(is_wp_error($failed) && !is_wp_error($recovered) && count($attempts) === 5 && $posts[6] === $posts[7],
    'Provider accepted but local pointer failed, same session recovered');

$drop = true;
C767_Stripe_Listing_Checkout::create_paypal_order($next_request);
$pending = get_post_meta($next, $meta, true);
$pending['paypal']['started'] -= DAY_IN_SECONDS;
update_post_meta($next, $meta, $pending);
$expired = C767_Stripe_Listing_Checkout::create_paypal_order($next_request);
expect_case(is_wp_error($expired) && $expired->get_error_code() === 'c767_listing_checkout_unresolved' && count($posts) === 9,
    'Expired ambiguous checkout requires reconciliation instead of another provider write');
[$unfinished, $unfinished_request] = pending_listing();
update_post_meta($unfinished, '_c767_listing_submission_setup', 'awaiting_listing_details');
$denied = C767_Stripe_Listing_Checkout::create_intent($unfinished_request);
expect_case(is_wp_error($denied) && $denied->get_error_code() === 'c767_listing_setup_incomplete'
    && !get_post_meta($unfinished, $meta, true) && count($posts) === 9, 'Draft stage cannot start payment');
expect_case(!C767_Stripe_Checkout::stripe_request('/unrelated')['hasKey'], 'Unrelated Stripe callers receive no new headers');
` });
console.log(response.text);
assert.equal(response.exitCode, 0, response.errors);
assert.equal(response.text.match(/^PASS /gm)?.length, 11);
process.exit(0);
