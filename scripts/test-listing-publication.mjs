// Run with C767_PLAYGROUND_DIR as documented for scripts/test-draft-sync.mjs.
// Real isolated WP database and WP-Cron. No timers or live payment transport.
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
  siteUrl: 'http://listing-publication.test',
  wordPressZip: await zip('wordpress.zip'),
  sqliteIntegrationPluginZip: await zip('node_modules/@wp-playground/cli/sqlite-database-integration.zip'),
  wordpressInstallMode: 'download-and-install',
  constants: { DISABLE_WP_CRON: true, WP_HTTP_BLOCK_EXTERNAL: true, WP_ENVIRONMENT_TYPE: 'local' },
});
const php = await server.getPrimaryPhp();
for (const name of [
  'class-rest-listings', 'trait-listing-draft-routes', 'class-draft-sync', 'class-listing-draft-media', 'class-classified-terms',
  'class-stripe-listing-checkout', 'class-stripe-checkout', 'class-paypal-checkout', 'class-notifications', 'trait-listing-mail',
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

C767_REST_Listings::init();
const SETUP = '_c767_listing_submission_setup';
const RETRY = 'c767_retry_listing_publication';
function expect_case($ok, $label) {
    if (!$ok) throw new Exception($label);
    echo "PASS " . $label . PHP_EOL;
}
function fixture($tier = 'Free') {
    $id = wp_insert_post(['post_type' => 'listing', 'post_title' => 'Publication fixture',
        'post_status' => 'draft', 'post_author' => 1], true);
    update_post_meta($id, 'tier', $tier);
    update_post_meta($id, SETUP, 'ready');
    return $id;
}
function retries($id) {
    $events = [];
    foreach (_get_cron_array() as $when => $hooks) {
        foreach ($hooks[RETRY] ?? [] as $event) {
            if ($event['args'][0] === $id) $events[] = [$when, $event['args']];
        }
    }
    return $events;
}
function run_retry($id) {
    $events = retries($id);
    if (count($events) !== 1) throw new Exception("Expected one scheduled retry for listing " . $id);
    [$when, $args] = $events[0];
    wp_unschedule_event($when, RETRY, $args);
    do_action_ref_array(RETRY, $args);
    return $args;
}

$attempts = $failures = $submitted = $published = [];
add_filter('wp_insert_post_empty_content', static function ($empty, $post) use (&$attempts, &$failures) {
    if ($post['post_type'] === 'listing' && $post['post_status'] === 'publish') {
        $id = $post['ID'];
        $attempts[$id] = ($attempts[$id] ?? 0) + 1;
        if (!empty($failures[$id])) {
            --$failures[$id];
            return true; // Force a real wp_update_post() error before the database write.
        }
    }
    return $empty;
}, 10, 2);
add_action('c767_listing_submitted', static function ($id, $author, $tier) use (&$submitted) {
    $submitted[$id][] = [$author, $tier];
}, 10, 3);
add_action('transition_post_status', static function ($to, $from, $post) use (&$published) {
    if ($post->post_type === 'listing' && $to === 'publish' && $from !== $to) {
        $published[$post->ID] = ($published[$post->ID] ?? 0) + 1;
    }
}, 10, 3);

$id = fixture();
add_option('c767_listing_publication_' . $id, '1', '', false);
expect_case(C767_REST_Listings::publish_completed_submission($id) === 'publish'
    && !retries($id) && $submitted[$id] === [[1,'Free']], 'Free publishes immediately despite an abandoned legacy lock');
C767_REST_Listings::publish_completed_submission($id);
expect_case($attempts[$id] === 1 && $published[$id] === 1, 'Completion replay is a no-op');

$id = fixture();
update_post_meta($id, SETUP, 'awaiting_booking_settings');
C767_REST_Listings::publish_completed_submission($id);
expect_case(empty($attempts[$id]) && !retries($id), 'Setup must be complete');

$id = fixture();
$failures[$id] = 1;
C767_REST_Listings::publish_completed_submission($id);
C767_REST_Listings::publish_completed_submission($id);
expect_case(C767_REST_Listings::publication_pending($id) && $attempts[$id] === 1
    && get_post_meta($id, SETUP, true) === 'ready' && empty($submitted[$id]), 'Failed write stays private and queues only one retry');
$mine = C767_REST_Listings::mine(new WP_REST_Request('GET'))->get_data();
expect_case(array_column($mine, 'publicationPending', 'id')[$id] === true, 'Dashboard reports a real queued retry');
$args = run_retry($id);
do_action_ref_array(RETRY, $args);
expect_case(get_post_status($id) === 'publish' && $published[$id] === 1 && $submitted[$id] === [[1,'Free']]
    && $attempts[$id] === 2 && !C767_REST_Listings::publication_pending($id), 'Retry publishes and notifies exactly once');

$id = fixture();
$failures[$id] = 9;
C767_REST_Listings::publish_completed_submission($id);
$args = run_retry($id);
do_action_ref_array(RETRY, $args);
expect_case($attempts[$id] === 2 && count(retries($id)) === 1, 'Duplicate cron delivery cannot consume the next attempt');
run_retry($id);
run_retry($id);
expect_case($attempts[$id] === 4 && !retries($id) && get_post_status($id) === 'pending'
    && $submitted[$id] === [[1,'Free']] && get_post_meta($id, SETUP, true) === 'finished', 'Bounded failures fall back to manual review');

$id = fixture();
$failures[$id] = 1;
$disabled = static function ($value, $event) { return $event->hook === RETRY ? false : $value; };
add_filter('pre_schedule_event', $disabled, 10, 2);
C767_REST_Listings::publish_completed_submission($id);
remove_filter('pre_schedule_event', $disabled, 10);
expect_case(get_post_status($id) === 'pending' && !C767_REST_Listings::publication_pending($id), 'Unavailable scheduler falls back to review');

$id = fixture();
$moderate = static function ($data) {
    if ($data['post_type'] === 'listing' && $data['post_status'] === 'publish') $data['post_status'] = 'pending';
    return $data;
};
add_filter('wp_insert_post_data', $moderate);
C767_REST_Listings::publish_completed_submission($id);
remove_filter('wp_insert_post_data', $moderate);
expect_case(get_post_status($id) === 'pending' && !retries($id) && $submitted[$id] === [[1,'Free']], 'Explicit moderation is final');

foreach (['pending', 'private', 'trash', 'edit', 'new_owner', 'upgrade', 'refund'] as $change) {
    $id = fixture('Classified');
    update_post_meta($id, 'payment_status', 'paid');
    $failures[$id] = 1;
    C767_REST_Listings::publish_completed_submission($id);
    if ($change === 'edit') wp_update_post(['ID' => $id, 'post_title' => 'Changed']);
    elseif ($change === 'new_owner') wp_update_post(['ID' => $id, 'post_author' => 2]);
    elseif ($change === 'upgrade') update_post_meta($id, C767_REST_Listings::CLASSIFIED_UPGRADE_META, 'completed');
    elseif ($change === 'refund') update_post_meta($id, 'payment_status', 'refunded');
    else wp_update_post(['ID' => $id, 'post_status' => $change]);
    run_retry($id);
    expect_case($attempts[$id] === 1 && empty($submitted[$id]) && !retries($id)
        && !C767_REST_Listings::publication_pending($id), 'Retry respects ' . $change);
}

$id = fixture();
$failures[$id] = 1;
C767_REST_Listings::publish_completed_submission($id);
C767_REST_Listings::with_listing_plan_lock($id, static function () use ($id) { run_retry($id); });
expect_case(C767_REST_Listings::publication_pending($id) && $attempts[$id] === 1, 'Active plan change defers publication');
run_retry($id);
expect_case(get_post_status($id) === 'publish' && $published[$id] === 1, 'Retry after plan lease release succeeds');

require_once '/tmp/class-notifications.php';
function c767_frontend_url($path) { return 'https://fixture.test' . $path; }
C767_Notifications::init();
update_option('c767_listing_notification_email', 'review@fixture.test');
wp_update_user(['ID' => 1, 'display_name' => 'Fixture Owner']);
$mail = [];
add_filter('pre_wp_mail', static function ($result, $args) use (&$mail) {
    $mail[] = $args;
    return true;
}, 10, 2);
function check_receipt($id, $provider, $transaction) {
    global $mail;
    do_action(C767_Notifications::LISTING_MAIL_HOOK);
    do_action(C767_Notifications::LISTING_MAIL_HOOK);
    $admin = array_values(array_filter($mail, static fn($item) => $item['to'] === 'info@connect767.com'));
    $body = html_entity_decode($admin[0]['message'] ?? '', ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $ledger = get_post_meta($id, '_c767_classified_terms', true);
    $term = $ledger['payments'][$ledger['active']];
    expect_case(count($admin) === 1 && str_contains($admin[0]['subject'], 'Classified payment received')
        && str_contains($body, 'data-c767-email="1"') && str_contains($body, 'Publication fixture') && str_contains($body, 'Fixture Owner')
        && str_contains($body, '$40.00 USD') && str_contains($body, $provider) && str_contains($body, $transaction)
        && str_contains($body, gmdate('M j, Y · H:i', $term['confirmed']) . ' UTC')
        && str_contains($body, gmdate('M j, Y · H:i', $term['expires']) . ' UTC') && str_contains($body, 'Manage listing')
        && str_contains($body, admin_url("post.php?post=$id&action=edit")),
        "$provider sends one complete, branded admin receipt for $transaction after replays");
    $other = array_filter($mail, static fn($item) => $item['to'] !== 'info@connect767.com');
    $owner = get_userdata(1)->user_email;
    expect_case(count(array_filter($other, static fn($item) => $item['to'] === $owner && str_contains($item['subject'], 'Payment received'))) === 1
        && !str_contains(wp_json_encode($other), $transaction), "$transaction stays private and the owner still gets one confirmation");
    $mail = [];
}

$id = fixture('Classified');
update_post_meta($id, 'payment_status', 'unpaid');
update_post_meta($id, '_c767_stripe_payment_intent', 'pi_test');
C767_REST_Listings::publish_completed_submission($id);
expect_case(empty($attempts[$id]) && !retries($id), 'Unpaid Classified stays private');
$requests = 0;
$paypal = null;
$stripe = ['id' => 'pi_test', 'latest_charge' => 'ch_test', 'metadata' => ['listing_id' => $id, 'purpose' => 'classified_listing']];
add_filter('pre_http_request', static function ($pre, $args, $url) use (&$stripe, &$requests, &$paypal) {
    $path = parse_url($url, PHP_URL_PATH);
    if ($args['method'] === 'POST' && $path === '/v1/oauth2/token') {
        ++$requests;
        return ['response' => ['code' => 200], 'body' => wp_json_encode(['access_token' => 'fixture'])];
    }
    if ($args['method'] === 'POST' && $path === '/v2/checkout/orders/order_test/capture') {
        ++$requests;
        return ['response' => ['code' => 200], 'body' => wp_json_encode([
            'id' => 'order_test', 'status' => 'COMPLETED', 'purchase_units' => [[
                'reference_id' => (string) $paypal, 'payments' => ['captures' => [[
                    'id' => 'capture_test', 'status' => 'COMPLETED', 'amount' => ['currency_code' => 'USD','value' => '40.00'],
                ]]],
            ]],
        ])];
    }
    if ($args['method'] !== 'GET' || $path !== '/v1/payment_intents/' . $stripe['id']) {
        throw new Exception('Unexpected outbound request');
    }
    ++$requests;
    return ['response' => ['code' => 200], 'body' => wp_json_encode($stripe + [
        'status' => 'succeeded', 'amount' => 4000, 'amount_received' => 4000, 'currency' => 'usd',
    ]), 'headers' => []];
}, PHP_INT_MIN, 3);
$request = new WP_REST_Request('POST');
$request->set_param('listingId', $id);
$failures[$id] = 1;
$paid = C767_Stripe_Listing_Checkout::confirm_payment($request)->get_data();
expect_case($paid['publicationPending'] && $paid['status'] === 'paid' && $paid['listingStatus'] === 'draft',
    'Payment confirmation reports queued publication');
run_retry($id);
$replay = C767_Stripe_Listing_Checkout::confirm_payment($request)->get_data();
expect_case(!$replay['publicationPending'] && $replay['listingStatus'] === 'publish' && $requests === 1
    && $submitted[$id] === [[1,'Classified']] && did_action('c767_listing_payment_confirmed') === 1,
    'Paid publication retry never calls the payment provider or repeats the payment event');
check_receipt($id, 'Stripe', 'ch_test');

$paypal = fixture('Classified');
update_post_meta($paypal, 'payment_status', 'unpaid');
update_post_meta($paypal, '_c767_paypal_order_id', 'order_test');
update_post_meta($paypal, '_c767_stripe_payment_intent', 'pi_abandoned');
$failures[$paypal] = 1;
$request->set_param('listingId', $paypal);
$captured = C767_Stripe_Listing_Checkout::capture_paypal_order($request)->get_data();
$mine = array_column(C767_REST_Listings::mine(new WP_REST_Request('GET'))->get_data(), null, 'id');
expect_case($captured['publicationPending'] && $captured['status'] === 'paid' && $mine[$paypal]['publicationPending']
    && $mine[$paypal]['draftStage'] === '', 'Captured PayPal listings wait for publication without requesting a second payment');
run_retry($paypal);
$replay = C767_Stripe_Listing_Checkout::capture_paypal_order($request)->get_data();
expect_case(!$replay['publicationPending'] && $replay['listingStatus'] === 'publish' && $requests === 3
    && $submitted[$paypal] === [[1,'Classified']] && did_action('c767_listing_payment_confirmed') === 2,
    'PayPal retries and replays never repeat the capture or payment event');
$jobs = $wpdb->get_col("SELECT option_value FROM {$wpdb->options} WHERE option_name LIKE 'c767_listing_mail_job_%'");
expect_case(!$mail && !str_contains(implode('', $jobs), 'capture_test') && !str_contains(wp_json_encode($mine), 'capture_test'),
    'PayPal confirmation queues asynchronously and keeps the capture ID out of jobs and dashboard data');
check_receipt($paypal, 'PayPal', 'capture_test');

$id = fixture('Classified');
update_post_meta($id, 'payment_status', 'unpaid');
$failures[$id] = 1;
$request->set_param('id', $id);
$request->set_param('tier', 'free');
$free = C767_REST_Listings::set_tier($request)->get_data();
$mine = array_column(C767_REST_Listings::mine(new WP_REST_Request('GET'))->get_data(), null, 'id');
expect_case($free['publicationPending'] && $free['listingStatus'] === 'draft' && $mine[$id]['publicationPending']
    && $mine[$id]['draftStage'] === '', 'Free tier switch returns a publishing listing without an unfinished draft');
$request->set_param('tier', 'classified');
$result = C767_REST_Listings::set_tier($request);
expect_case(is_wp_error($result) && $result->get_error_code() === 'c767_publication_pending'
    && !C767_REST_Listings::has_pending_classified_upgrade($id), 'Plan changes cannot invalidate queued publication');
run_retry($id);
$upgrade = C767_REST_Listings::set_tier($request)->get_data();
expect_case($upgrade['listingStatus'] === 'publish' && !$upgrade['publicationPending'] && $upgrade['paymentRequired'],
    'Free listing can upgrade after publication');
do_action(C767_Notifications::LISTING_MAIL_HOOK);
$mail = [];
update_option('c767_listing_notification_email', 'info@connect767.com');
$request->set_param('listingId', $id);
update_post_meta($id, '_c767_stripe_payment_intent', 'pi_test');
$bad = C767_Stripe_Listing_Checkout::confirm_payment($request);
do_action(C767_Notifications::LISTING_MAIL_HOOK);
expect_case(is_wp_error($bad) && $bad->get_error_code() === 'c767_classified_payment_mismatch' && !$mail,
    'A payment for another listing never generates a receipt');
$stripe = ['id' => 'pi_upgrade', 'metadata' => ['listing_id' => $id, 'purpose' => 'classified_listing']];
update_post_meta($id, '_c767_stripe_payment_intent', 'pi_upgrade');
$interrupt = static fn($saved, $post_id, $key) => $post_id === $id && $key === 'tier' ? false : $saved;
add_filter('update_post_metadata', $interrupt, 10, 3);
$failed = C767_Stripe_Listing_Checkout::confirm_payment($request);
remove_filter('update_post_metadata', $interrupt, 10);
do_action(C767_Notifications::LISTING_MAIL_HOOK);
expect_case(count($mail) === 1 && $mail[0]['to'] === 'info@connect767.com' && str_contains($mail[0]['message'], 'pi_upgrade'),
    'The payment inbox receives the verified charge even before a failed plan change is recovered');
$recovered = C767_Stripe_Listing_Checkout::confirm_payment($request)->get_data();
C767_Stripe_Listing_Checkout::confirm_payment($request);
expect_case(is_wp_error($failed) && $failed->get_error_code() === 'c767_upgrade_save_failed' && $recovered['status'] === 'paid',
    'Interrupted upgrade recovers the verified receipt without a new checkout');
check_receipt($id, 'Stripe', 'pi_upgrade');
` });
console.log(response.text);
assert.equal(response.exitCode, 0, response.errors);
assert.equal(response.text.match(/^PASS /gm)?.length, 37);
process.exit(0);
