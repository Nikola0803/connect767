<?php
/** Verified Shop reviews use WooCommerce's product comments and moderation queue. */
if (!defined('ABSPATH')) {
    exit;
}

final class C767_Shop_Reviews
{
    private const PAGE_SIZE = 5;
    private const ORDER_META = '_c767_review_order_id';

    public static function register_routes()
    {
        register_rest_route(C767_WooCommerce::NAMESPACE_, '/shop/products/(?P<id>\d+)/reviews', [
            [
                'methods' => 'GET',
                'callback' => [__CLASS__, 'read'],
                'permission_callback' => '__return_true',
                'args' => ['page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000, 'default' => 1]],
            ],
            [
                'methods' => 'POST',
                'callback' => [__CLASS__, 'submit'],
                // Guests can review a paid order. Proof of purchase is checked on every submission.
                'permission_callback' => '__return_true',
            ],
        ]);
    }

    private static function published($id)
    {
        $post = $id > 0 ? get_post($id) : null;
        return $post && $post->post_type === 'product' && $post->post_status === 'publish' && $post->post_password === '';
    }

    private static function public_text($text)
    {
        $value = trim(wp_strip_all_tags(html_entity_decode($text, ENT_QUOTES | ENT_HTML5, 'UTF-8')));
        // Legacy Woo reviews sometimes use an email address for the display name.
        return strpos($value, '@') !== false || preg_match('/\d(?:[\s().+-]*\d){6}/', $value) ? '' : $value;
    }

    /**
     * Both the SEO export and live product page use this view. Compute totals
     * in one batch. Only fetch bodies for visible, rated products on this page.
     */
    public static function pages(array $ids, $page = 1)
    {
        global $wpdb;
        $rows = [];
        $enabled = wc_review_ratings_enabled();
        $requires_login = (bool) get_option('comment_registration');
        $visible = [];
        foreach ($ids as $id) {
            $public = $enabled && self::published($id);
            $rows[$id] = [
                'reviews' => [], 'ratingCount' => 0, 'averageRating' => 0, 'totalPages' => 0, 'total' => 0,
                'reviewsOpen' => $public && comments_open($id), 'loginRequired' => $requires_login,
            ];
            if ($public) {
                $visible[] = (int) $id;
            }
        }
        if (!$visible) {
            return $rows;
        }

        // Include legacy Woo review types, never replies, order notes, or unpublished comments.
        $source = "FROM {$wpdb->comments} c
            JOIN {$wpdb->commentmeta} m ON m.comment_id = c.comment_ID AND m.meta_key = 'rating'
            WHERE c.comment_approved = '1' AND c.comment_parent = 0
            AND c.comment_type IN ('review','comment','') AND m.meta_value IN ('1','2','3','4','5')";
        $placeholders = implode(',', array_fill(0, count($visible), '%d'));
        $totals = $wpdb->get_results($wpdb->prepare(
            "SELECT c.comment_post_ID AS product_id, COUNT(*) AS ratings, AVG(m.meta_value) AS average
             $source AND c.comment_post_ID IN ($placeholders) GROUP BY c.comment_post_ID",
            $visible
        ));
        foreach ($totals as $summary) {
            $id = (int) $summary->product_id;
            $count = (int) $summary->ratings;
            $rows[$id]['ratingCount'] = $rows[$id]['total'] = $count;
            $rows[$id]['averageRating'] = round((float) $summary->average, 2);
            $rows[$id]['totalPages'] = (int) ceil($count / self::PAGE_SIZE);
            if ($page > $rows[$id]['totalPages']) {
                continue;
            }

            $reviews = $wpdb->get_results($wpdb->prepare(
                "SELECT c.comment_ID, c.comment_author, c.comment_content, c.comment_date_gmt, m.meta_value AS rating
                 $source AND c.comment_post_ID = %d ORDER BY c.comment_date_gmt DESC, c.comment_ID DESC
                 LIMIT %d OFFSET %d",
                $id, self::PAGE_SIZE, ($page - 1) * self::PAGE_SIZE
            ));
            update_meta_cache('comment', array_column($reviews, 'comment_ID'));
            foreach ($reviews as $review) {
                $rows[$id]['reviews'][] = [
                    'id' => (int) $review->comment_ID,
                    'author' => self::public_text($review->comment_author),
                    'rating' => (int) $review->rating,
                    'text' => self::public_text($review->comment_content),
                    'date' => mysql_to_rfc3339($review->comment_date_gmt) . 'Z',
                    'verified' => (bool) get_comment_meta($review->comment_ID, 'verified', true),
                ];
            }
        }
        return $rows;
    }

    public static function read(WP_REST_Request $request)
    {
        $id = (int) $request->get_url_params()['id'];
        if (!self::published($id)) {
            return new WP_Error('c767_shop_product_missing', 'Product not found.', ['status' => 404]);
        }
        $rows = self::pages([$id], (int) $request->get_param('page'));
        return new WP_REST_Response($rows[$id], 200, ['Cache-Control' => 'no-store']);
    }

    private static function purchased($order, $id, $email)
    {
        if (!$order instanceof WC_Order || !$order->is_paid()
            || strcasecmp($order->get_billing_email(), $email) !== 0) {
            return false;
        }
        foreach ($order->get_items('line_item') as $item_id => $item) {
            // Woo stores the parent product ID even when a variation was ordered.
            if ((int) $item->get_product_id() === $id
                && $item->get_quantity() > abs($order->get_qty_refunded_for_item($item_id))) {
                return true;
            }
        }
        return false;
    }

    public static function submit(WP_REST_Request $request)
    {
        $id = (int) $request->get_url_params()['id'];
        if (!self::published($id)) {
            return new WP_Error('c767_shop_product_missing', 'Product not found.', ['status' => 404]);
        }
        if (!wc_review_ratings_enabled() || !comments_open($id)) {
            return new WP_Error('c767_reviews_closed', 'Reviews are closed for this product.', ['status' => 403]);
        }

        $user = null;
        if (get_option('comment_registration')) {
            $user = C767_REST_Auth::user_from_request($request);
            if (is_wp_error($user)) {
                return new WP_Error('c767_review_sign_in', 'Sign in to review this product.', ['status' => 401]);
            }
        }
        if (is_wp_error(C767_Stripe_Checkout::check_public_rate_limit('shop_review', 10, 10 * MINUTE_IN_SECONDS))) {
            return new WP_Error('c767_review_rate_limit', 'Too many review attempts. Please try again later.', ['status' => 429]);
        }

        $order_id = $request->get_param('orderId');
        $email = $request->get_param('email');
        $author = $request->get_param('author');
        $rating = $request->get_param('rating');
        $text = $request->get_param('text');
        if (!(is_string($order_id) || is_int($order_id)) || !preg_match('/^[1-9]\d{0,17}$/D', (string) $order_id)
            || !is_string($email) || !is_email(trim($email))) {
            return new WP_Error('c767_review_order', 'Enter your order number and billing email.', ['status' => 400]);
        }
        $email = strtolower(trim($email));
        $author = is_string($author) ? self::public_text(sanitize_text_field($author)) : '';
        $text = is_string($text) ? self::public_text(sanitize_textarea_field($text)) : '';
        if (!(is_string($rating) || is_int($rating)) || !preg_match('/^[1-5]$/D', (string) $rating)
            || !$author || !$text || mb_strlen($author) > 60 || mb_strlen($text) > 1000) {
            return new WP_Error('c767_review_invalid', 'Choose 1–5 stars, a public name up to 60 characters and a review up to 1,000 characters. Leave out contact details.', ['status' => 400]);
        }

        $order_id = (int) $order_id;
        $order = wc_get_order($order_id);
        $verified = self::purchased($order, $id, $email);
        if ($verified && $user) {
            $verified = $order->get_customer_id()
                ? (int) $order->get_customer_id() === (int) $user->ID
                : strcasecmp($user->user_email, $email) === 0;
        }
        if (!$verified) {
            return new WP_Error('c767_review_not_verified', 'We could not verify a paid purchase of this product with those details.', ['status' => 403]);
        }

        // Serialize the duplicate check and insertion, including pending reviews.
        return C767_REST_Listings::with_submission_lease('c767_product_review_shop_' . $id, static function () use ($id, $email, $author, $text, $rating, $order_id) {
            $query = ['post_id' => $id, 'parent' => 0, 'status' => 'all', 'fields' => 'ids', 'number' => 1];
            if (get_comments($query + ['author_email' => $email])
                || get_comments($query + ['meta_key' => self::ORDER_META, 'meta_value' => $order_id])) {
                return new WP_Error('c767_review_exists', 'You have already submitted a review for this product.', ['status' => 409]);
            }

            $comment = wp_insert_comment(wp_slash([
                'comment_post_ID' => $id, 'comment_type' => 'review', 'comment_approved' => 0,
                'comment_author' => $author, 'comment_author_email' => $email, 'comment_content' => $text,
                'comment_meta' => ['rating' => (int) $rating, 'verified' => 1, self::ORDER_META => $order_id],
            ]));
            if (!$comment) {
                return new WP_Error('c767_review_failed', 'Could not save your review. Please try again.', ['status' => 500]);
            }
            return new WP_REST_Response(['status' => 'pending'], 201, ['Cache-Control' => 'private, no-store']);
        });
    }
}
