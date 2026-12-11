<?php
/**
 * Exercise listing review submissions with isolated WordPress and database stubs.
 * Run with php scripts/test-listing-review-totals.php.
 */

if (PHP_SAPI !== 'cli') {
    exit(1);
}

define('ABSPATH', __DIR__);
define('OBJECT', 'OBJECT');
define('MINUTE_IN_SECONDS', 60);

class WP_Error
{
    public $code;

    public function __construct($code, $message, $data)
    {
        $this->code = $code;
    }
}

class WP_REST_Request
{
    private $params;

    public function __construct($stars, $review)
    {
        $this->params = ['slug' => 'listing', 'name' => 'Example Guest', 'stars' => $stars, 'text' => $review];
    }

    public function get_param($key)
    {
        return $this->params[$key] ?? null;
    }
}

class ReviewTestDatabase
{
    public $postmeta = 'wp_postmeta';
    public $lock_available = true;
    public $lock_held = false;
    private $snapshot = [];

    public function prepare($sql, $value)
    {
        return $sql;
    }

    public function get_var($sql)
    {
        if (strpos($sql, 'GET_LOCK') !== false) {
            $this->lock_held = $this->lock_available;
            return (int) $this->lock_held;
        }
        $this->lock_held = false;
        return 1;
    }

    public function query($sql)
    {
        if ($sql === 'START TRANSACTION') {
            $this->snapshot = $GLOBALS['review_meta'];
        } elseif ($sql === 'ROLLBACK') {
            $GLOBALS['review_meta'] = $this->snapshot;
        }
        return 0;
    }
}

function get_page_by_path($slug, $output, $type) { return (object) ['ID' => 1386, 'post_status' => 'publish']; }
function sanitize_title($value) { return $value; }
function sanitize_text_field($value) { return trim($value); }
function sanitize_textarea_field($value) { return trim($value); }
function get_transient($key) { return false; }
function set_transient($key, $value, $expiration) { return true; }
function wp_cache_delete($id, $group) { return true; }
function wp_json_encode($value) { return json_encode($value); }
function wp_slash($value) { return addslashes($value); }
function is_wp_error($value) { return $value instanceof WP_Error; }
function rest_ensure_response($value) { return $value; }
function do_action($event, ...$args) { $GLOBALS['review_events'][] = $event; }
function get_post_meta($id, $key, $single) { return $GLOBALS['review_meta'][$key] ?? ''; }

function add_post_meta($id, $key, $value, $unique)
{
    if ($unique && array_key_exists($key, $GLOBALS['review_meta'])) {
        return false;
    }
    $GLOBALS['review_meta'][$key] = $value;
    return true;
}

function update_post_meta($id, $key, $value)
{
    if ($key === $GLOBALS['fail_meta']) {
        return false;
    }
    $GLOBALS['review_meta'][$key] = stripslashes($value);
    return true;
}

function expect_value($actual, $expected)
{
    if ($actual !== $expected) {
        throw new RuntimeException('Expected ' . var_export($expected, true) . ', got ' . var_export($actual, true));
    }
}

function reset_reviews(array $meta)
{
    $GLOBALS['review_meta'] = $meta;
    $GLOBALS['review_events'] = [];
    $GLOBALS['fail_meta'] = '';
    $GLOBALS['wpdb'] = new ReviewTestDatabase();
}

function submit_review($stars, $review = 'A real review.')
{
    return C767_Rest_Listing_Reviews::submit(new WP_REST_Request($stars, $review));
}

require dirname(__DIR__) . '/connect767-cms/includes/class-rest-listing-reviews.php';

$legacy = ['rating' => '5', 'review_count' => '6', 'reviews' => '[]'];
reset_reviews($legacy);
$quoted_review = 'I liked the "welcome" note.';
$first = submit_review(4, $quoted_review);
expect_value([$first['reviewCount'], $first['rating']], [7, '4.9']);
$second = submit_review(1);
expect_value([$second['reviewCount'], $second['rating']], [8, '4.4']);
$rows = json_decode($GLOBALS['review_meta']['reviews'], true);
expect_value(count($rows), 2);
expect_value($rows[0]['text'], $quoted_review);
expect_value($GLOBALS['wpdb']->lock_held, false);

reset_reviews(['rating' => '4.5', 'review_count' => '4', 'reviews' => '[{"stars":5},{"stars":4}]']);
$mixed = submit_review(3);
expect_value([$mixed['reviewCount'], $mixed['rating']], [5, '4.2']);

reset_reviews(['rating' => '4.9', 'review_count' => '2', 'reviews' => '[{"stars":1}]']);
$bounded = submit_review(5);
expect_value([$bounded['reviewCount'], $bounded['rating']], [3, '3.7']);

reset_reviews(['rating' => '', 'review_count' => '6']);
$invalid_aggregate = submit_review(3);
expect_value([$invalid_aggregate['reviewCount'], $invalid_aggregate['rating']], [1, '3.0']);

reset_reviews(['rating' => '0', 'review_count' => '0']);
$row_based = submit_review(5);
expect_value([$row_based['reviewCount'], $row_based['rating']], [1, '5.0']);
$GLOBALS['review_meta']['review_count'] = '10';
$row_based = submit_review(3);
expect_value([$row_based['reviewCount'], $row_based['rating']], [2, '4.0']);

reset_reviews($legacy);
$GLOBALS['fail_meta'] = 'rating';
expect_value(submit_review(1)->code, 'c767_review_save_failed');
expect_value($GLOBALS['review_meta'], $legacy);
expect_value($GLOBALS['review_events'], []);
expect_value($GLOBALS['wpdb']->lock_held, false);
$GLOBALS['fail_meta'] = '';
$retry = submit_review(1);
expect_value([$retry['reviewCount'], $retry['rating']], [7, '4.4']);
expect_value($GLOBALS['review_events'], ['c767_listing_review_submitted']);

reset_reviews($legacy);
$GLOBALS['wpdb']->lock_available = false;
expect_value(submit_review(1)->code, 'c767_review_busy');
expect_value($GLOBALS['review_meta'], $legacy);
echo "Listing review totals, retry rollback, and concurrent submission guard passed.\n";
