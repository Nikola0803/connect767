<?php
/**
 * POST /connect767/v1/listings — authenticated write endpoint for
 * src/pages/AddListingPage.jsx. A new listing stays private until contact
 * visibility and booking settings are saved and any required fee is paid.
 */

if (!defined('ABSPATH')) {
    exit;
}

require_once __DIR__ . '/class-draft-sync.php';
require_once __DIR__ . '/class-listing-draft-media.php';
require_once __DIR__ . '/class-classified-terms.php';
require_once __DIR__ . '/trait-listing-draft-routes.php';

class C767_REST_Listings
{
    use C767_Listing_Draft_Routes;
    const NAMESPACE_ = 'connect767/v1';
    const MAX_APPOINTMENT_DURATION_MINUTES = 1440;
    private const SUBMISSION_SETUP_META = '_c767_listing_submission_setup';
    private const PUBLICATION_RETRY_META = '_c767_listing_publication_retry';
    private const PUBLICATION_RETRY_HOOK = 'c767_retry_listing_publication';
    private const PUBLICATION_RETRY_DELAYS = [15, 60, 300];
    public const CLASSIFIED_UPGRADE_META = '_c767_classified_upgrade';
    private const CLIENT_DRAFT_ID_META = '_c767_listing_client_draft_id';
    private const DRAFT_FORM_META = '_c767_listing_draft_form';
    private const DRAFT_STEP_META = '_c767_listing_draft_step';
    const MEETING_BOOKING_TYPES = ['appointment', 'consultation'];
    const RENTAL_BOOKING_TYPES = [
        'rental', 'apartments', 'audio-equipment', 'boats', 'electronics',
        'heavy-equipment', 'hotels', 'jet-ski', 'long-term-rental-housing',
        'musical-equipment', 'short-term-rental-housing', 'tools', 'vehicles',
        'video-equipment', 'video-games', 'event-venues', 'tents-tables-and-chairs',
    ];

    public static function sanitize_booking_type($value)
    {
        $type = sanitize_key((string) $value);
        return in_array($type, self::MEETING_BOOKING_TYPES, true) || in_array($type, self::RENTAL_BOOKING_TYPES, true)
            ? $type
            : 'appointment';
    }

    public static function sanitize_booking_price_unit($value, $booking_type = 'appointment')
    {
        $unit = sanitize_key((string) $value);
        if ($unit === 'free' && in_array($booking_type, self::MEETING_BOOKING_TYPES, true)) {
            return 'free';
        }
        return in_array($unit, ['appointment', 'minute', 'hour'], true) ? $unit : 'appointment';
    }

    public static function listing_booking_price_unit($listing_id)
    {
        return self::sanitize_booking_price_unit(
            get_post_meta($listing_id, 'booking_price_unit', true),
            self::sanitize_booking_type(get_post_meta($listing_id, 'booking_type', true))
        );
    }

    private static function sanitize_booking_rate_unit($value, $booking_type = 'rental')
    {
        $unit = sanitize_key((string) $value);
        if (in_array($unit, ['night', 'day', 'week', 'month', 'year'], true)) {
            return $unit;
        }
        if ($booking_type === 'long-term-rental-housing') {
            return 'month';
        }
        if (in_array($booking_type, ['rental', 'apartments', 'hotels', 'short-term-rental-housing'], true)) {
            return 'night';
        }
        return in_array($booking_type, self::RENTAL_BOOKING_TYPES, true) ? 'day' : '';
    }

    private static function sanitize_booking_rate_rules($value)
    {
        $rules = is_array($value) ? $value : json_decode((string) $value, true);
        if (!is_array($rules)) {
            return [];
        }
        $clean = [];
        foreach (array_slice($rules, 0, 100) as $index => $rule) {
            if (!is_array($rule)) {
                continue;
            }
            $period = sanitize_key((string) ($rule['period'] ?? 'day'));
            $start = sanitize_text_field((string) ($rule['startDate'] ?? ''));
            $end = sanitize_text_field((string) ($rule['endDate'] ?? $start));
            if (!in_array($period, ['day', 'week', 'month', 'season'], true)
                || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $start)
                || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $end)
                || $end < $start) {
                continue;
            }
            $price_cents = max(0, min(10000000, (int) ($rule['priceCents'] ?? 0)));
            if ($price_cents <= 0) {
                continue;
            }
            $clean[] = [
                'id' => sanitize_key((string) ($rule['id'] ?? ('rate-' . $index))),
                'label' => sanitize_text_field((string) ($rule['label'] ?? 'Special rate')),
                'period' => $period,
                'startDate' => $start,
                'endDate' => $end,
                'priceCents' => $price_cents,
            ];
        }
        usort($clean, static function ($a, $b) {
            $start = strcmp($a['startDate'], $b['startDate']);
            return $start !== 0 ? $start : strcmp($a['endDate'], $b['endDate']);
        });
        return $clean;
    }

    private static function payout_encryption_key()
    {
        return hash('sha256', wp_salt('auth') . '|connect767-booking-payout-v1', true);
    }

    /** Payout destinations are private listing-owner data and are encrypted at rest. */
    private static function encrypt_payout_details($details)
    {
        if (!function_exists('openssl_encrypt')) {
            return new WP_Error('c767_payout_encryption_unavailable', 'Secure payout storage is unavailable. Please contact Connect767 support.', ['status' => 503]);
        }
        $iv = random_bytes(12);
        $tag = '';
        $ciphertext = openssl_encrypt(
            wp_json_encode($details),
            'aes-256-gcm',
            self::payout_encryption_key(),
            OPENSSL_RAW_DATA,
            $iv,
            $tag
        );
        if ($ciphertext === false) {
            return new WP_Error('c767_payout_encryption_failed', 'Payout details could not be secured. Please try again.', ['status' => 500]);
        }
        return base64_encode($iv . $tag . $ciphertext);
    }

    private static function decrypt_payout_details($payload)
    {
        if (!$payload || !function_exists('openssl_decrypt')) {
            return [];
        }
        $decoded = base64_decode((string) $payload, true);
        if ($decoded === false || strlen($decoded) <= 28) {
            return [];
        }
        $plaintext = openssl_decrypt(
            substr($decoded, 28),
            'aes-256-gcm',
            self::payout_encryption_key(),
            OPENSSL_RAW_DATA,
            substr($decoded, 0, 12),
            substr($decoded, 12, 16)
        );
        $details = $plaintext === false ? null : json_decode($plaintext, true);
        return is_array($details) ? $details : [];
    }

    /** Private helper for the administrator payout queue; never exposed over REST. */
    public static function payout_destination_for_admin($listing_id)
    {
        if (!current_user_can('manage_options')) {
            return [];
        }
        return [
            'method' => (string) get_post_meta((int) $listing_id, '_booking_payout_method', true),
            'details' => self::decrypt_payout_details(get_post_meta((int) $listing_id, '_booking_payout_details', true)),
        ];
    }

    /** Owner-only payout fields shared by paid bookings and storefront sales. */
    public static function payout_settings_for_owner($listing_id)
    {
        $details = self::decrypt_payout_details(get_post_meta((int) $listing_id, '_booking_payout_details', true));
        return [
            'bookingPayoutMethod' => (string) get_post_meta((int) $listing_id, '_booking_payout_method', true),
            'bookingPayoutAccountName' => (string) ($details['accountName'] ?? ''),
            'bookingPayoutBankName' => (string) ($details['bankName'] ?? ''),
            'bookingPayoutBankCountry' => (string) ($details['bankCountry'] ?? ''),
            'bookingPayoutAccountNumber' => (string) ($details['accountNumber'] ?? ''),
            'bookingPayoutRoutingNumber' => (string) ($details['routingNumber'] ?? ''),
            'bookingPayoutSwiftCode' => (string) ($details['swiftCode'] ?? ''),
            'bookingPayoutDigitalProvider' => (string) ($details['digitalProvider'] ?? ''),
            'bookingPayoutDigitalAccount' => (string) ($details['digitalAccount'] ?? ''),
        ];
    }

    /** Save the same encrypted destination used for bookings without changing booking settings. */
    public static function save_payout_settings_for_owner($listing_id, WP_REST_Request $request)
    {
        $method = sanitize_key((string) $request->get_param('bookingPayoutMethod'));
        $payout = self::sanitize_payout_details($request, in_array($method, ['bank', 'digital'], true));
        if (is_wp_error($payout)) {
            return $payout;
        }
        $encrypted = self::encrypt_payout_details($payout['details']);
        if (is_wp_error($encrypted)) {
            return $encrypted;
        }
        update_post_meta((int) $listing_id, '_booking_payout_method', $payout['method']);
        update_post_meta((int) $listing_id, '_booking_payout_details', $encrypted);
        return $payout;
    }

    private static function sanitize_payout_details(WP_REST_Request $request, $required)
    {
        $method = sanitize_key((string) $request->get_param('bookingPayoutMethod'));
        if (!$required && !in_array($method, ['bank', 'digital'], true)) {
            return ['method' => '', 'details' => []];
        }
        if (!in_array($method, ['bank', 'digital'], true)) {
            return new WP_Error('c767_payout_required', 'Choose where Connect767 should send your booking payouts.', ['status' => 400]);
        }

        if ($method === 'bank') {
            $details = [
                'accountName' => sanitize_text_field((string) $request->get_param('bookingPayoutAccountName')),
                'bankName' => sanitize_text_field((string) $request->get_param('bookingPayoutBankName')),
                'bankCountry' => sanitize_text_field((string) $request->get_param('bookingPayoutBankCountry')),
                'accountNumber' => preg_replace('/[^A-Za-z0-9 .-]/', '', (string) $request->get_param('bookingPayoutAccountNumber')),
                'routingNumber' => preg_replace('/[^A-Za-z0-9 -]/', '', (string) $request->get_param('bookingPayoutRoutingNumber')),
                'swiftCode' => strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) $request->get_param('bookingPayoutSwiftCode'))),
            ];
            if ($required && (!$details['accountName'] || !$details['bankName'] || !$details['bankCountry'] || !$details['accountNumber'] || (!$details['routingNumber'] && !$details['swiftCode']))) {
                return new WP_Error('c767_incomplete_bank_payout', 'Complete the bank payout details, including a routing number or SWIFT/BIC.', ['status' => 400]);
            }
        } else {
            $providers = ['NBD MoBanking', 'Remitly', 'PayPal', 'Wise', 'Zelle', 'Cash App', 'Venmo', 'Other digital wallet'];
            $provider = sanitize_text_field((string) $request->get_param('bookingPayoutDigitalProvider'));
            $details = [
                'digitalProvider' => in_array($provider, $providers, true) ? $provider : '',
                'digitalAccount' => sanitize_text_field((string) $request->get_param('bookingPayoutDigitalAccount')),
            ];
            if ($required && (!$details['digitalProvider'] || !$details['digitalAccount'])) {
                return new WP_Error('c767_incomplete_digital_payout', 'Choose a digital payment provider and enter its payout email, username, or handle.', ['status' => 400]);
            }
        }

        return ['method' => $method, 'details' => $details];
    }

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
        add_filter('rest_post_dispatch', [__CLASS__, 'private_listing_headers'], 10, 3);
        add_action(self::PUBLICATION_RETRY_HOOK, [__CLASS__, 'retry_publication'], 10, 3);
        C767_Listing_Draft_Media::init();
        C767_Classified_Terms::init();
    }

    /**
     * Resolve the wizard's submitted category slug (an *industry* slug like
     * "accounting-and-bookkeeping") to a term ID it's safe to assign.
     *
     * The old code passed the raw slug string straight to
     * wp_set_object_terms(). When that industry term didn't exist yet,
     * WordPress created a brand-new TOP-LEVEL term named after the slug —
     * which is exactly how "accounting-and-bookkeeping" ended up sitting
     * next to Services/Products/Rentals as a major category on the
     * directory page and the homepage pills.
     *
     * Now: reuse the existing term if there is one; otherwise create it
     * under its canonical parent from data/category-taxonomy.json (creating
     * the parent too if needed). Returns an int term_id, or 0 if the slug
     * isn't in the canonical taxonomy and doesn't already exist — in that
     * case nothing gets assigned rather than polluting the taxonomy.
     */
    private static function resolve_category_term($slug)
    {
        $taxonomy_file = C767_PLUGIN_DIR . 'data/category-taxonomy.json';
        if (!file_exists($taxonomy_file)) {
            return 0;
        }
        $taxonomy = json_decode(file_get_contents($taxonomy_file), true);
        if (!is_array($taxonomy)) {
            return 0;
        }

        foreach ($taxonomy as $cat) {
            // The submitted slug can also be a top-level category slug.
            if (($cat['slug'] ?? '') === $slug) {
                $existing = get_term_by('slug', $slug, 'listing_category');
                if ($existing && !is_wp_error($existing)) {
                    return (int) $existing->term_id;
                }
                $created = wp_insert_term($cat['label'], 'listing_category', ['slug' => $cat['slug']]);
                return is_wp_error($created) ? 0 : (int) $created['term_id'];
            }
            foreach ($cat['industries'] ?? [] as $industry) {
                if (($industry['slug'] ?? '') !== $slug) {
                    continue;
                }
                // Ensure the parent category term exists first.
                $parent = get_term_by('slug', $cat['slug'], 'listing_category');
                if ($parent && !is_wp_error($parent)) {
                    $parent_id = (int) $parent->term_id;
                } else {
                    $created_parent = wp_insert_term($cat['label'], 'listing_category', ['slug' => $cat['slug']]);
                    if (is_wp_error($created_parent)) {
                        return 0;
                    }
                    $parent_id = (int) $created_parent['term_id'];
                }

                // Repair an existing canonical industry if an older plugin
                // version created it as a top-level term. Reusing it without
                // fixing the parent leaves cards and category filters with no
                // trustworthy parent-category relationship.
                $existing = get_term_by('slug', $slug, 'listing_category');
                if ($existing && !is_wp_error($existing)) {
                    if ((int) $existing->parent !== $parent_id || $existing->name !== $industry['label']) {
                        $updated = wp_update_term($existing->term_id, 'listing_category', [
                            'parent' => $parent_id,
                            'name' => $industry['label'],
                        ]);
                        if (is_wp_error($updated)) {
                            return 0;
                        }
                    }
                    return (int) $existing->term_id;
                }

                $created = wp_insert_term($industry['label'], 'listing_category', [
                    'slug' => $industry['slug'],
                    'parent' => $parent_id,
                ]);
                return is_wp_error($created) ? 0 : (int) $created['term_id'];
            }
        }

        return 0;
    }

    /**
     * Assign the resolved category term (plus its parent, so the listing is
     * findable when filtering by the top-level category alone).
     */
    private static function assign_category($post_id, $slug)
    {
        $term_id = self::resolve_category_term($slug);
        if (!$term_id) {
            return new WP_Error('c767_invalid_category', 'Choose a valid industry from the listing form.', ['status' => 400]);
        }
        $term_ids = [$term_id];
        $term = get_term($term_id, 'listing_category');
        if ($term && !is_wp_error($term) && $term->parent) {
            $term_ids[] = (int) $term->parent;
        }
        $assigned = wp_set_object_terms($post_id, $term_ids, 'listing_category');
        if (is_wp_error($assigned)) {
            return new WP_Error('c767_category_save_failed', 'The industry and parent category could not be saved. Please try again.', ['status' => 500]);
        }
        C767_Draft_Sync::write_meta($post_id, 'category_slug', $slug);
        return true;
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/listings', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'submit'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/register', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'submit_and_register'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/mine', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'mine'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/draft', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'lookup_draft'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);
        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)/draft', [
            'methods' => 'DELETE',
            'callback' => [__CLASS__, 'delete_draft'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/draft', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'save_server_draft'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)/resume', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'resume_draft'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        // Edit an existing listing — src/pages/AddListingPage.jsx reuses the
        // same wizard in "edit mode" (route /listings/:slug/edit) rather than
        // a separate form. POST rather than PUT/PATCH so PHP still populates
        // $_FILES for a replaced logo/cover/gallery photo the same way
        // submit() relies on — PUT requests don't get that multipart parsing
        // without extra plumbing WordPress doesn't do for us.
        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'update'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)/booking', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'set_booking_enabled'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)/booking', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'get_booking_settings'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)/media', [
            [
                'methods' => 'GET',
                'callback' => [__CLASS__, 'get_media'],
                'permission_callback' => [__CLASS__, 'check_auth'],
            ],
            [
                'methods' => 'POST',
                'callback' => [__CLASS__, 'update_media'],
                'permission_callback' => [__CLASS__, 'check_auth'],
            ],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/(?P<id>\d+)/tier', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'set_tier'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);
    }

    /**
     * Owner-initiated plan change from the account dashboard.
     *
     * update() deliberately never touches `tier`, because moving to Classified
     * is a paid action rather than a plain edit — but that left an existing
     * Free listing with no route to upgrade at all, short of deleting it and
     * starting the wizard again.
     *
     * An upgrade starts checkout while the existing listing retains its
     * visibility and current tier until the payment provider confirms.
     */
    public static function set_tier(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }

        return self::with_listing_plan_lock((int) $post->ID, static function () use ($request) {
            $post = self::owned_listing($request);
            if (is_wp_error($post)) {
                return $post;
            }
            $expiry = C767_Classified_Terms::expire_locked((int) $post->ID);
            if (is_wp_error($expiry)) {
                return $expiry;
            }
            if (self::is_incomplete_submission($post->ID) || self::listing_draft_stage($post) === 'details') {
                return C767_Draft_Sync::unavailable();
            }
            if (!in_array($post->post_status, ['publish', 'draft', 'pending', 'private'], true)) {
                return new WP_Error('c767_listing_unavailable', 'This listing cannot change plans.', ['status' => 409]);
            }

            $post_id = (int) $post->ID;
            $current_tier = get_post_meta($post_id, 'tier', true);
            $pending_upgrade = self::has_pending_classified_upgrade($post_id);
            $classified = $request->get_param('tier') === 'classified';
            if ($classified !== ($current_tier === 'Classified') && self::publication_pending($post_id)) {
                return new WP_Error('c767_publication_pending', 'Please wait for publication before changing plans.', ['status' => 409]);
            }
            if ($classified) {
                $payment_required = $current_tier !== 'Classified' || get_post_meta($post_id, 'payment_status', true) !== 'paid';
                if ($payment_required && !$pending_upgrade && ($current_tier !== 'Classified' || $post->post_status === 'publish')) {
                    if ($current_tier !== 'Classified') {
                        // Older downgrades could leave a previous purchase on an active Free listing.
                        // Start this upgrade with its own payment, not a receipt for an earlier plan.
                        self::clear_classified_checkout($post_id);
                        if (get_post_meta($post_id, 'payment_status', true) === 'paid'
                            && !update_post_meta($post_id, 'payment_status', 'n/a')) {
                            return new WP_Error('c767_upgrade_save_failed', 'The plan upgrade could not be started. Please try again.', ['status' => 500]);
                        }
                    }
                    if (!update_post_meta($post_id, self::CLASSIFIED_UPGRADE_META, 'pending')) {
                        return new WP_Error('c767_upgrade_save_failed', 'The plan upgrade could not be started. Please try again.', ['status' => 500]);
                    }
                }

                return rest_ensure_response([
                    'id' => $post_id,
                    'tier' => $current_tier === 'Classified' ? 'Classified' : 'Free',
                    'paymentRequired' => $payment_required,
                    'listingStatus' => $post->post_status,
                    'publicationPending' => self::publication_pending($post_id),
                ]);
            }

            if ($current_tier !== 'Free' || $pending_upgrade) {
                if ($current_tier !== 'Free' && !update_post_meta($post_id, 'tier', 'Free')) {
                    return new WP_Error('c767_downgrade_save_failed', 'The plan change could not be saved. Please try again.', ['status' => 500]);
                }
                update_post_meta($post_id, 'payment_status', 'n/a');
                delete_post_meta($post_id, self::CLASSIFIED_UPGRADE_META);
                self::clear_classified_checkout($post_id);
                if (!$pending_upgrade && self::is_ready_submission($post_id)) {
                    self::publish_completed_submission($post_id);
                }
            }

            return rest_ensure_response([
                'id' => $post_id, 'tier' => 'Free', 'paymentRequired' => false,
                'listingStatus' => get_post_status($post_id),
                'publicationPending' => self::publication_pending($post_id),
            ]);
        });
    }

    public static function clear_classified_checkout($id)
    {
        C767_Classified_Terms::retire($id);
        delete_post_meta($id, '_c767_stripe_payment_intent');
        delete_post_meta($id, '_c767_paypal_order_id');
        delete_post_meta($id, '_c767_classified_checkout');
    }

    /** Serialize checkout and plan changes for one listing, including both payment providers. */
    public static function with_listing_plan_lock($post_id, callable $callback)
    {
        return self::with_submission_lease('c767_listing_plan_lock_' . $post_id, static function () use ($post_id, $callback) {
            wp_cache_delete($post_id, 'posts');
            wp_cache_delete($post_id, 'post_meta');
            return $callback();
        });
    }

    public static function with_submission_lease($name, callable $callback)
    {
        global $wpdb;
        $lease = (time() + 120) . ':' . wp_generate_uuid4();
        $locked = $wpdb->query($wpdb->prepare(
            "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')",
            $name,
            $lease
        ));
        if ($locked === 0) {
            $previous = $wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", $name));
            if ($previous && (int) $previous < time()) {
                $locked = $wpdb->update($wpdb->options, ['option_value' => $lease], ['option_name' => $name, 'option_value' => $previous]);
            }
        }
        if ($locked !== 1) {
            if (strpos($name, 'c767_product_review_') === 0) {
                return new WP_Error('c767_review_busy', 'A review is being saved. Please wait a moment.', ['status' => 409]);
            }
            if (strpos($name, 'c767_listing_signup_') === 0) {
                return new WP_Error('c767_registration_in_progress', 'This account is being created. Please wait a moment.', ['status' => 409]);
            }
            return new WP_Error('c767_listing_plan_busy', 'This listing plan is being updated. Please try again.', ['status' => 409]);
        }

        try {
            return $callback();
        } finally {
            $wpdb->delete($wpdb->options, ['option_name' => $name, 'option_value' => $lease]);
        }
    }

    public static function has_pending_classified_upgrade($post_id)
    {
        return get_post_meta($post_id, self::CLASSIFIED_UPGRADE_META, true) === 'pending';
    }

    public static function is_ready_submission($post_id)
    {
        return get_post_meta($post_id, self::SUBMISSION_SETUP_META, true) === 'ready';
    }

    public static function is_legacy_submission($post_id)
    {
        return get_post_meta($post_id, self::SUBMISSION_SETUP_META, true) === '';
    }

    private static function owned_listing(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $post_id = (int) $request->get_param('id');
        $route = $request->get_url_params();
        if (isset($route['id']) && (int) $route['id'] !== $post_id) {
            return self::invalid_draft();
        }
        $post = get_post($post_id);
        if (!$post || $post->post_type !== 'listing') {
            return new WP_Error('c767_listing_not_found', 'Listing not found.', ['status' => 404]);
        }
        if ((int) $post->post_author !== (int) $user->ID) {
            return new WP_Error('c767_not_owner', 'This listing does not belong to you.', ['status' => 403]);
        }

        return $post;
    }

    public static function get_media(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        return is_wp_error($post) ? $post : self::listing_media_response($post->ID);
    }

    public static function listing_media_gallery($post_id)
    {
        $stored = get_post_meta($post_id, 'gallery', true);
        $items = is_array($stored) ? $stored : json_decode((string) $stored, true);
        $gallery = [];
        foreach ((array) $items as $item) {
            $url = esc_url_raw((string) ($item['url'] ?? $item['src'] ?? ''), ['http', 'https']);
            if ($url !== '') {
                $gallery[$url] = [
                    'url' => $url,
                    'alt' => sanitize_text_field((string) ($item['alt'] ?? '')),
                ];
            }
        }
        return array_values($gallery);
    }

    private static function listing_media_response($post_id)
    {
        $fit = self::sanitize_cover_fit(get_post_meta($post_id, 'cover_fit', true));
        $response = rest_ensure_response([
            'logo' => esc_url_raw((string) get_post_meta($post_id, 'logo', true)),
            'logoPosition' => self::sanitize_position(get_post_meta($post_id, 'logo_position', true)),
            'logoZoom' => (float) self::sanitize_zoom(get_post_meta($post_id, 'logo_zoom', true)),
            'coverPhoto' => esc_url_raw((string) get_the_post_thumbnail_url($post_id, 'large')),
            'coverPosition' => self::sanitize_position(get_post_meta($post_id, 'cover_position', true)),
            'coverZoom' => (float) self::sanitize_zoom(get_post_meta($post_id, 'cover_zoom', true)),
            'coverFit' => $fit === 'manual-cover' ? 'cover' : $fit,
            'gallery' => self::listing_media_gallery($post_id),
        ]);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    private static function media_gallery_conflict()
    {
        return new WP_Error('c767_media_gallery_changed', 'The gallery was updated elsewhere. Reload the listing photos before saving again.', ['status' => 409]);
    }

    private static function selected_listing_gallery(WP_REST_Request $request, array $gallery)
    {
        $base = $request->get_param('galleryBase');
        if ($base !== null) {
            $expected = is_string($base) ? json_decode($base) : null;
            if (!is_array($expected) || $expected !== array_values(array_filter($expected, 'is_string'))) {
                return new WP_Error('c767_invalid_media_gallery', 'The gallery selection could not be read.', ['status' => 400]);
            }
            if ($expected !== array_column($gallery, 'url')) {
                return self::media_gallery_conflict();
            }
        }

        $selection = $request->get_param('existingGallery');
        if ($selection === null) {
            return $gallery;
        }
        $items = is_string($selection) ? json_decode($selection) : null;
        if (!is_array($items)) {
            return new WP_Error('c767_invalid_media_gallery', 'The gallery selection could not be read.', ['status' => 400]);
        }

        $available = array_column($gallery, null, 'url');
        $selected = [];
        foreach ($items as $item) {
            $url = $item->url ?? null;
            if (!is_string($url) || !isset($available[$url])) {
                return self::media_gallery_conflict();
            }
            $selected[$url] = $available[$url];
        }
        return array_values($selected);
    }

    public static function listing_media_uploads(array $files)
    {
        $uploads = [];
        $max_size = (int) wp_max_upload_size();
        foreach (['logo', 'coverPhoto', 'gallery'] as $field) {
            if (!isset($files[$field])) {
                continue;
            }
            $raw = $files[$field];
            $batch = [$raw];
            if ($field === 'gallery' && is_array($raw['name'] ?? null)) {
                $batch = [];
                foreach ($raw['name'] as $index => $name) {
                    $batch[] = [
                        'name' => $name,
                        'type' => $raw['type'][$index] ?? '',
                        'tmp_name' => $raw['tmp_name'][$index] ?? '',
                        'error' => $raw['error'][$index] ?? UPLOAD_ERR_NO_FILE,
                        'size' => $raw['size'][$index] ?? 0,
                    ];
                }
            }
            foreach ($batch as $file) {
                $error = $file['error'] ?? null;
                if ($error === UPLOAD_ERR_NO_FILE) {
                    continue;
                }
                if (in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)
                    || (is_int($file['size'] ?? null) && $max_size > 0 && $file['size'] > $max_size)) {
                    return new WP_Error('c767_media_upload_too_large', 'One of the photos is too large. Resize it and try again.', ['status' => 413]);
                }
                if ($error !== UPLOAD_ERR_OK || !is_string($file['name'] ?? null)
                    || !is_string($file['tmp_name'] ?? null) || !is_uploaded_file($file['tmp_name'])) {
                    return new WP_Error('c767_media_upload_failed', 'One of the photos could not be uploaded. Choose the photo again and retry.', ['status' => 400]);
                }
                if ($field === 'coverPhoto') {
                    $valid = self::validate_cover_upload($file, 2 * MB_IN_BYTES);
                    if (is_wp_error($valid)) {
                        return $valid;
                    }
                } elseif (!wp_get_image_mime($file['tmp_name'])) {
                    return new WP_Error('c767_invalid_listing_photo', 'Choose a valid image for your profile or gallery.', ['status' => 400]);
                }
                $uploads[] = ['field' => $field, 'file' => $file];
            }
        }
        return $uploads;
    }

    public static function save_listing_media_meta($post_id, array $meta)
    {
        $written = [];
        foreach ($meta as $key => $value) {
            $original = get_post_meta($post_id, $key, true);
            $existed = metadata_exists('post', $post_id, $key);
            if (($value === null && !$existed) || ($value !== null && $original === $value)) {
                continue;
            }
            $success = $value === null
                ? delete_post_meta($post_id, $key, $original)
                : update_post_meta($post_id, $key, wp_slash($value), $original);
            if (!$success && !($value !== null && get_post_meta($post_id, $key, true) === $value)) {
                // Restore only fields which still contain this request's change.
                foreach (array_reverse($written, true) as $written_key => [$prior, $had_value, $stored]) {
                    if (get_post_meta($post_id, $written_key, true) !== ($stored ?? '')) {
                        continue;
                    }
                    if ($had_value) {
                        update_post_meta($post_id, $written_key, wp_slash($prior), $stored ?? '');
                    } else {
                        delete_post_meta($post_id, $written_key, $stored);
                    }
                }
                return new WP_Error('c767_listing_media_save_failed', 'The listing photos could not be saved. Reload and try again.', ['status' => 500]);
            }
            $written[$key] = [$original, $existed, $value];
        }
        return array_keys($written);
    }

    public static function update_media(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }
        $post_id = $post->ID;
        if (self::is_incomplete_submission($post_id) || in_array($post->post_status, ['draft', 'trash'], true)) {
            return C767_Draft_Sync::unavailable();
        }
        $remove_logo = rest_sanitize_boolean($request->get_param('removeLogo'));
        $remove_cover = rest_sanitize_boolean($request->get_param('removeCover'));
        $uploads = self::listing_media_uploads($request->get_file_params());
        if (is_wp_error($uploads)) {
            return $uploads;
        }
        $fields = array_column($uploads, 'field');
        if (($remove_logo && in_array('logo', $fields, true)) || ($remove_cover && in_array('coverPhoto', $fields, true))) {
            return new WP_Error('c767_conflicting_media_changes', 'Choose to remove or replace each photo.', ['status' => 400]);
        }

        $stored_gallery = self::listing_media_gallery($post_id);
        $gallery = self::selected_listing_gallery($request, $stored_gallery);
        if (is_wp_error($gallery)) {
            return $gallery;
        }
        $changes_gallery = $request->get_param('existingGallery') !== null || in_array('gallery', $fields, true);
        $meta = [];
        foreach ([
            'logoPosition' => ['logo_position', 'sanitize_position'],
            'logoZoom' => ['logo_zoom', 'sanitize_zoom'],
            'coverPosition' => ['cover_position', 'sanitize_position'],
            'coverZoom' => ['cover_zoom', 'sanitize_zoom'],
            'coverFit' => ['cover_fit', 'sanitize_cover_fit'],
        ] as $param => [$key, $sanitize]) {
            $value = $request->get_param($param);
            if (is_scalar($value)) {
                $meta[$key] = self::$sanitize($param === 'coverFit' && $value === 'cover' ? 'manual-cover' : $value);
            }
        }
        if (!$fields && !$meta && !$remove_logo && !$remove_cover && !$changes_gallery) {
            return new WP_Error('c767_no_media_changes', 'No photo changes reached the server. If you selected large files, resize them or upload fewer at a time.', ['status' => 400]);
        }

        $attachment_ids = [];
        $saved = false;
        try {
            $cover_id = 0;
            if ($uploads) {
                require_once ABSPATH . 'wp-admin/includes/image.php';
                require_once ABSPATH . 'wp-admin/includes/file.php';
                require_once ABSPATH . 'wp-admin/includes/media.php';
            }
            // Prepare every attachment before changing any listing references.
            foreach ($uploads as ['field' => $field, 'file' => $file]) {
                $attachment_id = media_handle_sideload($file, $post_id);
                if (is_wp_error($attachment_id)) {
                    return new WP_Error('c767_listing_media_processing_failed', 'One of the photos could not be saved. Try a different image.', ['status' => 400]);
                }
                $attachment_ids[] = $attachment_id;
                $url = esc_url_raw((string) wp_get_attachment_url($attachment_id));
                if ($url === '' || ($field === 'coverPhoto' && !wp_get_attachment_image($attachment_id, 'thumbnail'))) {
                    return new WP_Error('c767_listing_media_processing_failed', 'One of the photos could not be displayed. Try a different image.', ['status' => 400]);
                }
                if ($field === 'coverPhoto') {
                    $cover_id = $attachment_id;
                } elseif ($field === 'logo') {
                    $meta['logo'] = $url;
                } else {
                    $gallery[] = [
                        'url' => $url,
                        'alt' => sanitize_text_field(pathinfo($file['name'], PATHINFO_FILENAME)),
                    ];
                }
            }

            // Another editor may have saved while these uploads were processing.
            wp_cache_delete($post_id, 'post_meta');
            if ($changes_gallery && self::listing_media_gallery($post_id) !== $stored_gallery) {
                return self::media_gallery_conflict();
            }
            $old_logo = esc_url_raw((string) get_post_meta($post_id, 'logo', true));
            if ($remove_logo) {
                $meta['logo'] = null;
                $meta['logo_position'] = null;
                $meta['logo_zoom'] = null;
            }
            if ($remove_cover) {
                $meta['_thumbnail_id'] = null;
                $meta['cover_position'] = null;
                $meta['cover_zoom'] = null;
                $meta['cover_fit'] = null;
            } elseif ($cover_id) {
                $meta['_thumbnail_id'] = (string) $cover_id;
            }
            if ($changes_gallery && $gallery !== $stored_gallery) {
                $meta['gallery'] = wp_json_encode($gallery);
            }
            $changes = self::save_listing_media_meta($post_id, $meta);
            if (is_wp_error($changes)) {
                return $changes;
            }
            $saved = true;
            if ($remove_logo && $old_logo !== '' && delete_user_meta($post->post_author, 'c767_profile_photo_url', $old_logo)) {
                delete_user_meta($post->post_author, 'c767_profile_photo_position');
                delete_user_meta($post->post_author, 'c767_profile_photo_zoom');
            } elseif (array_intersect($changes, ['logo', 'logo_position', 'logo_zoom'])) {
                self::sync_user_profile_photo($post_id, $post->post_author);
            }
            return self::listing_media_response($post_id);
        } finally {
            if (!$saved && $attachment_ids) {
                $references = array_column(self::listing_media_gallery($post_id), 'url');
                $references[] = (string) get_post_meta($post_id, 'logo', true);
                $thumbnail_id = (int) get_post_thumbnail_id($post_id);
                foreach ($attachment_ids as $attachment_id) {
                    if ($attachment_id !== $thumbnail_id && !in_array(wp_get_attachment_url($attachment_id), $references, true)) {
                        wp_delete_attachment($attachment_id, true);
                    }
                }
            }
        }
    }

    public static function get_booking_settings(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }

        $payout = self::decrypt_payout_details(get_post_meta($post->ID, '_booking_payout_details', true));
        $booking_type = self::sanitize_booking_type(get_post_meta($post->ID, 'booking_type', true));
        $price_unit = self::sanitize_booking_price_unit(get_post_meta($post->ID, 'booking_price_unit', true), $booking_type);
        return rest_ensure_response([
            'id' => $post->ID,
            'bookingEnabled' => get_post_meta($post->ID, 'booking_enabled', true) === '1',
            'hideContactInfo' => get_post_meta($post->ID, 'hide_contact_info', true) === '1',
            // Owner-only contact values. Public listing REST responses redact
            // these when hide_contact_info is enabled.
            'phone' => (string) get_post_meta($post->ID, 'phone', true),
            'email' => (string) get_post_meta($post->ID, 'email', true),
            'website' => (string) get_post_meta($post->ID, 'website', true),
            'instagram' => (string) get_post_meta($post->ID, 'instagram', true),
            'facebook' => (string) get_post_meta($post->ID, 'facebook', true),
            'youtube' => (string) get_post_meta($post->ID, 'youtube', true),
            'twitter' => (string) get_post_meta($post->ID, 'twitter', true),
            'whatsapp' => (string) get_post_meta($post->ID, 'whatsapp', true),
            'bookingType' => $booking_type,
            'bookingPriceCents' => $price_unit === 'free' ? 0 : (int) get_post_meta($post->ID, 'booking_price_cents', true),
            'bookingRentalRateUnit' => self::sanitize_booking_rate_unit(
                get_post_meta($post->ID, 'booking_rate_unit', true),
                $booking_type
            ),
            'bookingRateRules' => $price_unit === 'free' ? [] : self::sanitize_booking_rate_rules(get_post_meta($post->ID, 'booking_rate_rules', true)),
            'bookingDurationMinutes' => (int) (get_post_meta($post->ID, 'booking_duration_minutes', true) ?: 30),
            'bookingMaxDurationMinutes' => (int) (get_post_meta($post->ID, 'booking_max_duration_minutes', true) ?: 120),
            'bookingPriceUnit' => $price_unit,
            // Owner-authenticated endpoint only. This value is deliberately
            // absent from public listing REST metadata.
            'bookingMeetingUrl' => (string) get_post_meta($post->ID, 'booking_meeting_url', true),
            'bookingMeetingInstructions' => (string) get_post_meta($post->ID, 'booking_meeting_instructions', true),
            'bookingPayoutMethod' => (string) get_post_meta($post->ID, '_booking_payout_method', true),
            'bookingPayoutAccountName' => (string) ($payout['accountName'] ?? ''),
            'bookingPayoutBankName' => (string) ($payout['bankName'] ?? ''),
            'bookingPayoutBankCountry' => (string) ($payout['bankCountry'] ?? ''),
            'bookingPayoutAccountNumber' => (string) ($payout['accountNumber'] ?? ''),
            'bookingPayoutRoutingNumber' => (string) ($payout['routingNumber'] ?? ''),
            'bookingPayoutSwiftCode' => (string) ($payout['swiftCode'] ?? ''),
            'bookingPayoutDigitalProvider' => (string) ($payout['digitalProvider'] ?? ''),
            'bookingPayoutDigitalAccount' => (string) ($payout['digitalAccount'] ?? ''),
        ]);
    }

    public static function set_booking_enabled(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }
        $id = (int) $post->ID;
        $complete = rest_sanitize_boolean($request->get_param('completeDraft'));
        if (!$complete) {
            if (self::is_incomplete_submission($id) || in_array($post->post_status, ['draft', 'trash'], true)) {
                return C767_Draft_Sync::unavailable();
            }
            $settings = self::store_booking_settings($id, $request);
            return is_wp_error($settings) ? $settings : self::private_draft_response($settings + [
                'listingStatus' => $post->post_status, 'slug' => $post->post_name,
            ]);
        }
        $client = get_post_meta($id, self::CLIENT_DRAFT_ID_META, true);
        $saved = C767_Draft_Sync::transaction(static function () use ($client, $id, $post, $request) {
            $row = $client ? C767_Draft_Sync::lock($post->post_author, $client) : null;
            if (is_wp_error($row)) {
                return $row;
            }
            $current = C767_Draft_Sync::owned_post($post->post_author, $id);
            if (is_wp_error($current)) {
                return $current;
            }
            if (self::listing_draft_stage($current) !== 'contact') {
                return C767_Draft_Sync::unavailable();
            }
            if ($row && ((int) $row->listing_id !== (int) $id || $row->state !== 'submitted' || $request->get_param('clientDraftId') !== $client
                || self::revision($request->get_param('baseRevision')) !== (int) $row->revision)) {
                return C767_Draft_Sync::unavailable();
            }
            $settings = self::store_booking_settings($id, $request);
            if (is_wp_error($settings)) {
                return $settings;
            }
            if (!self::mark_listing_ready($id)) {
                return C767_Draft_Sync::failure();
            }
            return $settings;
        });
        if (is_wp_error($saved)) {
            return $saved;
        }
        self::sync_user_profile_photo($id, (int) $post->post_author);
        $status = self::publish_completed_submission($id) ?? get_post_status($id);
        return self::private_draft_response($saved + [
            'listingStatus' => $status,
            'publicationPending' => self::publication_pending($id),
            'slug' => $status === 'publish' ? get_post_field('post_name', $id) : '',
        ]);
    }

    private static function store_booking_settings($post_id, WP_REST_Request $request)
    {
        $enabled = filter_var($request->get_param('enabled'), FILTER_VALIDATE_BOOLEAN);
        $booking_type = self::sanitize_booking_type($request->get_param('bookingType'));
        $rate_unit = self::sanitize_booking_rate_unit($request->get_param('bookingRentalRateUnit'), $booking_type);
        $price_unit = self::sanitize_booking_price_unit($request->get_param('bookingPriceUnit'), $booking_type);
        $free_appointment = $price_unit === 'free';
        $price_cents = $free_appointment ? 0 : max(0, min(10000000, (int) $request->get_param('bookingPriceCents')));
        $rate_rules = $free_appointment ? [] : self::sanitize_booking_rate_rules($request->get_param('bookingRateRules'));
        $has_paid_rate = $price_cents > 0;
        foreach ($rate_rules as $rule) {
            if ((int) $rule['priceCents'] > 0) {
                $has_paid_rate = true;
                break;
            }
        }
        // Paid booking profiles keep customers inside Connect767's secure
        // messaging and booking flows. Contact details remain stored for the
        // owner but are always hidden from the public profile while paid
        // bookings are active. Free/disabled bookings keep contact details
        // visible.
        $hide_contact_info = $enabled && $has_paid_rate;
        $requested_duration = $request->get_param('bookingDurationMinutes');
        $requested_max_duration = $request->get_param('bookingMaxDurationMinutes');
        if (in_array($booking_type, self::MEETING_BOOKING_TYPES, true)) {
            $duration = filter_var($requested_duration ?? 30, FILTER_VALIDATE_INT, [
                'options' => ['min_range' => 15, 'max_range' => 480],
            ]);
            if ($duration === false) {
                return new WP_Error('c767_bad_minimum_meeting_duration', 'Enter a minimum meeting length from 15 to 480 whole minutes.', ['status' => 400]);
            }
            $max_duration = filter_var($requested_max_duration ?? max($duration, 120), FILTER_VALIDATE_INT, [
                'options' => ['min_range' => $duration, 'max_range' => self::MAX_APPOINTMENT_DURATION_MINUTES],
            ]);
            if ($max_duration === false) {
                return new WP_Error(
                    'c767_bad_maximum_meeting_duration',
                    sprintf('Enter a maximum meeting length from %d to %d whole minutes.', $duration, self::MAX_APPOINTMENT_DURATION_MINUTES),
                    ['status' => 400]
                );
            }
        } else {
            $duration = max(15, min(480, (int) ($requested_duration ?: 30)));
            $max_duration = max($duration, min(480, (int) ($requested_max_duration ?: 120)));
        }
        $meeting_url_raw = trim((string) $request->get_param('bookingMeetingUrl'));
        $meeting_url = $meeting_url_raw === '' ? '' : esc_url_raw($meeting_url_raw, ['https']);
        if ($meeting_url_raw !== '' && $meeting_url === '') {
            return new WP_Error('c767_bad_meeting_url', 'Meeting link must be a valid HTTPS URL.', ['status' => 400]);
        }
        $meeting_instructions = sanitize_textarea_field((string) $request->get_param('bookingMeetingInstructions'));
        if (function_exists('mb_substr')) {
            $meeting_instructions = mb_substr($meeting_instructions, 0, 4000);
        } else {
            $meeting_instructions = substr($meeting_instructions, 0, 4000);
        }
        $payout = null;
        $requested_payout_method = sanitize_key((string) $request->get_param('bookingPayoutMethod'));
        // Free appointments do not need a destination, but previous paid bookings and the storefront can still use it.
        if (!$free_appointment || in_array($requested_payout_method, ['bank', 'digital'], true)) {
            $payout = self::sanitize_payout_details($request, $enabled && $has_paid_rate);
            if (is_wp_error($payout)) {
                return $payout;
            }
            $encrypted_payout = self::encrypt_payout_details($payout['details']);
            if (is_wp_error($encrypted_payout)) {
                return $encrypted_payout;
            }
        }

        C767_Draft_Sync::write_meta($post_id, 'booking_enabled', $enabled ? '1' : '0');
        C767_Draft_Sync::write_meta($post_id, 'hide_contact_info', $hide_contact_info ? '1' : '0');
        C767_Draft_Sync::write_meta($post_id, 'booking_type', $booking_type);
        C767_Draft_Sync::write_meta($post_id, 'booking_price_cents', $price_cents);
        C767_Draft_Sync::write_meta($post_id, 'booking_rate_unit', $rate_unit);
        C767_Draft_Sync::write_meta($post_id, 'booking_rate_rules', wp_json_encode($rate_rules));
        C767_Draft_Sync::write_meta($post_id, 'booking_duration_minutes', $duration);
        C767_Draft_Sync::write_meta($post_id, 'booking_max_duration_minutes', $max_duration);
        C767_Draft_Sync::write_meta($post_id, 'booking_price_unit', $price_unit);
        C767_Draft_Sync::write_meta($post_id, 'booking_meeting_url', $meeting_url);
        C767_Draft_Sync::write_meta($post_id, 'booking_meeting_instructions', $meeting_instructions);
        if ($payout !== null) {
            C767_Draft_Sync::write_meta($post_id, '_booking_payout_method', $payout['method']);
            C767_Draft_Sync::write_meta($post_id, '_booking_payout_details', $encrypted_payout);
        }
        $payout_method = $payout['method'] ?? (string) get_post_meta($post_id, '_booking_payout_method', true);

        return [
            'id' => $post_id,
            'bookingEnabled' => $enabled,
            'hideContactInfo' => $hide_contact_info,
            'bookingType' => $booking_type,
            'bookingPriceCents' => $price_cents,
            'bookingRentalRateUnit' => $rate_unit,
            'bookingRateRules' => $rate_rules,
            'bookingDurationMinutes' => $duration,
            'bookingMaxDurationMinutes' => $max_duration,
            'bookingPriceUnit' => $price_unit,
            'bookingMeetingUrl' => $meeting_url,
            'bookingMeetingInstructions' => $meeting_instructions,
            'bookingPayoutMethod' => $payout_method,
            'bookingPayoutConfigured' => $payout_method !== '',
        ];
    }

    public static function is_incomplete_submission($post_id)
    {
        return in_array(get_post_meta($post_id, self::SUBMISSION_SETUP_META, true), [
            'awaiting_listing_details', 'awaiting_booking_settings',
        ], true);
    }

    private static function mark_listing_ready($post_id)
    {
        $setup = get_post_meta($post_id, self::SUBMISSION_SETUP_META, true);
        if ($setup === 'awaiting_booking_settings') {
            update_post_meta($post_id, self::SUBMISSION_SETUP_META, 'ready', 'awaiting_booking_settings');
            $setup = get_post_meta($post_id, self::SUBMISSION_SETUP_META, true);
        }
        if ($setup === 'ready') {
            delete_post_meta($post_id, self::DRAFT_FORM_META);
            delete_post_meta($post_id, self::DRAFT_STEP_META);
            // The immutable draft key survives completion and prevents delayed creation retries.
        }
        return $setup === 'ready';
    }


    /**
     * Powers the account dashboard (src/pages/DashboardPage.jsx) — every
     * listing the current authenticated user has ever submitted, whatever
     * its status (pending/publish/draft), so they can see submissions
     * still awaiting review as well as live ones. Deliberately not the
     * public wp/v2/listing endpoint, which only returns published posts
     * and has no concept of "owned by me".
     */
    public static function mine(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $posts = get_posts([
            'post_type' => 'listing',
            'post_status' => ['publish', 'pending', 'draft'],
            'author' => $user->ID,
            'numberposts' => -1,
            'orderby' => 'date',
            'order' => 'DESC',
        ]);

        $results = array_map(function ($post) {
            $terms = get_the_terms($post->ID, 'listing_category');
            $category_names = $terms && !is_wp_error($terms)
                ? implode(', ', wp_list_pluck($terms, 'name'))
                : '';
            $industry_slug = (string) get_post_meta($post->ID, 'category_slug', true);
            if ($industry_slug === '' && $terms && !is_wp_error($terms)) {
                foreach ($terms as $term) {
                    if ((int) $term->parent > 0) {
                        $industry_slug = (string) $term->slug;
                        break;
                    }
                }
            }
            $legacy_featured_tier = get_post_meta($post->ID, 'tier', true) === 'Featured';
            $expired = C767_Classified_Terms::expired($post->ID);
            $expires = C767_Classified_Terms::expires_at($post->ID);
            $featured_until = (string) get_post_meta($post->ID, 'featured_until', true);
            $featured_active = $legacy_featured_tier || (
                get_post_meta($post->ID, 'featured', true) === '1'
                && ($featured_until === '' || $featured_until >= current_time('Y-m-d'))
            );

            $booking_type = self::sanitize_booking_type(get_post_meta($post->ID, 'booking_type', true));
            $price_unit = self::sanitize_booking_price_unit(get_post_meta($post->ID, 'booking_price_unit', true), $booking_type);
            return [
                'id' => $post->ID,
                'slug' => $post->post_name,
                'title' => $post->post_title,
                'status' => $post->post_status,
                'clientDraftId' => get_post_meta($post->ID, self::CLIENT_DRAFT_ID_META, true) ?: null,
                'draftStage' => self::listing_draft_stage($post),
                'publicationPending' => self::publication_pending($post->ID),
                'draftStep' => max(1, min(4, (int) get_post_meta($post->ID, self::DRAFT_STEP_META, true))),
                'bookingProfileShareable' => $post->post_status === 'publish'
                    && (string) $post->post_password === '' && (string) $post->post_name !== '',
                'logo' => esc_url_raw((string) get_post_meta($post->ID, 'logo', true)),
                'coverPhoto' => esc_url_raw((string) get_the_post_thumbnail_url($post->ID, 'large')),
                'category' => $category_names,
                // Owner data is the authoritative edit source. Returning the
                // exact saved child slug prevents Edit Profile from falling
                // back to an empty Industry selector when public REST embeds
                // are cached or omit taxonomy parent data.
                'industrySlug' => sanitize_key($industry_slug),
                'tier' => $legacy_featured_tier || $expired ? 'Free' : (get_post_meta($post->ID, 'tier', true) ?: 'Free'),
                'classifiedExpiresAt' => $expires && !$expired && get_post_meta($post->ID, 'payment_status', true) === 'paid'
                    ? gmdate('c', $expires) : null,
                'featured' => $featured_active,
                'featuredUntil' => $featured_until,
                'paymentStatus' => $expired ? 'n/a' : (get_post_meta($post->ID, 'payment_status', true) ?: 'n/a'),
                'location' => get_post_meta($post->ID, 'location_display', true) ?: '',
                'rating' => get_post_meta($post->ID, 'rating', true) ?: '0',
                'reviewCount' => get_post_meta($post->ID, 'review_count', true) ?: '0',
                'bookingEnabled' => get_post_meta($post->ID, 'booking_enabled', true) === '1',
                // Owner-only listing data is the canonical source for this
                // setting. The public WordPress response can omit the field
                // when ACF is active, which made the edit form appear to
                // forget a storefront selection that was actually saved.
                'sellProducts' => get_post_meta($post->ID, 'sell_products', true) === '1',
                'bookingType' => $booking_type,
                'bookingPriceCents' => $price_unit === 'free' ? 0 : (int) get_post_meta($post->ID, 'booking_price_cents', true),
                'bookingRentalRateUnit' => self::sanitize_booking_rate_unit(
                    get_post_meta($post->ID, 'booking_rate_unit', true),
                    $booking_type
                ),
                'bookingDurationMinutes' => (int) (get_post_meta($post->ID, 'booking_duration_minutes', true) ?: 30),
                'bookingMaxDurationMinutes' => (int) (get_post_meta($post->ID, 'booking_max_duration_minutes', true) ?: 120),
                'bookingPriceUnit' => $price_unit,
                'payoutConfigured' => in_array((string) get_post_meta($post->ID, '_booking_payout_method', true), ['bank', 'digital'], true),
                'storefrontConfigured' => (string) get_post_meta($post->ID, 'storefront_headline', true) !== '' || (string) get_post_meta($post->ID, 'storefront_cover_url', true) !== '',
                'stripeConnectEnabled' => (bool) get_option('connect767_stripe_connect_enabled', false) && preg_match('/^acct_[A-Za-z0-9]+$/', (string) get_post_meta($post->ID, '_stripe_connect_account_id', true)),
                'storefrontProductCount' => (int) get_post_meta($post->ID, 'storefront_product_count', true),
                'submittedAt' => $post->post_date,
                'viewUrl' => $post->post_status === 'publish' ? get_permalink($post->ID) : null,
            ];
        }, $posts);

        return self::private_draft_response($results);
    }

    private static function listing_draft_stage($post)
    {
        if ($post->post_password !== '' || !in_array($post->post_status, ['draft', 'pending'], true)) {
            return '';
        }
        $setup = get_post_meta($post->ID, self::SUBMISSION_SETUP_META, true);
        if ($setup === 'finished') {
            return '';
        }
        if ($setup === 'awaiting_listing_details') {
            return 'details';
        }
        if ($setup === 'awaiting_booking_settings') {
            return 'contact';
        }
        if ($post->post_status === 'pending' && $setup !== 'ready') {
            return '';
        }
        if (get_post_meta($post->ID, 'tier', true) === 'Classified'
            && get_post_meta($post->ID, 'payment_status', true) !== 'paid') {
            return 'payment';
        }
        return $setup === '' ? 'details' : '';
    }

    private static function sanitize_server_draft_form($raw)
    {
        $text_fields = [
            'businessName', 'category', 'priceTier', 'tags', 'amenities', 'location', 'locationArea', 'locationCountry',
            'phone', 'whatsapp', 'education', 'degreeType', 'experienceLevel',
            'yearsExperience', 'logoPosition', 'coverPosition', 'coverFit',
            'instagram', 'facebook', 'youtube', 'twitter',
            'bookingType', 'bookingRentalRateUnit', 'bookingPriceUnit',
            'bookingDurationMinutes', 'bookingMaxDurationMinutes', 'bookingPrice',
        ];
        // Preserve partial email and URL input here. The submission path handles completed values.
        $text_fields[] = 'website';
        $text_fields[] = 'email';
        $boolean_fields = ['sellProducts', 'bookingEnabled'];
        $clean = [];
        foreach ($text_fields as $key) {
            if (array_key_exists($key, $raw)) {
                $clean[$key] = sanitize_text_field((string) $raw[$key]);
            }
        }
        foreach ($boolean_fields as $key) {
            if (array_key_exists($key, $raw)) {
                $clean[$key] = rest_sanitize_boolean($raw[$key]);
            }
        }
        if (array_key_exists('description', $raw)) {
            $clean['description'] = sanitize_textarea_field((string) $raw['description']);
        }
        if (array_key_exists('tier', $raw)) {
            $clean['tier'] = in_array($raw['tier'], ['free', 'classified'], true) ? $raw['tier'] : '';
        }
        foreach (['logoZoom', 'coverZoom'] as $key) {
            if (array_key_exists($key, $raw)) {
                $clean[$key] = self::sanitize_zoom($raw[$key]);
            }
        }
        if (isset($raw['bookingRateRules']) && is_array($raw['bookingRateRules'])) {
            $clean['bookingRateRules'] = self::sanitize_booking_rate_rules($raw['bookingRateRules']);
        }
        return $clean;
    }

    public static function check_auth(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        return is_wp_error($user) ? $user : true;
    }

    /**
     * The logo/cover crop anchor is a closed set — the full 3x3 grid
     * PositionPicker in AddListingPage.jsx offers (top/bottom crossed with
     * left/right, plus the pure center/top/bottom/left/right edges).
     * Whitelisted rather than sanitize_text_field so a bad/missing value
     * always falls back to a sane default instead of saving something the
     * frontend's cssObjectPosition() won't recognize.
     */
    /**
     * Crop anchor for a logo or cover photo.
     *
     * Accepts a free-form "37% 62%" pair from the drag-to-reposition editor,
     * as well as the nine keyword anchors that editor replaced — listings
     * saved before the change keep working untouched, so there's no migration
     * and nothing already published shifts position.
     *
     * Percentages are clamped to 0-100 rather than merely pattern-matched, so
     * a hand-crafted API call can't push an image entirely out of its frame.
     */
    public static function sanitize_position($value)
    {
        $raw = trim((string) $value);

        if (preg_match('/^(-?\d{1,3}(?:\.\d+)?)%\s+(-?\d{1,3}(?:\.\d+)?)%$/', $raw, $m)) {
            $x = max(0, min(100, (float) $m[1]));
            $y = max(0, min(100, (float) $m[2]));
            return sprintf('%d%% %d%%', round($x), round($y));
        }

        $keyword = sanitize_key($raw);
        $allowed = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'];
        return in_array($keyword, $allowed, true) ? $keyword : 'center';
    }

    /** Clamped to ZOOM_MIN/ZOOM_MAX in src/lib/imagePosition.js — mirrored here so a direct API call can't save an unreasonable value. */
    public static function sanitize_zoom($value)
    {
        $zoom = (float) $value;
        if ($zoom < 1) {
            $zoom = 1;
        } elseif ($zoom > 2.5) {
            $zoom = 2.5;
        }
        return (string) $zoom;
    }

    /** Preserve Smart/Fit and distinguish new manual crops from legacy cover values. */
    public static function sanitize_cover_fit($value)
    {
        $fit = sanitize_key((string) $value);
        return in_array($fit, ['smart', 'contain', 'manual-cover'], true) ? $fit : 'smart';
    }

    /**
     * Reject a cover upload before creating/updating the listing when PHP or
     * WordPress cannot accept it. Previously an oversized file arrived with
     * an empty tmp_name, handle_uploads() skipped it, and the API still
     * reported a successful listing — leaving the owner with no cover photo.
     */
    private static function validate_cover_upload($file = null, $limit = null)
    {
        $file = $file ?? $_FILES['coverPhoto'] ?? null;
        if ($file === null) {
            return true;
        }

        $error = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($error === UPLOAD_ERR_NO_FILE) {
            return true;
        }
        if (in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            return new WP_Error(
                'c767_cover_too_large',
                'The cover photo is too large. The maximum upload size is 2 MB. Compress or resize the image, then try again.',
                ['status' => 413]
            );
        }
        if ($error !== UPLOAD_ERR_OK) {
            return new WP_Error(
                'c767_cover_upload_failed',
                'The cover photo could not be uploaded. Check the image and try a different JPG, PNG, WebP, or GIF file.',
                ['status' => 400]
            );
        }

        $max_size = (int) wp_max_upload_size();
        if ($limit !== null) {
            $max_size = $max_size > 0 ? min($max_size, $limit) : $limit;
        }
        if ($max_size > 0 && (int) ($file['size'] ?? 0) > $max_size) {
            return new WP_Error(
                'c767_cover_too_large',
                sprintf(
                    'The cover photo is too large. The maximum upload size is %s. Compress or resize the image, then try again.',
                    size_format($max_size)
                ),
                ['status' => 413]
            );
        }

        require_once ABSPATH . 'wp-admin/includes/file.php';
        $checked = wp_check_filetype_and_ext(
            (string) ($file['tmp_name'] ?? ''),
            sanitize_file_name((string) ($file['name'] ?? ''))
        );
        $allowed_types = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (empty($checked['type']) || !in_array($checked['type'], $allowed_types, true)) {
            return new WP_Error(
                'c767_cover_invalid_type',
                'This cover photo cannot be displayed. Choose a valid JPG, PNG, WebP, or GIF image.',
                ['status' => 400]
            );
        }

        return true;
    }

    /**
     * Per-listing (not per-account) — a Classified owner running several
     * businesses can show different credentials on each one. Used to live
     * on the owner's user account (set at signup) instead; moved here so
     * it's editable per listing in AddListingPage.jsx's wizard. Fixed
     * dropdown, not free text — same list the wizard's Education <Select>
     * renders. Whitelisted server-side the same way sanitize_position()
     * whitelists the crop grid — never trust whatever string the client sent.
     */
    private static function sanitize_education($value)
    {
        $choices = [
            'High School Diploma',
            'Associate Degree',
            "Bachelor's Degree",
            "Master's Degree",
            'Engineering Management',
            'PhD',
            'Post Graduate',
            'Professional Certificate',
            'Other',
        ];
        $value = (string) $value;
        return in_array($value, $choices, true) ? $value : '';
    }

    /** Same whitelist idea as sanitize_education() — a closed set of year ranges. */
    private static function sanitize_experience_level($value)
    {
        $choices = ['0-5 years', '5-10 years', '10-15 years', '15-20 years', '20+ years'];
        $value = (string) $value;
        return in_array($value, $choices, true) ? $value : '';
    }

    /**
     * Exact years of experience, as a plain integer.
     *
     * Sits alongside experience_level (a coarse range used by the directory's
     * filters) rather than replacing it: the profile shows the precise figure
     * — "12 years experience" — while the filter still buckets people into
     * 5-year bands. Clamped at 80 so a typo can't render a 500-year career;
     * empty string rather than 0 when unset, so "no answer" and "fresh out of
     * school" stay distinguishable.
     */
    private static function sanitize_years_experience($value)
    {
        if ($value === null || $value === '') {
            return '';
        }
        $years = (int) $value;
        if ($years < 0) {
            $years = 0;
        }
        if ($years > 80) {
            $years = 80;
        }
        return (string) $years;
    }

    private static function has_two_description_sentences($description)
    {
        // Keep the boundaries and title abbreviations aligned with listingDescription.js.
        preg_match_all('~[.!?…]+["\'”’»)\]}]*(?=[\s\p{Z}]|$)|[。！？]+[」』”’）]*~u', $description, $matches, PREG_OFFSET_CAPTURE);
        $count = 0;
        $start = 0;
        foreach ($matches[0] ?? [] as [$ending, $offset]) {
            $sentence = substr($description, $start, $offset - $start);
            $next = $offset + strlen($ending);
            if ($ending === '.' && $next < strlen($description)
                && preg_match('~\b(?:mr|mrs|ms|dr|prof|sr|jr|e\.g|i\.e|[a-z])$~i', $sentence)) {
                continue;
            }
            if (preg_match('~\p{L}~u', $sentence) && ++$count === 2) {
                return true;
            }
            $start = $next;
        }
        return false;
    }

    /** Validate every field marked required in AddListingPage. */
    private static function required_listing_values(WP_REST_Request $request, $require_two_sentences = false)
    {
        $raw_years_experience = trim((string) $request->get_param('yearsExperience'));
        $values = [
            'business_name' => trim(sanitize_text_field((string) $request->get_param('businessName'))),
            'category' => sanitize_key((string) $request->get_param('category')),
            'price_tier' => sanitize_text_field((string) $request->get_param('priceTier')),
            'description' => trim(sanitize_textarea_field((string) $request->get_param('description'))),
            'years_experience' => self::sanitize_years_experience($request->get_param('yearsExperience')),
            'location' => trim(sanitize_text_field((string) $request->get_param('location'))),
            'email' => sanitize_email((string) $request->get_param('email')),
        ];
        $labels = [
            'business_name' => 'Listing name',
            'category' => 'Industry',
            'price_tier' => 'Price tier',
            'description' => 'Description of Goods or Services offered',
            'years_experience' => 'Years of experience',
            'location' => 'Location',
            'email' => 'Email',
        ];
        foreach ($labels as $key => $label) {
            if ($values[$key] === '') {
                return new WP_Error('c767_missing_required_field', $label . ' is required.', ['status' => 400]);
            }
        }
        if ($require_two_sentences && !self::has_two_description_sentences($values['description'])) {
            return new WP_Error(
                'c767_description_requires_sentences',
                'Write at least two complete sentences.',
                ['status' => 400]
            );
        }
        if (!preg_match('/^\d+$/', $raw_years_experience) || (int) $raw_years_experience > 80) {
            return new WP_Error('c767_invalid_years_experience', 'Years of experience must be a whole number from 0 to 80.', ['status' => 400]);
        }
        if (!in_array($values['price_tier'], ['$', '$$', '$$$'], true)) {
            return new WP_Error('c767_invalid_price_tier', 'Choose a valid price tier.', ['status' => 400]);
        }
        if (!is_email($values['email'])) {
            return new WP_Error('c767_invalid_email', 'Enter a valid email address.', ['status' => 400]);
        }
        if (self::sanitize_education($request->get_param('education')) !== ''
            && trim(sanitize_text_field((string) $request->get_param('degreeType'))) === '') {
            return new WP_Error('c767_missing_degree_type', 'Enter a Degree Type when you select a degree level.', ['status' => 400]);
        }
        if (!self::resolve_category_term($values['category'])) {
            return new WP_Error('c767_invalid_category', 'Choose a valid industry from the listing form.', ['status' => 400]);
        }
        $location_parts = array_values(array_filter(
            array_map('trim', explode(',', $values['location'])),
            static function ($part) {
                return $part !== '';
            }
        ));
        if (count($location_parts) < 2) {
            return new WP_Error(
                'c767_incomplete_location',
                'Enter a city, state or parish and a country.',
                ['status' => 400]
            );
        }
        $location_city = $location_parts[0];
        $location_country = $location_parts[count($location_parts) - 1];
        $location_region = count($location_parts) > 2
            ? implode(', ', array_slice($location_parts, 1, -1))
            : $location_city;
        foreach ([$location_city, $location_country] as $location_part) {
            if (mb_strlen($location_part) < 2 || !preg_match('/[\p{L}]/u', $location_part)) {
                return new WP_Error(
                    'c767_incomplete_location',
                    'Enter a valid city, state or parish and a country.',
                    ['status' => 400]
                );
            }
        }
        $values['location_city'] = $location_city;
        $values['location_region'] = $location_region;
        $values['location_country'] = $location_country;
        return $values;
    }

    public static function submit(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        // A client that reached the legacy create URL after losing connectivity
        // must acquire the same identity as /draft, never create a second listing.
        if ($request->has_param('clientDraftId')) {
            $key = self::draft_key($request->get_param('clientDraftId'));
            if (!$key || self::revision($request->get_param('baseRevision')) !== 0) {
                return self::invalid_draft();
            }
            $result = C767_Draft_Sync::transaction(static function () use ($user, $key, $request) {
                $row = C767_Draft_Sync::lock($user->ID, $key);
                if (is_wp_error($row)) {
                    return $row;
                }
                if ($row->listing_id || $row->state !== 'open') {
                    return C767_Draft_Sync::unavailable();
                }
                $id = self::create_listing_draft($request, $user->ID);
                if (is_wp_error($id)) {
                    return $id;
                }
                C767_Draft_Sync::forget_cache($id);
                C767_Draft_Sync::put_meta($id, self::CLIENT_DRAFT_ID_META, $key);
                $booking = self::inline_booking($id, $request);
                if (is_wp_error($booking)) {
                    return $booking;
                }
                $saved = C767_Draft_Sync::advance($row, $id, 'submitted');
                return is_wp_error($saved) ? $saved : [
                    'id' => $id, 'revision' => $row->revision, 'clientDraftId' => $key, 'bookingSaved' => true,
                ];
            });
            return self::after_submission($result);
        }
        // Older clients catch any /draft error and call this route. Without a
        // key there is no safe way to distinguish a retry from another listing.
        return new WP_Error('c767_draft_key_required', 'Refresh the listing editor and resume your draft before submitting.', ['status' => 428]);
    }

    public static function submit_and_register(WP_REST_Request $request)
    {
        $limited = C767_REST_Auth::limit_registration_attempt();
        if (is_wp_error($limited)) {
            return $limited;
        }
        if (!in_array($request->get_param('registrationAgreed'), [true, 1, '1'], true)) {
            return new WP_Error('c767_registration_agreement_required', 'Accept the Terms and Privacy Policy before submitting your listing.', ['status' => 400]);
        }
        if (!in_array($request->get_param('tier'), ['free', 'classified'], true)) {
            return new WP_Error('c767_listing_plan_required', 'Choose a listing plan before submitting.', ['status' => 400]);
        }
        $email = $request->get_param('registrationEmail');
        if (!is_string($email) || ($request->has_param('clientDraftId') && !self::draft_key($request->get_param('clientDraftId')))) {
            return self::invalid_draft();
        }
        // Serialize competing submissions before checking for an existing user and staging uploads.
        $lease = 'c767_listing_signup_' . hash_hmac('sha256', strtolower(sanitize_email(trim($email))), wp_salt('auth'));
        return self::with_submission_lease($lease, static function () use ($request) {
            return self::register_listing($request);
        });
    }

    private static function register_listing($request)
    {
        $account = C767_REST_Auth::validate_registration(
            $request->get_param('registrationName'),
            $request->get_param('registrationEmail'),
            $request->get_param('registrationPassword')
        );
        if (is_wp_error($account)) {
            return $account;
        }
        $booking = json_decode((string) $request->get_param('bookingSettings'), true);
        if (!is_array($booking) || !array_key_exists('enabled', $booking)) {
            return new WP_Error('c767_booking_settings_required', 'Complete your listing settings before submitting.', ['status' => 400]);
        }
        $booking_request = new WP_REST_Request('POST');
        $booking_request->set_body_params($booking);
        $client = self::draft_key($request->get_param('clientDraftId'));
        $created_user = null;
        // Keep registration deferred until details, uploads and booking settings
        // validate. Commit the user, bound post and terminal key together. WordPress
        // still takes its existing registration lease shared with /auth/register.
        $created = C767_Draft_Sync::transaction(static function () use ($request, $account, $booking_request, $client, &$created_user) {
            $post_id = self::create_listing_draft($request, 0);
            if (is_wp_error($post_id)) {
                return $post_id;
            }
            $settings = self::store_booking_settings($post_id, $booking_request);
            if (is_wp_error($settings)) {
                return $settings;
            }
            $user_id = C767_REST_Auth::insert_registration_user($account, 'business');
            if (is_wp_error($user_id)) {
                return $user_id;
            }
            $created_user = get_userdata($user_id);
            $attached = wp_update_post(['ID' => $post_id, 'post_author' => $user_id], true);
            if (is_wp_error($attached) || !$attached || !self::mark_listing_ready($post_id)) {
                return C767_Draft_Sync::failure();
            }
            if ($client) {
                $row = C767_Draft_Sync::lock($user_id, $client);
                if (is_wp_error($row) || $row->listing_id || $row->state !== 'open') {
                    return C767_Draft_Sync::unavailable();
                }
                C767_Draft_Sync::put_meta($post_id, self::CLIENT_DRAFT_ID_META, $client);
                $result = C767_Draft_Sync::advance($row, $post_id, 'submitted');
                if (is_wp_error($result)) {
                    return $result;
                }
            }
            return [$user_id, $post_id];
        });
        if ($created_user) {
            clean_user_cache($created_user);
        }
        if (is_wp_error($created)) {
            return $created;
        }
        [$user_id, $post_id] = $created;
        self::sync_user_profile_photo($post_id, $user_id);
        $status = self::publish_completed_submission($post_id) ?? get_post_status($post_id);
        return self::private_draft_response(array_merge([
            'id' => $post_id,
            'status' => $status,
            'publicationPending' => self::publication_pending($post_id),
            'slug' => $status === 'publish' ? get_post_field('post_name', $post_id) : '',
        ], C767_REST_Auth::registration_session($user_id, 'business')));
    }

    // Called only inside a transaction, including for deferred guest signup.
    private static function create_listing_draft(WP_REST_Request $request, $author_id)
    {
        $cover_validation = self::validate_cover_upload();
        if (is_wp_error($cover_validation)) {
            return $cover_validation;
        }

        $required = self::required_listing_values($request, true);
        if (is_wp_error($required)) {
            return $required;
        }
        $business_name = $required['business_name'];
        $category = $required['category'];
        $location = $required['location'];
        $years_experience = $required['years_experience'];

        $tier = $request->get_param('tier') === 'classified' ? 'Classified' : 'Free';
        $post_id = wp_insert_post(wp_slash([
            'post_type' => 'listing',
            'post_status' => 'draft',
            'post_title' => $business_name,
            'post_content' => $required['description'],
            'post_author' => $author_id,
            'meta_input' => [self::SUBMISSION_SETUP_META => 'awaiting_listing_details'],
        ]), true);

        if (is_wp_error($post_id) || !$post_id) {
            return new WP_Error('c767_submit_failed', 'Could not create this listing.', ['status' => 400]);
        }
        C767_Draft_Sync::forget_cache($post_id);

        $category_result = self::assign_category($post_id, $category);
        if (is_wp_error($category_result)) {
            return $category_result;
        }

        $meta = [
            'tier' => $tier,
            // Classified used to be recorded as a fully-formed paid tier
            // the instant the wizard submitted it, with nothing ever
            // checking whether a charge actually happened —
            // C767_Stripe_Listing_Checkout::confirm_payment() is the only
            // place this ever flips to 'paid'. Review Listings surfaces
            // this so an admin can see an unpaid Classified submission
            // before approving it. 'n/a' for Free listings, which were
            // never meant to be billed.
            'payment_status' => $tier === 'Classified' ? 'unpaid' : 'n/a',
            'sell_products' => filter_var($request->get_param('sellProducts'), FILTER_VALIDATE_BOOLEAN) ? '1' : '0',
            'price_tier' => $required['price_tier'],
            'description' => $required['description'],
            'location_display' => $location,
            'location_city' => $required['location_city'],
            'location_region' => $required['location_region'],
            'location_country' => $required['location_country'],
            'phone' => sanitize_text_field((string) $request->get_param('phone')),
            'email' => $required['email'],
            'website' => esc_url_raw((string) $request->get_param('website')),
            'instagram' => esc_url_raw((string) $request->get_param('instagram')),
            'facebook' => esc_url_raw((string) $request->get_param('facebook')),
            'youtube' => esc_url_raw((string) $request->get_param('youtube')),
            'twitter' => esc_url_raw((string) $request->get_param('twitter')),
            // Not a URL — src/components/ListingProfile.jsx builds the wa.me
            // link itself from a plain phone number, same as the `phone`
            // field, so this is sanitized the same way `phone` is rather
            // than with esc_url_raw().
            'whatsapp' => sanitize_text_field((string) $request->get_param('whatsapp')),
            'logo_position' => self::sanitize_position($request->get_param('logoPosition')),
            'logo_zoom' => self::sanitize_zoom($request->get_param('logoZoom') ?: 1),
            'cover_position' => self::sanitize_position($request->get_param('coverPosition')),
            'cover_zoom' => self::sanitize_zoom($request->get_param('coverZoom') ?: 1),
            'cover_fit' => self::sanitize_cover_fit($request->get_param('coverFit')),
            'education' => self::sanitize_education($request->get_param('education')),
            'degree_type' => sanitize_text_field((string) $request->get_param('degreeType')),
            'experience_level' => self::sanitize_experience_level($request->get_param('experienceLevel')),
            'years_experience' => $years_experience,
            'years_experience_as_of_year' => $years_experience === '' ? '' : (int) gmdate('Y'),
            'verified' => '0',
            'featured' => '0',
            'rating' => '0',
            'review_count' => '0',
        ];
        foreach ($meta as $key => $value) {
            C767_Draft_Sync::write_meta($post_id, $key, $value);
        }

        $tags = array_filter(array_map('trim', explode(',', (string) $request->get_param('tags'))));
        if ($tags) {
            C767_Draft_Sync::write_meta($post_id, 'tags', wp_json_encode(array_values($tags)));
        }

        $amenities = array_filter(array_map('trim', explode(',', (string) $request->get_param('amenities'))));
        C767_Draft_Sync::write_meta($post_id, 'amenities', wp_json_encode(array_values($amenities)));

        $upload_result = C767_Listing_Draft_Media::save($post_id, $request);
        if (is_wp_error($upload_result)) {
            return $upload_result;
        }

        C767_Draft_Sync::write_meta($post_id, self::SUBMISSION_SETUP_META, 'awaiting_booking_settings');

        return $post_id;
    }

    /** Only a fully configured, unmoderated new listing can go live automatically. */
    private static function publication_snapshot($post)
    {
        if (!$post || $post->post_type !== 'listing' || $post->post_status !== 'draft'
            || (int) $post->post_author < 1 || $post->post_password !== ''
            || !self::is_ready_submission($post->ID)
            || get_post_meta($post->ID, self::CLASSIFIED_UPGRADE_META, true) !== '') {
            return '';
        }
        $tier = get_post_meta($post->ID, 'tier', true);
        if ($tier !== 'Free' && !($tier === 'Classified' && get_post_meta($post->ID, 'payment_status', true) === 'paid')) {
            return '';
        }
        // Bind a retry to the exact submission. Never enqueue content or customer data.
        return hash('sha256', serialize([(int) $post->post_author, $post->post_modified_gmt, $post->post_title, $post->post_content, $tier]));
    }

    public static function publication_pending($post_id)
    {
        $retry = get_post_meta($post_id, self::PUBLICATION_RETRY_META, true);
        return !empty($retry['token']) && !empty($retry['snapshot'])
            && $retry['snapshot'] === self::publication_snapshot(get_post($post_id))
            && (wp_next_scheduled(self::PUBLICATION_RETRY_HOOK, [(int) $post_id, $retry['token']])
                || wp_next_scheduled(self::PUBLICATION_RETRY_HOOK, [(int) $post_id, $retry['token'], true]));
    }

    /** Single-use tokens prevent old or duplicate WP-Cron deliveries consuming another retry. */
    private static function queue_publication_retry($post_id, $snapshot, $attempt)
    {
        $delay = self::PUBLICATION_RETRY_DELAYS[$attempt] ?? 0;
        if (!$delay) {
            return false;
        }
        $retry = [
            'token' => wp_generate_uuid4(),
            'snapshot' => $snapshot,
            'attempt' => $attempt + 1,
        ];
        if (!update_post_meta($post_id, self::PUBLICATION_RETRY_META, $retry)) {
            return false;
        }
        if (wp_schedule_single_event(time() + $delay, self::PUBLICATION_RETRY_HOOK, [$post_id, $retry['token']]) === true) {
            return true;
        }
        delete_post_meta($post_id, self::PUBLICATION_RETRY_META, $retry);
        return false;
    }

    public static function retry_publication($post_id, $token, $deferred = false)
    {
        $post_id = (int) $post_id;
        if (!$post_id || !$token) {
            return;
        }
        // A checkout or tier change may have started since this event was queued.
        $result = self::with_listing_plan_lock($post_id, static function () use ($post_id, $token) {
            return self::attempt_publication($post_id, $token);
        });
        if (is_wp_error($result) && !$deferred) {
            // Both leases expire after 120s. Allow one extra delivery for lock contention.
            $retry = get_post_meta($post_id, self::PUBLICATION_RETRY_META, true);
            if (($retry['token'] ?? '') === $token) {
                wp_schedule_single_event(time() + 125, self::PUBLICATION_RETRY_HOOK, [$post_id, $token, true]);
            }
        }
    }

    /** Returns null for existing listings handled by the legacy payment flow. */
    public static function publish_completed_submission($post_id)
    {
        $setup = get_post_meta($post_id, self::SUBMISSION_SETUP_META, true);
        if ($setup === '' || $setup === 'finished') {
            return null;
        }
        if ($setup !== 'ready') {
            return get_post_status($post_id);
        }
        $result = self::attempt_publication((int) $post_id, '');
        return is_wp_error($result) ? get_post_status($post_id) : $result;
    }

    private static function attempt_publication($post_id, $token)
    {
        // Reclaim abandoned locks, including the previous non-expiring option value "1".
        return self::with_submission_lease('c767_listing_publication_' . $post_id, static function () use ($post_id, $token) {
            wp_cache_delete($post_id, 'posts');
            wp_cache_delete($post_id, 'post_meta');
            $post = get_post($post_id);
            $status = $post ? $post->post_status : false;
            $retry = get_post_meta($post_id, self::PUBLICATION_RETRY_META, true);
            if ($token !== '' && ($retry['token'] ?? '') !== $token) {
                return $status;
            }
            $snapshot = self::publication_snapshot($post);
            if (!$snapshot || ($token !== '' && $retry['snapshot'] !== $snapshot)) {
                if ($token !== '') {
                    delete_post_meta($post_id, self::PUBLICATION_RETRY_META, $retry);
                }
                return $status;
            }
            if ($token === '' && self::publication_pending($post_id)) {
                return $status;
            }

            $tier = get_post_meta($post_id, 'tier', true);
            $published = wp_update_post(['ID' => $post_id, 'post_status' => 'publish'], true);
            $status = get_post_status($post_id);
            if ($status === 'draft' && self::publication_snapshot(get_post($post_id)) === $snapshot) {
                // Retry a failed write, never override a moderation filter or a later edit.
                if ((is_wp_error($published) || !$published)
                    && self::queue_publication_retry($post_id, $snapshot, (int) ($retry['attempt'] ?? 0))) {
                    return $status;
                }
                wp_update_post(['ID' => $post_id, 'post_status' => 'pending'], true);
                $status = get_post_status($post_id);
                error_log('Connect767 listing ' . $post_id . ' needs manual publication review.');
            }
            if ($retry) {
                delete_post_meta($post_id, self::PUBLICATION_RETRY_META, $retry);
            }
            if (in_array($status, ['publish', 'pending'], true)
                && update_post_meta($post_id, self::SUBMISSION_SETUP_META, 'finished', 'ready')) {
                do_action('c767_listing_submitted', $post_id, (int) $post->post_author, $tier);
            }
            return $status;
        });
    }

    /**
     * Edit an existing listing — same fields as submit() above, minus tier
     * (upgrading/downgrading a plan goes through the paid Classified flow,
     * not a plain edit, so `tier`/`payment_status` are deliberately never
     * touched here) and minus post status (an edit doesn't send an already-
     * live listing back through moderation).
     */
    public static function update(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }
        $id = (int) $post->ID;
        if (!rest_sanitize_boolean($request->get_param('completeDraft'))) {
            if (self::is_incomplete_submission($id) || $post->post_status === 'trash'
                || ($post->post_status === 'draft' && self::listing_draft_stage($post))) {
                return C767_Draft_Sync::unavailable();
            }
            return self::write_listing($request);
        }

        // An old submission interrupted between details and booking has no key.
        // It may continue to booking, but cannot write the details a second time.
        if (self::listing_draft_stage($post) === 'contact' && !get_post_meta($id, self::CLIENT_DRAFT_ID_META, true)) {
            return self::private_draft_response(['id' => $id, 'status' => $post->post_status, 'stage' => 'contact']);
        }
        $result = self::locked_details($request, static function ($current, $row) use ($request, $id) {
            $tier = $request->get_param('tier');
            if (!$tier) {
                $tier = self::snapshot($current, $row)['form']['tier'];
            }
            if (!in_array($tier, ['free', 'classified'], true)) {
                return self::invalid_draft();
            }
            $updated = self::write_listing($request, true);
            if (is_wp_error($updated)) {
                return $updated;
            }
            C767_Draft_Sync::put_meta($id, 'tier', $tier === 'classified' ? 'Classified' : 'Free');
            C767_Draft_Sync::put_meta($id, 'payment_status', $tier === 'classified' ? 'unpaid' : 'n/a');
            C767_Draft_Sync::put_meta($id, self::SUBMISSION_SETUP_META, 'awaiting_booking_settings');
            $inline = $request->has_param('bookingSettings');
            if ($inline) {
                $booking = self::inline_booking($id, $request);
                if (is_wp_error($booking)) {
                    return $booking;
                }
            }
            $saved = C767_Draft_Sync::advance($row, $id, 'submitted');
            if (is_wp_error($saved)) {
                return $saved;
            }
            return ['id' => $id, 'status' => $current->post_status, 'revision' => $row->revision,
                'clientDraftId' => $row->client_id, 'bookingSaved' => $inline];
        });
        return self::after_submission($result);
    }

    private static function inline_booking($id, $request)
    {
        $settings = $request->get_param('bookingSettings');
        if (is_string($settings)) {
            $settings = json_decode($settings, true);
        }
        if (!is_array($settings) || !isset($settings['enabled']) || !rest_is_boolean($settings['enabled'])) {
            return self::invalid_draft();
        }
        $booking = new WP_REST_Request('POST');
        $booking->set_body_params($settings);
        $result = self::store_booking_settings($id, $booking);
        if (is_wp_error($result)) {
            return $result;
        }
        return self::mark_listing_ready($id) ? true : C767_Draft_Sync::failure();
    }

    // Payment providers, publication and notification hooks must only see committed details.
    private static function after_submission($result)
    {
        if (is_wp_error($result)) {
            return $result;
        }
        if ($result['bookingSaved']) {
            $id = $result['id'];
            self::sync_user_profile_photo($id, (int) get_post_field('post_author', $id));
            $result['status'] = self::publish_completed_submission($id) ?? get_post_status($id);
            $result['publicationPending'] = self::publication_pending($id);
            $result['slug'] = $result['status'] === 'publish' ? get_post_field('post_name', $id) : '';
        }
        return self::private_draft_response($result);
    }

    private static function write_listing(WP_REST_Request $request, $finalizing = false)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $cover_validation = self::validate_cover_upload();
        if (is_wp_error($cover_validation)) {
            return $cover_validation;
        }

        $post_id = (int) $request->get_param('id');
        $post = get_post($post_id);
        if (!$post || $post->post_type !== 'listing') {
            return new WP_Error('c767_listing_not_found', 'Listing not found.', ['status' => 404]);
        }
        if ((int) $post->post_author !== (int) $user->ID) {
            return new WP_Error('c767_not_owner', 'This listing does not belong to you.', ['status' => 403]);
        }

        $required = self::required_listing_values($request, $finalizing);
        if (is_wp_error($required)) {
            return $required;
        }
        $business_name = $required['business_name'];
        $category = $required['category'];
        $location = $required['location'];
        $years_experience = $required['years_experience'];

        $updated = wp_update_post(wp_slash([
            'ID' => $post_id,
            'post_title' => $business_name,
            'post_content' => $required['description'],
        ]), true);
        if (is_wp_error($updated) || !$updated) {
            return new WP_Error('c767_listing_update_failed', 'The listing details could not be saved. Please try again.', ['status' => 500]);
        }

        $category_result = self::assign_category($post_id, $category);
        if (is_wp_error($category_result)) {
            return $category_result;
        }
        $meta = [
            'price_tier' => $required['price_tier'],
            'sell_products' => filter_var($request->get_param('sellProducts'), FILTER_VALIDATE_BOOLEAN) ? '1' : '0',
            'description' => $required['description'],
            'location_display' => $location,
            'location_city' => $required['location_city'],
            'location_region' => $required['location_region'],
            'location_country' => $required['location_country'],
            'phone' => sanitize_text_field((string) $request->get_param('phone')),
            'email' => $required['email'],
            'website' => esc_url_raw((string) $request->get_param('website')),
            'instagram' => esc_url_raw((string) $request->get_param('instagram')),
            'facebook' => esc_url_raw((string) $request->get_param('facebook')),
            'youtube' => esc_url_raw((string) $request->get_param('youtube')),
            'twitter' => esc_url_raw((string) $request->get_param('twitter')),
            'whatsapp' => sanitize_text_field((string) $request->get_param('whatsapp')),
            'education' => self::sanitize_education($request->get_param('education')),
            'degree_type' => sanitize_text_field((string) $request->get_param('degreeType')),
            'experience_level' => self::sanitize_experience_level($request->get_param('experienceLevel')),
            'years_experience' => $years_experience,
            'years_experience_as_of_year' => $years_experience === '' ? '' : (int) gmdate('Y'),
        ];
        if (!$finalizing) {
            $meta += [
                'logo_position' => self::sanitize_position($request->get_param('logoPosition')),
                'logo_zoom' => self::sanitize_zoom($request->get_param('logoZoom') ?: 1),
                'cover_position' => self::sanitize_position($request->get_param('coverPosition')),
                'cover_zoom' => self::sanitize_zoom($request->get_param('coverZoom') ?: 1),
                'cover_fit' => self::sanitize_cover_fit($request->get_param('coverFit')),
            ];
        }
        foreach ($meta as $key => $value) {
            if ($finalizing) {
                C767_Draft_Sync::put_meta($post_id, $key, $value);
            } else {
                update_post_meta($post_id, $key, $value);
            }
        }

        $tags = array_filter(array_map('trim', explode(',', (string) $request->get_param('tags'))));
        C767_Draft_Sync::write_meta($post_id, 'tags', wp_json_encode(array_values($tags)));

        $amenities = array_filter(array_map('trim', explode(',', (string) $request->get_param('amenities'))));
        C767_Draft_Sync::write_meta($post_id, 'amenities', wp_json_encode(array_values($amenities)));

        $upload_result = $finalizing
            ? C767_Listing_Draft_Media::save($post_id, $request)
            : self::handle_uploads($post_id, $request);
        if (is_wp_error($upload_result)) {
            return $upload_result;
        }
        if (!$finalizing) {
            self::sync_user_profile_photo($post_id, $user->ID);
        }

        return rest_ensure_response([
            'id' => $post_id,
            'status' => $post->post_status,
            'message' => 'Your listing was updated.',
        ]);
    }

    /**
     * Real file uploads into the WordPress Media Library — not just a URL
     * string. `logo` and `coverPhoto` are single files; `gallery` accepts
     * multiple (the frontend appends each one under the same `gallery[]`
     * field name, which PHP collects into a normal multi-file $_FILES
     * array). The cover photo also becomes the post's featured image, so
     * it's picked up automatically by the same `featuredImage(wp)` logic
     * the frontend's mappers.js already uses for every other listing.
     *
     * `existingGallery` (used by update() when editing) is a JSON array of
     * `{url, alt}` objects for gallery photos the owner already had and
     * didn't remove — merged ahead of any newly-uploaded files so editing a
     * listing can't silently wipe out gallery photos the owner never
     * touched, and so removing one in the UI actually removes it here too.
     */
    private static function handle_uploads($post_id, WP_REST_Request $request, $submitting = false)
    {
        $existing_gallery_raw = $request->get_param('existingGallery');
        $existing_gallery = null;
        if ($existing_gallery_raw !== null && $existing_gallery_raw !== '') {
            $decoded = json_decode((string) $existing_gallery_raw, true);
            $existing_gallery = is_array($decoded) ? array_map(function ($item) {
                return [
                    'url' => esc_url_raw((string) ($item['url'] ?? '')),
                    'alt' => sanitize_text_field((string) ($item['alt'] ?? '')),
                ];
            }, $decoded) : [];
        }

        if (empty($_FILES)) {
            if ($existing_gallery !== null) {
                update_post_meta($post_id, 'gallery', wp_json_encode($existing_gallery));
            }
            return true;
        }

        require_once ABSPATH . 'wp-admin/includes/image.php';
        require_once ABSPATH . 'wp-admin/includes/file.php';
        require_once ABSPATH . 'wp-admin/includes/media.php';

        if ($submitting && !in_array($_FILES['logo']['error'] ?? UPLOAD_ERR_NO_FILE, [UPLOAD_ERR_OK, UPLOAD_ERR_NO_FILE], true)) {
            return new WP_Error('c767_logo_processing_failed', 'The profile photo could not be uploaded. Choose the photo again and retry.', ['status' => 400]);
        }
        if (!empty($_FILES['logo']['tmp_name'])) {
            $logo_id = media_handle_upload('logo', $post_id);
            if ($submitting && is_wp_error($logo_id)) {
                return new WP_Error('c767_logo_processing_failed', 'The profile photo could not be saved. Choose a different photo and retry.', ['status' => 400]);
            }
            if (!is_wp_error($logo_id)) {
                update_post_meta($post_id, 'logo', wp_get_attachment_url($logo_id));
            }
        }

        if (!empty($_FILES['coverPhoto']['tmp_name'])) {
            $cover_id = media_handle_upload('coverPhoto', $post_id);
            if (is_wp_error($cover_id)) {
                return new WP_Error(
                    'c767_cover_processing_failed',
                    'WordPress could not process this cover photo: ' . $cover_id->get_error_message() . ' Please resize it or choose a different image.',
                    ['status' => 400]
                );
            }
            if (!set_post_thumbnail($post_id, $cover_id) && $submitting) {
                return new WP_Error('c767_cover_processing_failed', 'The cover photo could not be saved. Choose a different photo and retry.', ['status' => 400]);
            }
        }

        $gallery = $existing_gallery ?? [];
        if (!empty($_FILES['gallery']) && is_array($_FILES['gallery']['name'])) {
            $count = count($_FILES['gallery']['name']);
            for ($i = 0; $i < $count; $i++) {
                if ($_FILES['gallery']['error'][$i] !== UPLOAD_ERR_OK) {
                    if ($submitting && $_FILES['gallery']['error'][$i] !== UPLOAD_ERR_NO_FILE) {
                        return new WP_Error('c767_gallery_processing_failed', 'A gallery photo could not be uploaded. Choose the photo again and retry.', ['status' => 400]);
                    }
                    continue;
                }
                $single_file = [
                    'name' => $_FILES['gallery']['name'][$i],
                    'type' => $_FILES['gallery']['type'][$i],
                    'tmp_name' => $_FILES['gallery']['tmp_name'][$i],
                    'error' => $_FILES['gallery']['error'][$i],
                    'size' => $_FILES['gallery']['size'][$i],
                ];
                $attachment_id = media_handle_sideload($single_file, $post_id);
                if ($submitting && is_wp_error($attachment_id)) {
                    return new WP_Error('c767_gallery_processing_failed', 'A gallery photo could not be saved. Choose a different photo and retry.', ['status' => 400]);
                }
                if (!is_wp_error($attachment_id)) {
                    $gallery[] = [
                        'url' => wp_get_attachment_url($attachment_id),
                        'alt' => sanitize_text_field(pathinfo($single_file['name'], PATHINFO_FILENAME)),
                    ];
                }
            }
        }
        if ($gallery || $existing_gallery !== null) {
            update_post_meta($post_id, 'gallery', wp_json_encode($gallery));
        }
        return true;
    }

    /**
     * Keep the signed-in account avatar synchronized with the listing form's
     * Profile Photo. The user meta gives auth responses a stable, inexpensive
     * source, while C767_REST_Auth also has a legacy-listing fallback for
     * accounts created before these fields existed.
     */
    private static function sync_user_profile_photo($post_id, $user_id)
    {
        $logo = esc_url_raw((string) get_post_meta($post_id, 'logo', true));
        if ($logo === '') {
            return;
        }

        update_user_meta($user_id, 'c767_profile_photo_url', $logo);
        update_user_meta(
            $user_id,
            'c767_profile_photo_position',
            self::sanitize_position(get_post_meta($post_id, 'logo_position', true))
        );
        update_user_meta(
            $user_id,
            'c767_profile_photo_zoom',
            self::sanitize_zoom(get_post_meta($post_id, 'logo_zoom', true) ?: 1)
        );
    }
}
