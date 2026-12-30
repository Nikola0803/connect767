<?php
/** One year of Classified per verified listing purchase. No recurring charges. */
if (!defined('ABSPATH')) {
    exit;
}

final class C767_Classified_Terms
{
    private const META = '_c767_classified_terms';
    private const HOOK = 'c767_expire_classified_term';

    public static function init()
    {
        add_action(self::HOOK, [__CLASS__, 'expire'], 10, 2);
        add_filter('rest_prepare_listing', [__CLASS__, 'public_plan'], 20, 3);
        // An administrator can also downgrade a listing outside the plan endpoint.
        add_action('updated_post_meta', [__CLASS__, 'meta_changed'], 10, 3);
        add_action('deleted_post_meta', [__CLASS__, 'meta_changed'], 10, 3);
    }

    /** Only called under the listing plan lock, after server-side verification. */
    public static function record($id, $provider, $receipt, $transaction_id, $amount_usd_cents)
    {
        $key = hash('sha256', $provider . ':' . $receipt);
        $ledger = get_post_meta($id, self::META, true);
        if ($ledger === '') {
            $ledger = ['payments' => []];
        }
        if (!is_array($ledger['payments'] ?? null)) {
            return self::save_error();
        }
        if (isset($ledger['payments'][$key])) {
            // A retry after an interrupted write can finish the same term only.
            if (($ledger['active'] ?? '') !== $key || $ledger['payments'][$key]['expires'] <= time()) {
                return new WP_Error('c767_classified_receipt_used', 'This payment has already been applied.', ['status' => 409]);
            }
        } else {
            if (!empty($ledger['active'])) {
                return self::save_error();
            }
            $now = time();
            $confirmed = new DateTimeImmutable('@' . $now);
            $next = $confirmed->modify('+1 year');
            // Keep February 29 anniversaries in February.
            if ($confirmed->format('m-d') === '02-29') {
                $next = $next->modify('-1 day');
            }
            $ledger['active'] = $key;
            $ledger['payments'][$key] = [
                'provider' => $provider,
                'transaction_id' => $transaction_id,
                'amount_usd_cents' => $amount_usd_cents,
                'confirmed' => $now,
                'expires' => $next->getTimestamp(),
            ];
            if (!update_post_meta($id, self::META, $ledger)) {
                return self::save_error();
            }
            // Notify once for the verified receipt, independent of later plan or publication retries.
            do_action('c767_classified_payment_verified', $id, $key);
        }
        $args = [$id, $key];
        if (!wp_next_scheduled(self::HOOK, $args)) {
            wp_schedule_single_event($ledger['payments'][$key]['expires'], self::HOOK, $args);
        }
        return true;
    }

    /** A delayed worker must use the original payment even if the listing has since renewed. */
    public static function payment_for_notice($id, $key)
    {
        $ledger = get_post_meta($id, self::META, true);
        $payment = $ledger['payments'][$key] ?? null;
        if (!isset($payment['provider'], $payment['transaction_id'], $payment['amount_usd_cents'],
            $payment['confirmed'], $payment['expires'])) {
            return null;
        }
        return $payment;
    }

    public static function first_active_payment($id, $key)
    {
        $ledger = get_post_meta($id, self::META, true);
        if (($ledger['active'] ?? '') !== $key || count($ledger['payments'] ?? []) !== 1) {
            return null;
        }
        $payment = self::payment_for_notice($id, $key);
        return $payment && $payment['expires'] > time() ? $payment : null;
    }

    private static function save_error()
    {
        return new WP_Error('c767_classified_term_save_failed', 'The Classified term could not be saved. Retry confirmation or contact support.', ['status' => 500]);
    }

    public static function meta_changed($meta_id, $id, $name)
    {
        if (($name !== 'tier' && $name !== 'payment_status') || get_post_type($id) !== 'listing') {
            return;
        }
        // Keep payment history but detach the old term from any subsequent manual grant.
        $expected = $name === 'tier' ? 'Classified' : 'paid';
        if (get_post_meta($id, $name, true) !== $expected) {
            self::retire($id);
        }
    }

    public static function retire($id)
    {
        $ledger = get_post_meta($id, self::META, true);
        if (!empty($ledger['active'])) {
            $updated = $ledger;
            unset($updated['active']);
            if (update_post_meta($id, self::META, $updated, $ledger)) {
                wp_clear_scheduled_hook(self::HOOK, [(int) $id, $ledger['active']]);
            }
        }
    }

    /** Undated legacy, manual and complimentary grants have no automatic expiry. */
    public static function expires_at($id)
    {
        $ledger = get_post_meta($id, self::META, true);
        return (int) ($ledger['payments'][$ledger['active'] ?? '']['expires'] ?? 0);
    }

    public static function expired($id)
    {
        $end = self::expires_at($id);
        return $end && $end <= time() && get_post_meta($id, 'tier', true) === 'Classified'
            && get_post_meta($id, 'payment_status', true) === 'paid';
    }

    /** Read-only fallback for directory and Match requests if WP-Cron is delayed. */
    public static function public_plan($response, $post, $request)
    {
        if ($request->get_param('context') === 'edit' || !self::expired($post->ID)) {
            return $response;
        }
        $data = $response->get_data();
        foreach (['acf', 'meta'] as $group) {
            if (isset($data[$group]['tier'])) {
                $data[$group]['tier'] = 'Free';
            }
            if (isset($data[$group]['payment_status'])) {
                $data[$group]['payment_status'] = 'n/a';
            }
        }
        $response->set_data($data);
        return $response;
    }

    public static function expire($id, $key)
    {
        $result = C767_REST_Listings::with_listing_plan_lock($id, static function () use ($id, $key) {
            $ledger = get_post_meta($id, self::META, true);
            return ($ledger['active'] ?? '') === $key ? self::expire_locked($id) : true;
        });
        if (is_wp_error($result)) {
            wp_schedule_single_event(time() + 5 * MINUTE_IN_SECONDS, self::HOOK, [$id, $key]);
        }
    }

    /** Never change publication, network state, verification or independent promotions. */
    public static function expire_locked($id)
    {
        if (!self::expired($id)) {
            return true;
        }
        if (!update_post_meta($id, 'tier', 'Free', 'Classified')) {
            return self::save_error();
        }
        update_post_meta($id, 'payment_status', 'n/a', 'paid');
        delete_post_meta($id, C767_REST_Listings::CLASSIFIED_UPGRADE_META);
        C767_REST_Listings::clear_classified_checkout($id);
        return true;
    }
}
