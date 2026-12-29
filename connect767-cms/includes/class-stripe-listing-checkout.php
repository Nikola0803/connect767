<?php
/**
 * Real embedded Stripe payment for the Classified listing tier ($40/yr).
 * Same pattern as class-stripe-checkout.php's Shop checkout (a Stripe
 * PaymentIntent created server-side, confirmed server-side by asking
 * Stripe directly rather than trusting the browser's own claim), just
 * charging against a `listing` post's own tier instead of a WooCommerce
 * cart.
 *
 * This didn't exist before: C767_REST_Listings::submit() already stored
 * `tier => Classified` in post meta the moment a business owner picked
 * that tier in the wizard, with nothing checking whether they'd actually
 * paid — the frontend's own payment step (AddListingPage.jsx) had no
 * matching backend route to call, so every Classified submission silently
 * fell back to "we'll follow up about billing" and went out unpaid. This
 * closes that gap: submissions now carry a real `payment_status` (see
 * C767_REST_Listings::submit()), and `Classified` only reaches
 * `payment_status => paid` once Stripe itself confirms the charge here.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_Stripe_Listing_Checkout
{
    const NAMESPACE_ = 'connect767/v1';
    const CLASSIFIED_PRICE_CENTS = 4000; // $40.00/yr
    private const CHECKOUT_META = '_c767_classified_checkout';

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/listings/payment-intent', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'create_intent'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/payment-confirm', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'confirm_payment'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/paypal-order', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'create_paypal_order'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);

        register_rest_route(self::NAMESPACE_, '/listings/paypal-capture', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'capture_paypal_order'],
            'permission_callback' => [__CLASS__, 'check_auth'],
        ]);
    }

    public static function check_auth(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        return is_wp_error($user) ? $user : true;
    }

    private static function get_owned_classified_listing($listing_id, $user_id)
    {
        $post = get_post($listing_id);
        if (!$post || $post->post_type !== 'listing' || $post->post_status === 'trash') {
            return new WP_Error('c767_listing_not_found', 'Listing not found.', ['status' => 404]);
        }
        if ((int) $post->post_author !== (int) $user_id) {
            return new WP_Error('c767_not_owner', 'This listing does not belong to you.', ['status' => 403]);
        }
        if (get_post_meta($listing_id, 'tier', true) !== 'Classified' && !C767_REST_Listings::has_pending_classified_upgrade($listing_id)) {
            return new WP_Error('c767_not_classified', 'This listing is not a Classified submission.', ['status' => 400]);
        }
        if (C767_REST_Listings::is_incomplete_submission($listing_id)) {
            return new WP_Error('c767_listing_setup_incomplete', 'Complete and submit the listing before paying for Classified.', ['status' => 409]);
        }
        return $post;
    }

    private static function with_checkout(WP_REST_Request $request, callable $action, $paid_response = true)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }

        $listing_id = (int) $request->get_param('listingId');
        $listing = self::get_owned_classified_listing($listing_id, $user->ID);
        if (is_wp_error($listing)) {
            return $listing;
        }

        return C767_REST_Listings::with_listing_plan_lock($listing_id, static function () use ($listing_id, $user, $action, $paid_response) {
            $listing = self::get_owned_classified_listing($listing_id, $user->ID);
            if (is_wp_error($listing)) {
                return $listing;
            }
            if (C767_Classified_Terms::expired($listing_id)) {
                $expiry = C767_Classified_Terms::expire_locked($listing_id);
                return is_wp_error($expiry) ? $expiry : new WP_Error('c767_classified_expired',
                    'The Classified term has ended. Choose Classified under Manage Plan to renew.', ['status' => 409]);
            }
            // A verified term may already exist if a later tier/status write failed.
            // Resolve it before starting checkout on either provider.
            $paid = get_post_meta($listing_id, 'tier', true) === 'Classified'
                && get_post_meta($listing_id, 'payment_status', true) === 'paid';
            if ($paid || C767_Classified_Terms::expires_at($listing_id) > time()) {
                if (!$paid_response) {
                    if (!$paid) {
                        $recovered = self::complete_payment($listing);
                        if (is_wp_error($recovered)) {
                            return $recovered;
                        }
                    }
                    return new WP_Error('c767_classified_already_paid', 'Classified is already paid. Refresh your listing to see the active plan.', ['status' => 409]);
                }
                return self::complete_payment($listing);
            }
            return $action($listing);
        });
    }

    public static function create_intent(WP_REST_Request $request)
    {
        return self::with_checkout($request, [__CLASS__, 'start_stripe']);
    }

    private static function unresolved_checkout()
    {
        return new WP_Error('c767_listing_checkout_unresolved',
            'We could not verify the earlier checkout. Contact support before trying again.', ['status' => 409]);
    }

    /**
     * Under the plan lock, persist the provider request ID before the network
     * call. A timeout or failed local session write must reuse both that ID
     * and the original parameters. Each provider has its own pending attempt.
     */
    private static function checkout_attempt($listing_id, $provider, $previous)
    {
        $stored = get_post_meta($listing_id, self::CHECKOUT_META, true);
        $pending = $stored === '' ? [] : $stored;
        if (!is_array($pending)) {
            return self::unresolved_checkout();
        }
        if (array_key_exists($provider, $pending)) {
            $attempt = $pending[$provider];
            if (!is_array($attempt) || !is_string($attempt['key'] ?? null) || !wp_is_uuid($attempt['key'], 4)
                || !is_int($attempt['started'] ?? null) || !is_string($attempt['previous'] ?? null)) {
                return self::unresolved_checkout();
            }
            if ($attempt['previous'] === $previous) {
                // Do not replay an unknown outcome after provider key expiry.
                // Leave a margin for transport time and server clock drift.
                $window = ($provider === 'stripe' ? 24 : 6) * HOUR_IN_SECONDS;
                $age = time() - $attempt['started'];
                return $age < 0 || $age >= $window - 5 * MINUTE_IN_SECONDS ? self::unresolved_checkout() : $attempt;
            }
            // A persisted session replaced the old pointer before cleanup.
            // Its verified terminal status now permits a fresh attempt.
            if (!$previous) {
                return self::unresolved_checkout();
            }
        }
        $attempt = ['key' => wp_generate_uuid4(), 'started' => time(), 'previous' => $previous];
        if ($provider === 'stripe') {
            $attempt['email'] = get_post_meta($listing_id, 'email', true) ?: null;
        }
        $pending[$provider] = $attempt;
        $saved = $stored === ''
            ? add_post_meta($listing_id, self::CHECKOUT_META, $pending, true)
            : update_post_meta($listing_id, self::CHECKOUT_META, $pending, $stored);
        if (!$saved) {
            return new WP_Error('c767_listing_payment_save_failed', 'Checkout could not be started. Please try again.', ['status' => 500]);
        }
        return $attempt + ['new' => true];
    }

    private static function clear_attempt($listing_id, $provider, $attempt)
    {
        $stored = get_post_meta($listing_id, self::CHECKOUT_META, true);
        if (($stored[$provider]['key'] ?? '') !== $attempt['key']) {
            return;
        }
        $pending = $stored;
        unset($pending[$provider]);
        if ($pending) {
            update_post_meta($listing_id, self::CHECKOUT_META, $pending, $stored);
        } else {
            delete_post_meta($listing_id, self::CHECKOUT_META, $stored);
        }
    }

    private static function start_stripe($listing)
    {
        $listing_id = (int) $listing->ID;
        $intent_id = get_post_meta($listing_id, '_c767_stripe_payment_intent', true);
        if ($intent_id) {
            $intent = self::verify_stripe_intent($listing_id, $intent_id);
            if (is_wp_error($intent)) {
                return $intent;
            }
            if ($intent['status'] === 'succeeded') {
                return self::complete_stripe_payment($listing, $intent);
            }
            if (in_array($intent['status'], ['requires_payment_method', 'requires_confirmation', 'requires_action'], true)) {
                return self::stripe_client_response($listing_id, $intent);
            }
            if ($intent['status'] !== 'canceled') {
                return rest_ensure_response(['status' => $intent['status'], 'listingId' => $listing_id]);
            }
        }

        $attempt = self::checkout_attempt($listing_id, 'stripe', $intent_id);
        if (is_wp_error($attempt)) {
            return $attempt;
        }
        $intent = C767_Stripe_Checkout::stripe_request('/payment_intents', [
            'amount' => self::CLASSIFIED_PRICE_CENTS,
            'currency' => 'usd',
            'metadata' => ['listing_id' => $listing_id, 'purpose' => 'classified_listing'],
            'receipt_email' => $attempt['email'] ?? null,
            'payment_method_types' => ['card'],
        ], $attempt['key']);
        if (is_wp_error($intent)) {
            if (!empty($attempt['new']) && $intent->get_error_code() === 'c767_stripe_not_configured') {
                self::clear_attempt($listing_id, 'stripe', $attempt);
            }
            return $intent;
        }
        if (empty($intent['id']) || empty($intent['client_secret'])
            || !update_post_meta($listing_id, '_c767_stripe_payment_intent', $intent['id'])) {
            return new WP_Error('c767_listing_payment_save_failed', 'Card checkout could not be linked to your listing. Please try again.', ['status' => 500]);
        }
        self::clear_attempt($listing_id, 'stripe', $attempt);
        return self::stripe_client_response($listing_id, $intent);
    }

    private static function stripe_client_response($listing_id, $intent)
    {
        if (empty($intent['client_secret'])) {
            return new WP_Error('c767_listing_payment_unavailable', 'Card checkout is unavailable. Please try again.', ['status' => 502]);
        }
        return rest_ensure_response(['listingId' => $listing_id, 'clientSecret' => $intent['client_secret']]);
    }

    public static function confirm_payment(WP_REST_Request $request)
    {
        return self::with_checkout($request, static function ($listing) {
            $listing_id = (int) $listing->ID;
            $intent_id = get_post_meta($listing_id, '_c767_stripe_payment_intent', true);
            if (!$intent_id) {
                return new WP_Error('c767_no_payment_intent', 'This listing has no associated payment.', ['status' => 400]);
            }
            $intent = self::verify_stripe_intent($listing_id, $intent_id);
            if (is_wp_error($intent)) {
                return $intent;
            }
            if ($intent['status'] === 'succeeded') {
                return self::complete_stripe_payment($listing, $intent);
            }
            return rest_ensure_response(['status' => $intent['status'], 'listingId' => $listing_id]);
        });
    }

    private static function verify_stripe_intent($listing_id, $intent_id)
    {
        $intent = C767_Stripe_Checkout::stripe_get('/payment_intents/' . $intent_id);
        if (is_wp_error($intent)) {
            return $intent;
        }
        if (($intent['id'] ?? '') !== $intent_id
            || (string) ($intent['metadata']['listing_id'] ?? '') !== (string) $listing_id
            || ($intent['metadata']['purpose'] ?? '') !== 'classified_listing'
            || ($intent['currency'] ?? '') !== 'usd'
            || (int) ($intent['amount'] ?? 0) !== self::CLASSIFIED_PRICE_CENTS
            || empty($intent['status'])
            || ($intent['status'] === 'succeeded' && (int) ($intent['amount_received'] ?? 0) !== self::CLASSIFIED_PRICE_CENTS)) {
            return self::invalid_payment();
        }
        return $intent;
    }

    private static function complete_stripe_payment($listing, $intent)
    {
        // The intent identifies the checkout, while the charge identifies the transaction.
        $charge = $intent['latest_charge'] ?? '';
        if (is_array($charge)) {
            $charge = $charge['id'] ?? '';
        }
        return self::complete_payment($listing, 'stripe', $intent['id'],
            is_string($charge) && $charge !== '' ? $charge : $intent['id']);
    }

    public static function create_paypal_order(WP_REST_Request $request)
    {
        return self::with_checkout($request, [__CLASS__, 'start_paypal'], false);
    }

    private static function start_paypal($listing)
    {
        $listing_id = (int) $listing->ID;
        $token = C767_PayPal_Checkout::access_token();
        if (is_wp_error($token)) {
            return $token;
        }

        $existing_id = get_post_meta($listing_id, '_c767_paypal_order_id', true);
        if ($existing_id) {
            $order = C767_PayPal_Checkout::paypal_request('GET', '/v2/checkout/orders/' . $existing_id, $token);
            if (is_wp_error($order)) {
                return $order;
            }
            if (($order['status'] ?? '') === 'COMPLETED') {
                $result = self::verify_paypal_capture($listing, $existing_id, $order);
                if (is_wp_error($result)) {
                    return $result;
                }
                if ($result->get_data()['status'] === 'paid') {
                    return new WP_Error('c767_classified_already_paid', 'Classified is already paid. Refresh your listing to see the active plan.', ['status' => 409]);
                }
                if (!in_array($result->get_data()['status'], ['declined', 'failed'], true)) {
                    return new WP_Error('c767_classified_payment_pending', 'PayPal is still processing this listing payment. Please try again later.', ['status' => 409]);
                }
            } elseif (($order['status'] ?? '') !== 'VOIDED') {
                return rest_ensure_response(['listingId' => $listing_id, 'paypalOrderId' => $existing_id]);
            }
        }

        $attempt = self::checkout_attempt($listing_id, 'paypal', $existing_id);
        if (is_wp_error($attempt)) {
            return $attempt;
        }
        $order = C767_PayPal_Checkout::paypal_request('POST', '/v2/checkout/orders', $token, [
            'intent' => 'CAPTURE',
            'purchase_units' => [[
                'reference_id' => (string) $listing_id,
                'amount' => [
                    'currency_code' => 'USD',
                    'value' => number_format(self::CLASSIFIED_PRICE_CENTS / 100, 2, '.', ''),
                ],
            ]],
        ], ['PayPal-Request-Id' => $attempt['key']]);
        if (is_wp_error($order)) {
            return $order;
        }
        if (empty($order['id']) || !update_post_meta($listing_id, '_c767_paypal_order_id', $order['id'])) {
            return new WP_Error('c767_listing_payment_save_failed', 'PayPal checkout could not be linked to your listing. Please try again.', ['status' => 500]);
        }
        self::clear_attempt($listing_id, 'paypal', $attempt);
        return rest_ensure_response(['listingId' => $listing_id, 'paypalOrderId' => $order['id']]);
    }

    public static function capture_paypal_order(WP_REST_Request $request)
    {
        return self::with_checkout($request, static function ($listing) {
            $listing_id = (int) $listing->ID;
            $order_id = get_post_meta($listing_id, '_c767_paypal_order_id', true);
            if (!$order_id) {
                return new WP_Error('c767_no_paypal_order', 'This listing has no associated PayPal order.', ['status' => 400]);
            }
            $token = C767_PayPal_Checkout::access_token();
            if (is_wp_error($token)) {
                return $token;
            }

            $endpoint = '/v2/checkout/orders/' . $order_id;
            $capture = C767_PayPal_Checkout::paypal_request('POST', $endpoint . '/capture', $token, null, [
                'PayPal-Request-Id' => md5('c767-classified-capture:' . $order_id),
                'Prefer' => 'return=representation',
            ]);
            // A lost response or a previously captured PayPal order can be reconciled
            // from the existing order. The capture always uses the same request ID.
            if (is_wp_error($capture) || (($capture['status'] ?? '') === 'COMPLETED' && empty($capture['purchase_units']))) {
                $order = C767_PayPal_Checkout::paypal_request('GET', $endpoint, $token);
                if (is_wp_error($order)) {
                    return is_wp_error($capture) ? $capture : $order;
                }
                $capture = $order;
            }
            return self::verify_paypal_capture($listing, $order_id, $capture);
        });
    }

    private static function verify_paypal_capture($listing, $order_id, $order)
    {
        $listing_id = (int) $listing->ID;
        if (($order['id'] ?? '') !== $order_id) {
            return self::invalid_payment();
        }
        $status = strtolower($order['status'] ?? 'unknown');
        if ($status === 'completed') {
            $unit = $order['purchase_units'][0] ?? [];
            $capture = $unit['payments']['captures'][0] ?? [];
            if ((string) ($unit['reference_id'] ?? '') !== (string) $listing_id
                || !is_string($capture['id'] ?? null) || $capture['id'] === '') {
                return self::invalid_payment();
            }
            $status = strtolower($capture['status'] ?? 'unknown');
            if ($status === 'completed') {
                $amount = $capture['amount']['value'] ?? '';
                if (($capture['amount']['currency_code'] ?? '') !== 'USD'
                    || !preg_match('/^\d+(\.\d{1,2})?$/D', $amount)
                    || (int) round((float) $amount * 100) !== self::CLASSIFIED_PRICE_CENTS) {
                    return self::invalid_payment();
                }
                return self::complete_payment($listing, 'paypal', $order_id, $capture['id']);
            }
        }
        return rest_ensure_response(['status' => $status, 'listingId' => $listing_id]);
    }

    private static function invalid_payment()
    {
        return new WP_Error('c767_classified_payment_mismatch', 'The payment could not be verified for this listing.', ['status' => 409]);
    }

    private static function complete_payment($listing, $provider = '', $receipt = '', $transaction_id = '')
    {
        $listing_id = (int) $listing->ID;
        wp_cache_delete($listing_id, 'posts');
        wp_cache_delete($listing_id, 'post_meta');
        $listing = self::get_owned_classified_listing($listing_id, $listing->post_author);
        if (is_wp_error($listing)) {
            return $listing;
        }

        $upgrade_status = get_post_meta($listing_id, C767_REST_Listings::CLASSIFIED_UPGRADE_META, true);
        $pending_upgrade = $upgrade_status === 'pending';
        $newly_paid = get_post_meta($listing_id, 'payment_status', true) !== 'paid';
        if ($newly_paid && $provider && $receipt) {
            $term = C767_Classified_Terms::record($listing_id, $provider, $receipt, $transaction_id, self::CLASSIFIED_PRICE_CENTS);
            if (is_wp_error($term)) {
                return $term;
            }
        } elseif ($newly_paid && C767_Classified_Terms::expires_at($listing_id) <= time()) {
            return self::invalid_payment();
        }
        if ($pending_upgrade && get_post_meta($listing_id, 'tier', true) !== 'Classified'
            && !update_post_meta($listing_id, 'tier', 'Classified')) {
            return new WP_Error('c767_upgrade_save_failed', 'The verified Classified upgrade could not be saved. Please try confirming again.', ['status' => 500]);
        }
        if ($newly_paid && !update_post_meta($listing_id, 'payment_status', 'paid')) {
            return new WP_Error('c767_listing_payment_save_failed', 'Payment was verified but could not be saved. Please try confirming it again.', ['status' => 500]);
        }

        $submitted_for_review = false;
        if ($pending_upgrade) {
            // Preserve the distinction from a new submission on confirmation retries.
            update_post_meta($listing_id, C767_REST_Listings::CLASSIFIED_UPGRADE_META, 'completed');
        } elseif ($upgrade_status !== 'completed' && C767_REST_Listings::is_ready_submission($listing_id)) {
            $submitted_for_review = C767_REST_Listings::publish_completed_submission($listing_id) !== null;
        } elseif ($newly_paid && $listing->post_status === 'draft' && C767_REST_Listings::is_legacy_submission($listing_id)) {
            wp_update_post(['ID' => $listing_id, 'post_status' => 'pending'], true);
            if (get_post_status($listing_id) === 'pending') {
                $submitted_for_review = true;
                do_action('c767_listing_submitted', $listing_id, $listing->post_author, 'Classified');
            }
        }

        if ($newly_paid) {
            do_action('c767_listing_payment_confirmed', $listing_id, $submitted_for_review);
        }
        $listing_status = get_post_status($listing_id);
        return rest_ensure_response([
            'status' => 'paid',
            'listingId' => $listing_id,
            'listingStatus' => $listing_status,
            'publicationPending' => C767_REST_Listings::publication_pending($listing_id),
            'slug' => $listing_status === 'publish' ? get_post_field('post_name', $listing_id) : '',
        ]);
    }
}
