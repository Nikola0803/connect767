<?php
/**
 * POST /connect767/v1/listings/{slug}/reviews — public review submission for
 * src/components/ListingProfile.jsx's ReviewForm. This route never existed
 * on the backend at all (only class-listing-review.php's admin moderation
 * queue for whole listing *submissions* did), which is why every review
 * attempt hit a 404 and the form showed "Couldn't submit your review right
 * now" — see repository.js's submitListingReview(), which POSTs here.
 *
 * No login required, same as uniform-quotes/product-quotes — bot mitigation
 * for this form is the client-side honeypot + arithmetic challenge in
 * ListingProfile.jsx (deliberately token-free per the original request).
 *
 * Reviews are appended straight to the `reviews` meta (same JSON-encoded
 * shape class-meta-fields.php's repeater already uses, so they also show up
 * in the normal wp-admin "Listing Details" box), and `rating`/`review_count`
 * are recalculated so the directory card and listing header remain correct
 * immediately without waiting on an admin to hit Approve.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_Rest_Listing_Reviews
{
    const NAMESPACE_ = 'connect767/v1';
    private const LEGACY_TOTALS_META = '_c767_listing_legacy_review_totals';

    private static function rate_limit($post_id, $scope)
    {
        $address = sanitize_text_field((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
        $key = 'c767_review_rate_' . md5($scope . '|' . (int) $post_id . '|' . $address);
        $count = (int) get_transient($key);
        if ($count >= 5) {
            return new WP_Error('c767_review_rate_limit', 'Too many reviews were submitted. Please try again later.', ['status' => 429]);
        }
        set_transient($key, $count + 1, 10 * MINUTE_IN_SECONDS);
        return true;
    }

    private static function validate_review_text($name, $text)
    {
        $name_length = function_exists('mb_strlen') ? mb_strlen($name) : strlen($name);
        $text_length = function_exists('mb_strlen') ? mb_strlen($text) : strlen($text);
        if ($name === '' || $text === '') {
            return new WP_Error('c767_missing_review_fields', 'Name, rating, and review text are required.', ['status' => 400]);
        }
        if ($name_length > 100 || $text_length > 2000) {
            return new WP_Error('c767_review_too_long', 'Names are limited to 100 characters and reviews to 2,000 characters.', ['status' => 400]);
        }
        return true;
    }

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/listings/(?P<slug>[a-zA-Z0-9-_]+)/reviews', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'submit'],
            'permission_callback' => '__return_true',
            'args' => [
                'slug' => ['required' => true],
            ],
        ]);

        register_rest_route(self::NAMESPACE_, '/storefronts/(?P<slug>[a-zA-Z0-9-_]+)/reviews', [
            [
                'methods' => 'GET',
                'callback' => [__CLASS__, 'storefront_reviews'],
                'permission_callback' => '__return_true',
            ],
            [
                'methods' => 'POST',
                'callback' => [__CLASS__, 'submit_storefront_review'],
                'permission_callback' => '__return_true',
            ],
        ]);
    }

    private static function storefront_listing($slug)
    {
        $post = get_page_by_path(sanitize_title((string) $slug), OBJECT, 'listing');
        return $post && $post->post_status === 'publish' ? $post : null;
    }

    private static function storefront_review_rows($post_id)
    {
        $rows = json_decode((string) get_post_meta($post_id, 'storefront_reviews', true), true);
        return is_array($rows) ? $rows : [];
    }

    public static function storefront_reviews(WP_REST_Request $request)
    {
        $post = self::storefront_listing($request->get_param('slug'));
        if (!$post) {
            return new WP_Error('c767_storefront_not_found', 'Storefront not found.', ['status' => 404]);
        }
        return rest_ensure_response(array_reverse(self::storefront_review_rows($post->ID)));
    }

    public static function submit_storefront_review(WP_REST_Request $request)
    {
        $post = self::storefront_listing($request->get_param('slug'));
        if (!$post) {
            return new WP_Error('c767_storefront_not_found', 'Storefront not found.', ['status' => 404]);
        }

        $name = sanitize_text_field((string) $request->get_param('name'));
        $text = sanitize_textarea_field((string) $request->get_param('text'));
        $rating = max(1, min(5, (int) $request->get_param('stars')));
        $valid = self::validate_review_text($name, $text);
        if (is_wp_error($valid)) {
            return $valid;
        }
        $limited = self::rate_limit($post->ID, 'storefront');
        if (is_wp_error($limited)) {
            return $limited;
        }

        $rows = self::storefront_review_rows($post->ID);
        $entry = [
            'id' => 'store-review-' . wp_generate_uuid4(),
            'name' => $name,
            'rating' => $rating,
            'text' => $text,
            'submittedAt' => current_time('mysql'),
        ];
        $rows[] = $entry;
        update_post_meta($post->ID, 'storefront_reviews', wp_json_encode($rows));
        update_post_meta($post->ID, 'storefront_review_count', count($rows));
        update_post_meta($post->ID, 'storefront_rating', round(array_sum(array_column($rows, 'rating')) / count($rows), 1));

        do_action('c767_storefront_review_submitted', $post->ID, $entry);
        return rest_ensure_response($entry);
    }

    private static function legacy_review_totals($post_id, $row_count, $row_stars)
    {
        $stored = get_post_meta($post_id, self::LEGACY_TOTALS_META, true);
        if (is_array($stored)) {
            return $stored;
        }

        $stored_count = (int) get_post_meta($post_id, 'review_count', true);
        $stored_rating = get_post_meta($post_id, 'rating', true);
        $legacy_count = $stored_count - $row_count;
        $totals = ['count' => 0, 'stars' => 0.0];
        if ($legacy_count > 0 && is_numeric($stored_rating) && $stored_rating >= 1 && $stored_rating <= 5) {
            // The previous average may be rounded. Keep its precision for future
            // submissions and bound the estimate to the missing ratings' range.
            $legacy_stars = $stored_count * (float) $stored_rating - $row_stars;
            $totals = [
                'count' => $legacy_count,
                'stars' => max($legacy_count, min(5 * $legacy_count, $legacy_stars)),
            ];
        }

        // Store an explicit zero for row-only listings so a later aggregate
        // won't be mistaken for a newly discovered legacy rating.
        return add_post_meta($post_id, self::LEGACY_TOTALS_META, $totals, true) ? $totals : false;
    }

    private static function append_listing_review($post_id, array $entry)
    {
        global $wpdb;
        $lock_name = 'c767_review_' . substr(hash('sha256', $wpdb->postmeta . '|' . $post_id), 0, 40);
        if ((int) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 8)', $lock_name)) !== 1) {
            return new WP_Error('c767_review_busy', 'Another review is being saved. Please try again.', ['status' => 409]);
        }

        $transaction_open = false;
        $save_error = new WP_Error('c767_review_save_failed', 'Could not save the review. Please try again.', ['status' => 500]);

        try {
            if ($wpdb->query('START TRANSACTION') === false) {
                return $save_error;
            }
            $transaction_open = true;
            wp_cache_delete($post_id, 'post_meta');

            $reviews = json_decode((string) get_post_meta($post_id, 'reviews', true), true);
            $reviews = is_array($reviews) ? $reviews : [];
            $row_count = count($reviews);
            $row_stars = array_sum(array_column($reviews, 'stars'));
            $legacy = self::legacy_review_totals($post_id, $row_count, $row_stars);
            if ($legacy === false) {
                return $save_error;
            }

            $reviews[] = $entry;
            $count = $legacy['count'] + $row_count + 1;
            $rating = number_format(($legacy['stars'] + $row_stars + $entry['stars']) / $count, 1);
            $encoded = wp_json_encode($reviews);
            if ($encoded === false || !update_post_meta($post_id, 'reviews', wp_slash($encoded))) {
                return $save_error;
            }
            foreach (['review_count' => (string) $count, 'rating' => $rating] as $key => $value) {
                if ((string) get_post_meta($post_id, $key, true) !== $value && !update_post_meta($post_id, $key, $value)) {
                    return $save_error;
                }
            }
            if ($wpdb->query('COMMIT') === false) {
                return $save_error;
            }
            $transaction_open = false;
            return ['reviewCount' => $count, 'rating' => $rating];
        } finally {
            if ($transaction_open) {
                $wpdb->query('ROLLBACK');
            }
            wp_cache_delete($post_id, 'post_meta');
            $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock_name));
        }
    }

    public static function submit(WP_REST_Request $request)
    {
        $slug = sanitize_title((string) $request->get_param('slug'));
        $post = get_page_by_path($slug, OBJECT, 'listing');
        if (!$post || $post->post_status !== 'publish') {
            return new WP_Error('c767_listing_not_found', 'Listing not found.', ['status' => 404]);
        }

        $name = sanitize_text_field((string) $request->get_param('name'));
        $text = sanitize_textarea_field((string) $request->get_param('text'));
        $stars = (int) $request->get_param('stars');
        $stars = $stars > 0 ? max(1, min(5, $stars)) : 5;

        $valid = self::validate_review_text($name, $text);
        if (is_wp_error($valid)) {
            return $valid;
        }
        $limited = self::rate_limit($post->ID, 'listing');
        if (is_wp_error($limited)) {
            return $limited;
        }

        $entry = [
            'name' => $name,
            'time' => 'Just now',
            'stars' => $stars,
            'text' => $text,
        ];
        $totals = self::append_listing_review($post->ID, $entry);
        if (is_wp_error($totals)) {
            return $totals;
        }

        do_action('c767_listing_review_submitted', $post->ID, $name, $stars);

        return rest_ensure_response([
            'status' => 'published',
            'review' => $entry,
            'reviewCount' => $totals['reviewCount'],
            'rating' => $totals['rating'],
        ]);
    }
}
