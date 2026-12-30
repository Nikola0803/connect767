// Run with C767_PLAYGROUND_DIR as documented for scripts/test-draft-sync.mjs.
// Isolated WordPress and SQLite. No mail or outbound HTTP is sent.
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
  siteUrl: 'http://listing-mail.test',
  wordPressZip: await zip('wordpress.zip'),
  sqliteIntegrationPluginZip: await zip('node_modules/@wp-playground/cli/sqlite-database-integration.zip'),
  wordpressInstallMode: 'download-and-install',
  constants: { DISABLE_WP_CRON: true, WP_HTTP_BLOCK_EXTERNAL: true, WP_ENVIRONMENT_TYPE: 'local' },
});
const php = await server.getPrimaryPhp();
for (const name of ['class-notifications', 'trait-listing-mail', 'class-classified-terms']) {
  php.writeFile('/tmp/' + name + '.php', await readFile(join(repo, 'connect767-cms/includes', name + '.php')));
}
const response = await php.run({ code: `<?php
require_once '/wordpress/wp-load.php';
require_once '/tmp/class-notifications.php';
require_once '/tmp/class-classified-terms.php';
function c767_frontend_url($path) { return 'https://fixture.test' . $path; }
function expect_mail($condition, $name) {
    if (!$condition) { throw new Exception('FAIL ' . $name); }
    echo "PASS $name\\n";
}
$branded = C767_Notifications::branded_email_html('Hello', 'Test');
expect_mail(substr_count($branded, 'connect767-favicon.png') === 2, 'Logo in both header and footer');
expect_mail(C767_Notifications::branded_email_html($branded) === $branded, 'No duplicated branding');
$stock = new ReflectionMethod(C767_Notifications::class, 'default_profile_reminder_template');
$key = new ReflectionMethod(C767_Notifications::class, 'profile_reminder_template_option');
$render = new ReflectionMethod(C767_Notifications::class, 'profile_reminder_email');
foreach ([1, 2] as $stage) {
    $option = $key->invoke(null, $stage);
    $user_fixture = (object) ['display_name' => 'Tester'];
    $old = $stock->invoke(null, $stage, false);
    $old['subject'] = 'Original subject';
    update_option($option, $old);
    [$subject, $html] = $render->invoke(null, $user_fixture, $stage, 'https://fixture.test/listing');
    expect_mail($subject === $old['subject'] && substr_count($html, 'connect767-favicon.png') === 2, "Stock reminder $stage logos");
    update_option($option, ['html' => '<p>Custom</p>']);
    expect_mail($render->invoke(null, $user_fixture, $stage, 'https://fixture.test/listing')[1] === '<p>Custom</p>', "Custom reminder $stage unchanged");
    delete_option($option);
}
function jobs() {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
        "SELECT option_name, option_value, autoload FROM {$wpdb->options} WHERE option_name LIKE %s",
        $wpdb->esc_like('c767_listing_mail_job_') . '%'
    ));
}
function release_deferred_jobs() {
    global $wpdb;
    foreach (jobs() as $row) {
        if (is_numeric(substr($row->option_value, 0, 10))) {
            $wpdb->update($wpdb->options, ['option_value' => '0000000000' . substr($row->option_value, 10)],
                ['option_name' => $row->option_name]);
        }
    }
}
function process_mail() { do_action(C767_Notifications::LISTING_MAIL_HOOK); }
function subjects() {
    global $mail;
    return implode(' | ', array_column($mail, 'subject'));
}
register_post_type('listing', ['public' => true]);
C767_Notifications::init();
$mail = [];
$fail = '';
$overlap = true;
add_filter('pre_wp_mail', function ($value, $args) use (&$mail, &$fail, &$overlap) {
    $mail[] = $args;
    if ($overlap) {
        // Second worker starts after first claim but before first handoff returns.
        $overlap = false;
        process_mail();
    }
    if ($fail === 'throw') { throw new Exception('uncertain delivery'); }
    return $fail !== $args['to'];
}, PHP_INT_MIN, 2);
update_option('c767_listing_notification_email', 'notify@fixture.test');
$owner = wp_insert_user([
    'user_login' => 'owner', 'user_email' => 'owner@fixture.test', 'user_pass' => 'test-only',
    'meta_input' => ['c767_account_type' => 'business'],
]);
do_action('c767_user_registered', $owner, 'business');
expect_mail(wp_next_scheduled(C767_Notifications::PROFILE_REMINDER_HOOK, [$owner, 1]), 'Reminder scheduled during registration');
function listing($user, $title) {
    return wp_insert_post(['post_type' => 'listing', 'post_title' => $title, 'post_author' => $user, 'post_status' => 'pending']);
}
$post = listing($owner, 'Fixture');
wp_publish_post($post);
for ($i = 0; $i < 2; $i++) {
    do_action('c767_listing_approved', $post);
    do_action('c767_listing_submitted', $post, $owner, 'Free');
}
expect_mail(!$mail && count(jobs()) === 3 && wp_next_scheduled(C767_Notifications::LISTING_MAIL_HOOK),
    'Registration, submission and approval queue once without synchronous mail');
expect_mail(!wp_next_scheduled(C767_Notifications::PROFILE_REMINDER_HOOK, [$owner, 1]), 'Submission still cancels reminders immediately');
expect_mail(strpos(wp_json_encode(jobs()), '@') === false && !array_diff(array_column(jobs(), 'autoload'), ['no']),
    'Non-autoloaded rows contain no email addresses');
process_mail();
process_mail();
expect_mail(count($mail) === 3 && strpos(subjects(), 'Welcome') !== false && strpos(subjects(), 'approved') !== false
    && strpos(subjects(), 'submitted and published') !== false, 'Overlapping workers deliver each recipient exactly once');
expect_mail(strpos($mail[0]['message'], 'data-c767-email="1"') !== false, 'Branded renderer preserved');
$mail = [];
do_action('c767_listing_submitted', $post, $owner, 'Free');
do_action('c767_listing_approved', $post);
process_mail();
expect_mail(!$mail, 'Repeated callbacks after handoff deduplicate');
$second = listing($owner, 'Second');
do_action('c767_listing_submitted', $second, $owner, 'Free');
wp_publish_post($second);
process_mail();
expect_mail(count($mail) === 2 && strpos(subjects(), 'submitted and published') !== false
    && strpos(subjects(), 'We received') === false, 'Pending notice suppressed if already approved');
$mail = [];
$third = listing($owner, 'Third');
do_action('c767_listing_submitted', $third, $owner, 'Free');
$fail = 'notify@fixture.test';
process_mail();
process_mail();
expect_mail(count($mail) === 2 && strpos(subjects(), 'We received') !== false, 'Failed handoff backs off without delaying pending owner notice');
$fail = '';
release_deferred_jobs();
process_mail();
process_mail();
expect_mail(count($mail) === 3 && $mail[2]['to'] === 'notify@fixture.test', 'Only failed recipient retried');
$mail = [];
update_post_meta($post, '_c767_stripe_payment_intent', 'fixture-intent-a');
do_action('c767_listing_payment_confirmed', $post, true);
do_action('c767_listing_payment_confirmed', $post, true);
expect_mail(!$mail && strpos(wp_json_encode(jobs()), 'fixture-intent-a') === false, 'Paid listing callback stores no raw payment identifier');
process_mail();
expect_mail(count($mail) === 1 && $mail[0]['to'] === 'owner@fixture.test', 'New paid listing gets one payment confirmation');
update_post_meta($post, '_c767_stripe_payment_intent', 'fixture-intent-b');
do_action('c767_listing_payment_confirmed', $post, false);
process_mail();
expect_mail(count($mail) === 3, 'Separate upgrade still notifies administrator and owner');
$mail = [];
$renewed = listing($owner, 'Renewal');
$fail = 'info@connect767.com';
C767_Classified_Terms::record($renewed, 'paypal', 'order_old', 'capture_old', 4000);
C767_Classified_Terms::record($renewed, 'paypal', 'order_old', 'capture_old', 4000);
process_mail();
process_mail();
expect_mail(count($mail) === 1 && $mail[0]['to'] === $fail && str_contains($mail[0]['message'], 'capture_old'),
    'A failed receipt handoff backs off and a repeated payment queues no duplicate');
$fail = '';
C767_Classified_Terms::retire($renewed);
C767_Classified_Terms::record($renewed, 'stripe', 'pi_new', 'ch_new', 4000);
process_mail();
expect_mail(count($mail) === 2 && str_contains($mail[1]['message'], 'ch_new') && !str_contains($mail[1]['message'], 'capture_old'),
    'A new payment gets its own notification while a prior receipt awaits retry');
release_deferred_jobs();
process_mail();
process_mail();
expect_mail(count($mail) === 3 && $mail[2] === $mail[0], 'The retry delivers the original PayPal receipt after renewal');
$mail = [];
$fourth = listing($owner, 'Fourth');
do_action('c767_listing_submitted', $fourth, $owner, 'Free');
wp_update_post(['ID' => $fourth, 'post_author' => 1]);
process_mail();
expect_mail(!$mail, 'Ownership change cancels obsolete mail');
$fifth = listing($owner, 'Fifth');
wp_publish_post($fifth);
$fail = 'throw';
process_mail();
$fail = '';
release_deferred_jobs();
process_mail();
expect_mail(count($mail) === 1 && strpos(wp_json_encode(jobs()), 'unknown:') !== false, 'Unknown mail outcome is quarantined without duplicate send');
$mail = [];
$sixth = listing($owner, 'Sixth');
wp_publish_post($sixth);
$fail = 'owner@fixture.test';
for ($i = 0; $i < 6; $i++) { release_deferred_jobs(); process_mail(); }
expect_mail(count($mail) === 4 && strpos(wp_json_encode(jobs()), 'failed:') !== false, 'Retries bounded and retained for operator review');
$fail = '';
function block_storage($query) {
    return strpos($query, 'INSERT IGNORE') !== false && strpos($query, 'c767_listing_mail_job_') !== false ? '' : $query;
}
$mail = [];
$offline = listing($owner, 'Offline');
add_filter('query', 'block_storage');
wp_publish_post($offline);
remove_filter('query', 'block_storage');
process_mail();
expect_mail(count($mail) === 1 && strpos(subjects(), 'Offline') !== false, 'Missing outbox storage falls back to immediate handoff');
$mail = [];
$changed = listing($owner, 'Recipient');
wp_publish_post($changed);
do_action('c767_listing_submitted', $changed, $owner, 'Free');
update_option('c767_listing_notification_email', 'replacement@fixture.test');
process_mail();
expect_mail(count($mail) === 1 && $mail[0]['to'] === 'owner@fixture.test', 'Removed admin receives no queued private listing details');
$mail = [];
$hidden = listing($owner, 'Hidden');
wp_publish_post($hidden);
wp_update_post(['ID' => $hidden, 'post_status' => 'pending']);
process_mail();
expect_mail(!$mail, 'Unpublished listing suppresses stale approval');
wp_publish_post($hidden);
process_mail();
expect_mail(count($mail) === 1 && strpos(subjects(), 'Hidden') !== false, 'Later legitimate approval remains deliverable');
$mail = [];
$waiting = listing($owner, 'Waiting');
do_action('c767_listing_payment_confirmed', $waiting, true);
process_mail();
expect_mail(count($mail) === 1 && strpos($mail[0]['message'], 'publication status') !== false
    && strpos($mail[0]['message'], '/listings/') === false, 'Payment for a pending listing links to dashboard only');
$mail = [];
wp_clear_scheduled_hook(C767_Notifications::LISTING_MAIL_HOOK);
add_filter('pre_schedule_event', '__return_false');
$seventh = listing($owner, 'Seventh');
wp_publish_post($seventh);
process_mail();
expect_mail(count($mail) === 1 && strpos(subjects(), 'Seventh') !== false, 'Cron scheduling failure falls back to immediate claimed handoff');
$mail = [];
do_action('c767_user_registered', $owner, 'customer');
expect_mail(count($mail) === 2 && strpos(subjects(), 'Buyers Account') !== false, 'Existing buyer email flow remains immediate');

$mail = [];
update_user_meta($owner, 'first_name', 'Maya');
foreach (['stripe','paypal'] as $provider) {
    $new = listing($owner, 'Clay & Co');
    update_post_meta($new, 'tier', 'Classified');
    C767_Classified_Terms::record($new, $provider, 'verified', 'charge', 4000);
    update_post_meta($new, 'payment_status', 'paid');
    C767_Classified_Terms::record($new, $provider, 'verified', 'charge', 4000);
    process_mail();
    $ledger = get_post_meta($new, '_c767_classified_terms', true);
    $due = $ledger['payments'][$ledger['active']]['confirmed'] + 300;
    $pending = array_values(array_filter(jobs(), function($row) {
        return strpos($row->option_value, 'classified_welcome') !== false;
    }));
    expect_mail(count($pending) === 1 && (int) substr($pending[0]->option_value, 0, 10) === $due
        && count($mail) === 1 && $mail[0]['to'] === 'info@connect767.com',
        "$provider receipt immediate, one follow-up due five minutes after verification even without scheduled cron");
    $mail = [];
    release_deferred_jobs();
    $overlap = true;
    process_mail();
    process_mail();
    expect_mail(count($mail) === 1 && $mail[0]['to'] === 'owner@fixture.test'
        && $mail[0]['subject'] === 'Your Connect767 Classified benefits — Clay & Co'
        && strpos($mail[0]['message'], 'Welcome to Classified, Maya') !== false
        && substr_count($mail[0]['message'], 'Early access to Shop sales and new features') === 1
        && strpos($mail[0]['message'], 'describing what your company does') !== false
        && in_array('Reply-To: info@connect767.com', $mail[0]['headers'], true),
        "$provider sends the reviewed email once to the owner");
    $mail = [];
}
foreach (['retired','unpaid','transfer','upgrade','renewal'] as $case) {
    $id = listing($owner, 'Excluded');
    update_post_meta($id, 'tier', 'Classified');
    if ($case === 'upgrade') update_post_meta($id, '_c767_classified_upgrade', 'pending');
    C767_Classified_Terms::record($id, 'stripe', 'fixture-' . $case, 'charge', 4000);
    update_post_meta($id, 'payment_status', $case === 'unpaid' ? 'unpaid' : 'paid');
    if ($case === 'transfer') wp_update_post(['ID' => $id, 'post_author' => 1]);
    if ($case === 'retired' || $case === 'renewal') C767_Classified_Terms::retire($id);
    if ($case === 'renewal') C767_Classified_Terms::record($id, 'stripe', 'second', 'charge', 4000);
    $mail = [];
    release_deferred_jobs();
    process_mail();
    expect_mail(strpos(subjects(), 'Classified benefits') === false, "Skip $case follow-up");
}
` });
console.log(response.text);
assert.equal(response.exitCode, 0, response.errors);
assert.equal(response.text.match(/^PASS /gm)?.length, 41);
process.exit(0);
