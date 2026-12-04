<?php
/**
 * Checkout-facing postal address contract and Lob provider.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_US_Shipping_Address
{
    private const AUTOCOMPLETE = 'https://api.lob.com/v1/us_autocompletions';
    private const VERIFY = 'https://api.lob.com/v1/us_verifications';
    private const EVIDENCE_PREFIX = 'c767_us_lob_verified_';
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

    private static function api_key()
    {
        $key = defined('C767_LOB_API_KEY') && is_string(C767_LOB_API_KEY) ? trim(C767_LOB_API_KEY) : '';
        return preg_match('/^live_(?!pub_)[a-zA-Z0-9_-]+$/D', $key) ? $key : '';
    }

    private static function enabled()
    {
        return defined('C767_US_ADDRESS_VERIFICATION') && C767_US_ADDRESS_VERIFICATION === true && self::api_key() !== '';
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
            'autocomplete' => self::enabled(),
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

    private static function lookup($operation, array $params)
    {
        $body = wp_json_encode($params);
        if ($body === false) {
            return self::lookup_error($operation, 'invalid_request');
        }
        $reservation = C767_US_Address_Admin::claim_lookup($operation);
        if ($reservation !== 'ok') {
            return self::lookup_error($operation, $reservation);
        }
        $url = $operation === 'suggest' ? self::AUTOCOMPLETE : self::VERIFY;
        $response = wp_safe_remote_post($url, [
            'timeout' => 4,
            'redirection' => 0,
            'headers' => [
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
                'Authorization' => 'Basic ' . base64_encode(self::api_key() . ':'),
            ],
            'body' => $body,
            'limit_response_size' => 100000,
        ]);
        if (is_wp_error($response)) {
            return self::lookup_error($operation, 'timeout');
        }
        $code = (int) wp_remote_retrieve_response_code($response);
        if ($code !== 200) {
            return self::lookup_error($operation, 'http_' . $code);
        }
        $result = json_decode(wp_remote_retrieve_body($response), true);
        $valid = is_array($result) && ($operation === 'suggest'
            ? is_array($result['suggestions'] ?? null)
            : ($result['object'] ?? '') === 'us_verification' && is_array($result['components'] ?? null)
                && is_array($result['deliverability_analysis'] ?? null)
                && is_string($result['deliverability_analysis']['dpv_confirmation'] ?? null)
                && is_string($result['deliverability'] ?? null));
        if (!$valid) {
            return self::lookup_error($operation, 'invalid_response');
        }
        do_action('c767_us_address_lookup', $operation, 'ok');
        return $result;
    }

    private static function lookup_error($operation, $status)
    {
        do_action('c767_us_address_lookup', $operation, $status);
        return new WP_Error($status);
    }

    public static function suggest(WP_REST_Request $request)
    {
        if (!self::enabled()) {
            return self::response(['suggestions' => []]);
        }
        $search = self::field($request->get_param('search'), 32);
        $regions = self::regions();
        if (strlen($search) < 4 || !$regions) {
            return self::response(['suggestions' => []]);
        }
        $limited = C767_Stripe_Checkout::check_public_rate_limit('us-address-suggest', 70, MINUTE_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $params = ['address_prefix' => $search];
        if (count($regions) === 1) {
            $params['state'] = $regions[0];
        }
        $result = self::lookup('suggest', $params);
        if (is_wp_error($result)) {
            return new WP_Error('c767_address_suggestions_unavailable', 'Address suggestions are temporarily unavailable. Enter the address manually.', ['status' => 503]);
        }
        $suggestions = [];
        foreach ($result['suggestions'] as $item) {
            if (!is_array($item)) {
                continue;
            }
            $suggestion = [
                'address1' => self::field($item['primary_line'] ?? '', 120),
                'address2' => self::field($item['secondary_line'] ?? '', 120),
                'city' => self::field($item['city'] ?? '', 120),
                'state' => strtoupper(self::field($item['state'] ?? '', 2)),
                'postcode' => self::field($item['zip_code'] ?? '', 10),
                'entries' => 0,
                'selection' => '',
            ];
            if ($suggestion['address1'] === '' || $suggestion['city'] === '' || !in_array($suggestion['state'], $regions, true)
                || !preg_match('/^\d{5}(?:-\d{4})?$/D', $suggestion['postcode'])) {
                continue;
            }
            $suggestions[] = $suggestion;
            if (count($suggestions) === 8) {
                break;
            }
        }
        return self::response(['suggestions' => $suggestions]);
    }

    public static function verification_evidence(array $address, $token = '')
    {
        if (!self::requires_verification($address) || !self::allowed_region($address['state'] ?? '')) {
            return null;
        }
        $cached = get_transient(self::EVIDENCE_PREFIX . self::address_key($address));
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
        $key = self::address_key($address);
        // The verification request for the exact standardized address confirms the proposed correction.
        $proposal = get_transient(self::proposal_key($key));
        if (is_array($proposal) && ($proposal['provider'] ?? '') === 'Lob' && ($proposal['dpv'] ?? '') === 'Y'
            && ($proposal['vacant'] ?? '') === 'N' && ($proposal['no_stat'] ?? '') === 'N'
            && is_array($proposal['address'] ?? null) && hash_equals($key, self::address_key($proposal['address']))) {
            return self::store_verified($key, $proposal);
        }

        $candidate = self::lookup('verify', [
            'primary_line' => $address['address_1'], 'secondary_line' => $address['address_2'],
            'city' => $address['city'], 'state' => $address['state'], 'zip_code' => $address['postcode'],
        ]);
        if (is_wp_error($candidate)) {
            if ($candidate->get_error_code() === 'monthly_limit') {
                return self::result('manual_review', 'Automatic address verification has reached its monthly limit. Request manual review to continue.');
            }
            return self::result('unavailable', 'Address verification is temporarily unavailable. Retry or request manual review.');
        }
        return self::verify_candidate($address, $candidate);
    }

    private static function proposal_key($key)
    {
        return 'c767_us_lob_proposed_' . hash_hmac('sha256', self::client_ip() . '|' . $key, wp_salt('nonce'));
    }

    private static function store_verified($key, array $evidence)
    {
        if (!set_transient(self::EVIDENCE_PREFIX . $key, $evidence, HOUR_IN_SECONDS)
            && !is_array(get_transient(self::EVIDENCE_PREFIX . $key))) {
            return self::result('unavailable', 'We could not save the address verification. Retry or request manual review.');
        }
        delete_transient(self::proposal_key($key));
        return self::result('verified', 'Your shipping address is verified.', $evidence['address']);
    }

    private static function verify_candidate(array $address, array $candidate)
    {
        $analysis = $candidate['deliverability_analysis'];
        $components = $candidate['components'];
        $dpv = $analysis['dpv_confirmation'];
        $deliverability = $candidate['deliverability'];
        if ($dpv === 'D' || $deliverability === 'deliverable_missing_unit') {
            return self::result('secondary_required', 'We found the building. Enter the apartment, suite, or unit number.');
        }
        if ($dpv === 'S' || in_array($deliverability, ['deliverable_incorrect_unit', 'deliverable_unnecessary_unit'], true)) {
            return self::result('secondary_invalid', 'The apartment, suite, or unit could not be confirmed. Correct it or request manual review.');
        }
        if ($dpv !== 'Y' || $deliverability !== 'deliverable') {
            return self::result('unverified', 'The postal service did not confirm this delivery point. Review the address or request manual review.');
        }
        $footnotes = $analysis['dpv_footnotes'] ?? null;
        if (
            ($analysis['dpv_vacant'] ?? '') !== 'N' || ($analysis['dpv_active'] ?? '') !== 'Y'
            || !is_array($footnotes) || in_array('R7', $footnotes, true) || ($components['carrier_route'] ?? '') === 'R777'
            || ($analysis['dpv_cmra'] ?? '') === 'Y' || in_array('R1', $footnotes, true) || in_array('RR', $footnotes, true)
            || !empty($components['pmb_number']) || !empty($components['pmb_designator'])
        ) {
            return self::result('manual_review', 'Postal data indicates this address needs a manual delivery review.');
        }

        $unit_number = self::field($components['secondary_number'] ?? '', 120);
        $unit = trim(self::field($components['secondary_designator'] ?? '', 120) . ' ' . $unit_number);
        $extra_unit = trim(self::field($components['extra_secondary_designator'] ?? '', 120) . ' ' . self::field($components['extra_secondary_number'] ?? '', 120));
        if (in_array('N1', $footnotes, true) || (($components['default_building_address'] ?? false) === true && $unit_number === '')) {
            return self::result('secondary_required', 'We found the building. Enter the apartment, suite, or unit number.');
        }
        if (in_array('C1', $footnotes, true) || in_array('CC', $footnotes, true)) {
            return self::result('secondary_invalid', 'The apartment, suite, or unit could not be confirmed. Correct it or request manual review.');
        }
        $street = self::field($candidate['primary_line'] ?? '', 200);
        $line2 = self::field($candidate['secondary_line'] ?? '', 200);
        $secondary = trim($extra_unit . ' ' . $unit);
        if ($secondary !== '' && preg_match('/\s+' . preg_quote($secondary, '/') . '$/iD', $street, $matched, PREG_OFFSET_CAPTURE)) {
            $street = substr($street, 0, $matched[0][1]);
        } elseif ($secondary !== '' && strcasecmp($line2, $secondary) !== 0) {
            return self::result('manual_review', 'We could not confirm how to format the unit number. Request manual review.');
        }
        if ($line2 !== '' && strcasecmp($line2, $secondary) !== 0) {
            return self::result('manual_review', 'We could not confirm how to format the second address line. Request manual review.');
        }
        if ($address['address_2'] !== '' && $secondary === '') {
            return self::result('secondary_invalid', 'The apartment, suite, or unit could not be confirmed. Check the unit or request manual review.');
        }
        $zip = $components['zip_code'] ?? '';
        $plus4 = $components['zip_code_plus_4'] ?? '';
        $city = self::field($components['city'] ?? '', 200);
        $state = self::field($components['state'] ?? '', 50);
        if ($street === '' || $city === '' || $state === '' || !is_string($zip) || !preg_match('/^\d{5}$/D', $zip)
            || !is_string($plus4) || ($plus4 !== '' && !preg_match('/^\d{4}$/D', $plus4))
            || $street !== self::field($street, 120) || $secondary !== self::field($secondary, 120) || $city !== self::field($city, 120)) {
            return self::result('unavailable', 'The verification result was incomplete. Retry or request manual review.');
        }
        $normalized = self::postal_address([
            'address1' => $street, 'address2' => $secondary, 'city' => $city,
            'state' => $state, 'postcode' => $zip . ($plus4 !== '' ? '-' . $plus4 : ''),
            'country' => 'US',
        ]);
        if (!self::allowed_region($normalized['state'])) {
            return self::result('carrier_unavailable', 'Shipping service is unavailable for the standardized destination.');
        }

        $record = self::field($components['record_type'] ?? '', 24);
        $postal_types = [$record, $components['zip_code_type'] ?? '', $components['carrier_route_type'] ?? ''];
        $po_box = in_array('po_box', $postal_types, true) || ($components['po_box_only_flag'] ?? '') === 'Y'
            || in_array('PB', $footnotes, true) || (bool) preg_match('/\bPO BOX\b/i', $street);
        $military = in_array($normalized['state'], self::MILITARY, true) || in_array('military', $postal_types, true) || in_array('F1', $footnotes, true);
        $general = in_array('general_delivery', $postal_types, true) || in_array('G1', $footnotes, true) || stripos($street, 'GENERAL DELIVERY') !== false;
        $postal_only = $po_box || $military || $general || ($analysis['dpv_throwback'] ?? '') === 'Y';
        $evidence = [
            'provider' => 'Lob', 'verified_at' => gmdate('c'), 'dpv' => 'Y',
            'vacant' => 'N', 'no_stat' => 'N', 'record_type' => $record,
            'classification' => self::field($components['address_type'] ?? '', 24),
            'po_box' => $po_box, 'military' => $military, 'general_delivery' => $general,
            'carrier_status' => $postal_only ? 'postal_only' : 'eligible_for_rate_check',
            'original' => $address, 'address' => $normalized,
        ];
        $final_key = self::address_key($normalized);
        if (!hash_equals(self::address_key($address), $final_key)) {
            set_transient(self::proposal_key($final_key), $evidence, 15 * MINUTE_IN_SECONDS);
            return self::result('correction', 'Review and confirm the recommended address before continuing.', $normalized);
        }
        return self::store_verified($final_key, $evidence);
    }
}
