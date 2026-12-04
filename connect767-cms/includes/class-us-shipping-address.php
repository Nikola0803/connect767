<?php
/**
 * Checkout-facing postal address contract and Smarty provider.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_US_Shipping_Address
{
    private const AUTOCOMPLETE = 'https://us-autocomplete.api.smarty.com/v2/lookup';
    private const STREET = 'https://us-street.api.smarty.com/street-address';
    private const STATES = [
        'AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN', 'KS',
        'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV',
        'NY', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI', 'WV', 'WY',
    ];
    private const MILITARY = ['AA', 'AE', 'AP'];
    private const POSTAL_FIELDS = [
        'address_1' => 'address1', 'address_2' => 'address2', 'city' => 'city',
        'state' => 'state', 'postcode' => 'postcode', 'country' => 'country',
    ];

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        foreach (['suggest', 'verify'] as $operation) {
            register_rest_route('connect767/v1', '/shipping-address/' . $operation, [
                'methods' => 'POST',
                'callback' => [__CLASS__, $operation],
                'permission_callback' => '__return_true',
            ]);
        }
    }

    private static function credentials()
    {
        return [
            defined('C767_SMARTY_AUTH_ID') ? trim((string) C767_SMARTY_AUTH_ID) : '',
            defined('C767_SMARTY_AUTH_TOKEN') ? trim((string) C767_SMARTY_AUTH_TOKEN) : '',
        ];
    }

    private static function enabled()
    {
        return defined('C767_US_ADDRESS_VERIFICATION') && C767_US_ADDRESS_VERIFICATION === true;
    }

    private static function available()
    {
        [$id, $token] = self::credentials();
        return $id !== '' && $token !== '';
    }

    private static function regions()
    {
        $supported = array_merge(self::STATES, self::MILITARY);
        $configured = defined('C767_US_ADDRESS_REGIONS') ? C767_US_ADDRESS_REGIONS : self::STATES;
        if (is_string($configured)) {
            $configured = preg_split('/[\s,;]+/', strtoupper($configured), -1, PREG_SPLIT_NO_EMPTY);
        }
        $regions = array_intersect($supported, (array) $configured);
        return array_values(array_intersect($regions, (array) apply_filters('c767_us_address_regions', $regions)));
    }

    public static function allowed_region($state)
    {
        return in_array(strtoupper((string) $state), self::regions(), true);
    }

    public static function supports_postal_only()
    {
        return defined('C767_US_ADDRESS_USPS_ONLY') && C767_US_ADDRESS_USPS_ONLY === true;
    }

    public static function checkout_config()
    {
        return [
            'required' => self::enabled(),
            'countries' => ['US'],
            'regions' => self::regions(),
            'autocomplete' => self::enabled() && self::available(),
            'reviewAvailable' => self::enabled(),
        ];
    }

    public static function requires_verification(array $address)
    {
        return self::enabled() && strtoupper((string) ($address['country'] ?? '')) === 'US';
    }

    public static function postal_address(array $shipping)
    {
        $address = [];
        foreach (self::POSTAL_FIELDS as $stored => $field) {
            $value = self::field($shipping[$field] ?? $shipping[$stored] ?? '', 120);
            $address[$stored] = in_array($stored, ['state', 'country', 'postcode'], true) ? strtoupper($value) : $value;
        }
        if (preg_match('/^\d{9}$/D', $address['postcode'])) {
            $address['postcode'] = substr($address['postcode'], 0, 5) . '-' . substr($address['postcode'], 5);
        }
        return $address;
    }

    private static function field($value, $length)
    {
        return is_string($value) ? trim(wp_html_excerpt(sanitize_text_field($value), $length, '')) : '';
    }

    private static function address_payload(array $address)
    {
        $result = [];
        foreach (self::POSTAL_FIELDS as $stored => $field) {
            $result[$field] = $address[$stored] ?? '';
        }
        return $result;
    }

    private static function address_key(array $address)
    {
        $fields = array_map(static function ($value) {
            return strtoupper(preg_replace('/\s+/', ' ', $value));
        }, self::postal_address($address));
        return hash_hmac('sha256', wp_json_encode($fields), wp_salt('auth'));
    }

    private static function response(array $data)
    {
        return new WP_REST_Response($data, 200, ['Cache-Control' => 'private, no-store']);
    }

    private static function result($status, $message, array $address = [])
    {
        $data = ['status' => $status, 'message' => $message, 'reviewAvailable' => self::enabled()];
        if ($address) {
            $data['address'] = self::address_payload($address);
        }
        return self::response($data);
    }

    private static function client_ip()
    {
        $value = $_SERVER['REMOTE_ADDR'] ?? '';
        return filter_var($value, FILTER_VALIDATE_IP) ? $value : '';
    }

    private static function reserve_lookup()
    {
        global $wpdb;
        $default = defined('C767_US_ADDRESS_DAILY_LOOKUP_LIMIT') ? (int) C767_US_ADDRESS_DAILY_LOOKUP_LIMIT : 1000;
        $limit = max(0, (int) apply_filters('c767_us_address_daily_lookup_limit', $default));
        if (!$limit) {
            return false;
        }
        $key = 'c767_us_addr_budget_' . gmdate('Ymd');
        $wpdb->query($wpdb->prepare(
            "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, '0', 'no')",
            $key
        ));
        return 1 === $wpdb->query($wpdb->prepare(
            "UPDATE {$wpdb->options} SET option_value = CAST(option_value AS UNSIGNED) + 1
             WHERE option_name = %s AND CAST(option_value AS UNSIGNED) < %d",
            $key, $limit
        ));
    }

    private static function lookup($operation, array $params)
    {
        if (!self::available()) {
            do_action('c767_us_address_lookup', $operation, 'unconfigured');
            return null;
        }
        if (!self::reserve_lookup()) {
            do_action('c767_us_address_lookup', $operation, 'budget_exhausted');
            return null;
        }
        [$id, $token] = self::credentials();
        $url = ($operation === 'suggest' ? self::AUTOCOMPLETE : self::STREET) . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
        $headers = [
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
            'Authorization' => 'Basic ' . base64_encode($id . ':' . $token),
        ];
        if ($operation === 'suggest' && self::client_ip() !== '') {
            $headers['X-Forwarded-For'] = self::client_ip();
        }
        $response = wp_safe_remote_get($url, [
            'timeout' => 4, 'redirection' => 0, 'headers' => $headers, 'limit_response_size' => 100000,
        ]);
        if (is_wp_error($response)) {
            do_action('c767_us_address_lookup', $operation, 'timeout');
            return null;
        }
        $code = (int) wp_remote_retrieve_response_code($response);
        if ($code !== 200) {
            do_action('c767_us_address_lookup', $operation, 'http_' . $code);
            return null;
        }
        $result = json_decode(wp_remote_retrieve_body($response), true);
        $valid = is_array($result) && ($operation === 'verify' ? array_values($result) === $result : isset($result['suggestions']) && is_array($result['suggestions']));
        do_action('c767_us_address_lookup', $operation, $valid ? 'ok' : 'invalid_response');
        return $valid ? $result : null;
    }

    public static function suggest(WP_REST_Request $request)
    {
        if (!self::enabled()) {
            return self::response(['suggestions' => []]);
        }
        $search = self::field($request->get_param('search'), 32);
        $selection = self::field($request->get_param('selected'), 180);
        if ((!$selection && strlen($search) < 4) || !self::regions()) {
            return self::response(['suggestions' => []]);
        }
        $limited = C767_Stripe_Checkout::check_public_rate_limit('us-address-suggest', 70, MINUTE_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $params = [
            'max_results' => 8, 'source' => 'postal', 'prefer_geolocation' => 'none',
            'include_only_states' => implode(';', self::regions()),
        ];
        if ($search !== '') {
            $params['search'] = $search;
        }
        if ($selection !== '') {
            $params['selected'] = $selection;
        }
        $result = self::lookup('suggest', $params);
        if ($result === null) {
            return new WP_Error('c767_address_suggestions_unavailable', 'Address suggestions are temporarily unavailable. Enter the address manually.', ['status' => 503]);
        }
        $suggestions = [];
        foreach ($result['suggestions'] as $item) {
            if (!is_array($item) || !self::allowed_region($item['state'] ?? '') || empty($item['street_line'])) {
                continue;
            }
            $suggestions[] = [
                'address1' => self::field($item['street_line'], 120), 'address2' => self::field($item['secondary'] ?? '', 120),
                'city' => self::field($item['city'] ?? '', 120), 'state' => self::field($item['state'], 2),
                'postcode' => self::field($item['zipcode'] ?? '', 10), 'entries' => absint($item['entries'] ?? 0),
                'selection' => self::field($item['entry_id'] ?? '', 180),
            ];
        }
        return self::response(['suggestions' => $suggestions]);
    }

    public static function verification_evidence(array $address, $token = '')
    {
        if (!self::requires_verification($address) || !self::allowed_region($address['state'] ?? '')) {
            return null;
        }
        $cached = get_transient('c767_us_verified_' . self::address_key($address));
        if (is_array($cached)) {
            return $cached;
        }
        return $token === '' ? null : C767_US_Address_Admin::approved_review($address, $token);
    }

    public static function require_verified(array $address, $token = '')
    {
        if (!self::requires_verification($address)) {
            return $address;
        }
        $evidence = self::require_evidence($address, $token);
        return is_wp_error($evidence) ? $evidence : array_replace($address, $evidence['address']);
    }

    public static function require_evidence(array $address, $token = '')
    {
        if (!self::allowed_region($address['state'] ?? '')) {
            return new WP_Error('c767_address_carrier_unavailable', 'Shipping service is unavailable for this U.S. region.', ['status' => 400]);
        }
        $evidence = self::verification_evidence($address, $token);
        if (!$evidence) {
            return new WP_Error('c767_us_address_verification_required', 'Verify the shipping address before continuing.', ['status' => 400]);
        }
        return $evidence;
    }

    public static function verify(WP_REST_Request $request)
    {
        $address = self::postal_address((array) $request->get_param('shipping'));
        $token = self::field($request->get_param('reviewToken'), 90);
        if (!self::requires_verification($address)) {
            return self::result('unverified', 'Postal verification is available for configured U.S. addresses.');
        }
        if (!self::allowed_region($address['state'])) {
            return self::result('carrier_unavailable', 'Shipping service is unavailable for this U.S. region.');
        }
        if ($address['address_1'] === '' || $address['city'] === '' || !preg_match('/^\d{5}(?:-\d{4})?$/D', $address['postcode'])) {
            return self::result('unverified', 'Enter your street address, city, state, and a valid ZIP code.');
        }
        $evidence = self::verification_evidence($address, $token);
        if (!$evidence && $token !== '') {
            $status = C767_US_Address_Admin::review_status($address, $token);
            if ($status === 'pending') {
                return self::result('manual_review', 'Your address is awaiting manual review.');
            }
        }
        if ($evidence) {
            return self::result('verified', 'Your shipping address is verified.', $evidence['address']);
        }

        $limited = C767_Stripe_Checkout::check_public_rate_limit('us-address-verify', 16, 10 * MINUTE_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $matches = self::lookup('verify', [
            'street' => $address['address_1'], 'secondary' => $address['address_2'],
            'city' => $address['city'], 'state' => $address['state'], 'zipcode' => $address['postcode'],
            'candidates' => 2, 'match' => 'invalid',
        ]);
        if ($matches === null) {
            return self::result('unavailable', 'Address verification is temporarily unavailable. Retry or request manual review.');
        }
        if (count($matches) !== 1 || !is_array($matches[0])) {
            return self::result('unverified', 'We could not confirm a unique delivery address. Review the address or request manual review.');
        }
        return self::verify_candidate($address, $matches[0]);
    }

    private static function verify_candidate(array $address, array $candidate)
    {
        $analysis = (array) ($candidate['analysis'] ?? []);
        $components = (array) ($candidate['components'] ?? []);
        $dpv = $analysis['dpv_match_code'] ?? '';
        if ($dpv === 'D') {
            return self::result('secondary_required', 'We found the building. Enter the apartment, suite, or unit number.');
        }
        if ($dpv === 'S') {
            return self::result('secondary_invalid', 'The apartment, suite, or unit could not be confirmed. Correct it or request manual review.');
        }
        if ($dpv !== 'Y') {
            return self::result('unverified', 'The postal service did not confirm this delivery point. Review the address or request manual review.');
        }
        if (
            ($analysis['dpv_vacant'] ?? '') !== 'N' || ($analysis['dpv_no_stat'] ?? '') !== 'N'
            || strpos((string) ($analysis['dpv_footnotes'] ?? ''), 'R7') !== false
            || !empty($components['pmb_number'])
        ) {
            return self::result('manual_review', 'Postal data indicates this address needs a manual delivery review.');
        }
        $secondary = trim(implode(' ', array_filter([
            $components['extra_secondary_designator'] ?? '', $components['extra_secondary_number'] ?? '',
            $components['secondary_designator'] ?? '', $components['secondary_number'] ?? '',
        ])));
        $street = self::field($candidate['delivery_line_1'] ?? '', 120);
        if ($secondary !== '' && preg_match('/\s+' . preg_quote($secondary, '/') . '$/iD', $street)) {
            $street = substr($street, 0, -strlen($secondary) - 1);
        } elseif ($secondary !== '') {
            return self::result('manual_review', 'We could not confirm how to format the unit number. Request manual review.');
        }
        if ($address['address_2'] !== '' && $secondary === '') {
            return self::result('secondary_invalid', 'The apartment, suite, or unit could not be confirmed. Check the unit or request manual review.');
        }
        $zip = (string) ($components['zipcode'] ?? '');
        $plus4 = (string) ($components['plus4_code'] ?? '');
        $normalized = self::postal_address([
            'address1' => $street, 'address2' => $secondary, 'city' => $components['city_name'] ?? '',
            'state' => $components['state_abbreviation'] ?? '',
            'postcode' => $zip . (preg_match('/^\d{4}$/D', $plus4) ? '-' . $plus4 : ''),
            'country' => 'US',
        ]);
        if (!self::allowed_region($normalized['state'])) {
            return self::result('carrier_unavailable', 'Shipping service is unavailable for the standardized destination.');
        }
        if ($normalized['address_1'] === '' || $normalized['city'] === '' || !preg_match('/^\d{5}$/D', $zip)) {
            return self::result('unavailable', 'The verification result was incomplete. Retry or request manual review.');
        }

        $original_key = self::address_key($address);
        $final_key = self::address_key($normalized);
        $proposal_key = 'c767_us_proposed_' . hash_hmac('sha256', self::client_ip() . '|' . $final_key, wp_salt('nonce'));
        if (!hash_equals($original_key, $final_key)) {
            set_transient($proposal_key, $address, 15 * MINUTE_IN_SECONDS);
            return self::result('correction', 'Review and confirm the recommended address before continuing.', $normalized);
        }
        $original = get_transient($proposal_key);
        $metadata = (array) ($candidate['metadata'] ?? []);
        $record = self::field($metadata['record_type'] ?? '', 8);
        $footnotes = str_split((string) ($analysis['dpv_footnotes'] ?? ''), 2);
        $po_box = $record === 'P' || in_array('PB', $footnotes, true) || (bool) preg_match('/\bPO BOX\b/i', $normalized['address_1']);
        $military = in_array($normalized['state'], self::MILITARY, true);
        $general = $record === 'G' || stripos($normalized['address_1'], 'GENERAL DELIVERY') !== false;
        set_transient('c767_us_verified_' . $final_key, [
            'provider' => 'Smarty', 'verified_at' => gmdate('c'), 'dpv' => 'Y',
            'vacant' => 'N', 'no_stat' => 'N', 'record_type' => $record,
            'classification' => self::field($metadata['rdi'] ?? '', 24),
            'po_box' => $po_box, 'military' => $military, 'general_delivery' => $general,
            'carrier_status' => $po_box || $military || $general ? 'postal_only' : 'eligible_for_rate_check',
            'original' => is_array($original) ? $original : $address, 'address' => $normalized,
        ], HOUR_IN_SECONDS);
        delete_transient($proposal_key);
        return self::result('verified', 'Your shipping address is verified.', $normalized);
    }
}
