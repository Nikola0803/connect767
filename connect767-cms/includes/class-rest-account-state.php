<?php
/** Private, cross-device cart and saved-listing state for signed-in customers. */
if (!defined('ABSPATH')) {
    exit;
}

class C767_REST_Account_State
{
    const NAMESPACE_ = 'connect767/v1';
    const SAVED_META = '_c767_saved_listings';
    const CART_META = '_c767_cart_items';

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/account/state', [
            ['methods' => 'GET', 'callback' => [__CLASS__, 'get_state'], 'permission_callback' => [__CLASS__, 'check_auth']],
            ['methods' => 'POST', 'callback' => [__CLASS__, 'update_state'], 'permission_callback' => [__CLASS__, 'check_auth']],
        ]);
    }

    public static function check_auth(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        return is_wp_error($user) ? $user : true;
    }

    private static function user(WP_REST_Request $request)
    {
        return C767_REST_Auth::user_from_request($request);
    }

    private static function stored_array($user_id, $key)
    {
        $value = get_user_meta($user_id, $key, true);
        return is_array($value) ? $value : [];
    }

    private static function clean_text($value, $limit = 240)
    {
        return substr(sanitize_text_field((string) $value), 0, $limit);
    }

    private static function clean_saved($items)
    {
        if (!is_array($items)) return [];
        $clean = [];
        $seen = [];
        foreach (array_slice($items, 0, 200) as $item) {
            if (!is_array($item)) continue;
            $slug = sanitize_title($item['slug'] ?? '');
            if (!$slug || isset($seen[$slug])) continue;
            $seen[$slug] = true;
            $clean[] = [
                'slug' => $slug,
                'title' => self::clean_text($item['title'] ?? ''),
                'category' => self::clean_text($item['category'] ?? ''),
                'image' => esc_url_raw((string) ($item['image'] ?? '')),
            ];
        }
        return $clean;
    }

    private static function clean_variations($items)
    {
        if (!is_array($items)) return [];
        $clean = [];
        foreach (array_slice($items, 0, 100) as $item) {
            if (!is_array($item)) continue;
            $clean[] = [
                'id' => absint($item['id'] ?? 0),
                'label' => self::clean_text($item['label'] ?? ''),
                'price' => (float) ($item['price'] ?? 0),
                'image' => esc_url_raw((string) ($item['image'] ?? '')),
                'purchasable' => !isset($item['purchasable']) || (bool) $item['purchasable'],
                'inStock' => !isset($item['inStock']) || (bool) $item['inStock'],
                'stockQuantity' => isset($item['stockQuantity']) ? max(0, (int) $item['stockQuantity']) : null,
                'backordersAllowed' => !empty($item['backordersAllowed']),
                'needsShipping' => ($item['needsShipping'] ?? null) !== false,
            ];
        }
        return $clean;
    }

    private static function clean_cart($items)
    {
        if (!is_array($items)) return [];
        $clean = [];
        $seen = [];
        foreach (array_slice($items, 0, 100) as $item) {
            if (!is_array($item)) continue;
            $slug = sanitize_title($item['slug'] ?? '');
            $variation_id = absint($item['variationId'] ?? 0);
            $key = self::clean_text($item['key'] ?? ($slug . ($variation_id ? '::' . $variation_id : '')));
            if (!$slug || !$key || isset($seen[$key])) continue;
            $seen[$key] = true;
            $store_availability = sanitize_key((string) ($item['storeAvailability'] ?? ''));
            $clean[] = [
                'key' => $key,
                'slug' => $slug,
                'variationId' => $variation_id ?: null,
                'title' => self::clean_text($item['title'] ?? ''),
                'image' => esc_url_raw((string) ($item['image'] ?? '')),
                'productImage' => esc_url_raw((string) ($item['productImage'] ?? '')),
                'price' => (float) ($item['price'] ?? 0),
                'variationLabel' => self::clean_text($item['variationLabel'] ?? ''),
                'variationName' => self::clean_text($item['variationName'] ?? ''),
                'variationOptions' => self::clean_variations($item['variationOptions'] ?? []),
                'stockQuantity' => isset($item['stockQuantity']) ? max(0, (int) $item['stockQuantity']) : null,
                'backordersAllowed' => !empty($item['backordersAllowed']),
                'needsShipping' => ($item['needsShipping'] ?? null) !== false,
                'storeAvailability' => in_array($store_availability, ['both', 'dominica', 'united_states'], true) ? $store_availability : '',
                'readyMade' => !empty($item['readyMade']),
                'uniformCategory' => self::clean_text($item['uniformCategory'] ?? ''),
                'minimumOrderQuantity' => max(1, (int) ($item['minimumOrderQuantity'] ?? 1)),
                'uniformKitContents' => self::clean_text($item['uniformKitContents'] ?? ''),
                'uniformSocksIncluded' => is_bool($item['uniformSocksIncluded'] ?? null) ? $item['uniformSocksIncluded'] : null,
                'productionTimeline' => self::clean_text($item['productionTimeline'] ?? ''),
                'qty' => max(1, min(999, (int) ($item['qty'] ?? 1))),
            ];
        }
        return $clean;
    }

    private static function response($user_id)
    {
        return rest_ensure_response([
            'savedListings' => self::stored_array($user_id, self::SAVED_META),
            'cartItems' => self::stored_array($user_id, self::CART_META),
            'updatedAt' => (string) get_user_meta($user_id, '_c767_account_state_updated_at', true),
        ]);
    }

    public static function get_state(WP_REST_Request $request)
    {
        $user = self::user($request);
        if (is_wp_error($user)) return $user;
        return self::response($user->ID);
    }

    public static function update_state(WP_REST_Request $request)
    {
        $user = self::user($request);
        if (is_wp_error($user)) return $user;
        if ($request->has_param('savedListings')) {
            update_user_meta($user->ID, self::SAVED_META, self::clean_saved($request->get_param('savedListings')));
        }
        if ($request->has_param('cartItems')) {
            update_user_meta($user->ID, self::CART_META, self::clean_cart($request->get_param('cartItems')));
        }
        update_user_meta($user->ID, '_c767_account_state_updated_at', gmdate('c'));
        return self::response($user->ID);
    }
}
