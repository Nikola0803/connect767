<?php
/** Run against a disposable local WordPress database with outbound HTTP blocked. */
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL) {
    throw new RuntimeException('The Classified network fixture requires an offline local WordPress instance.');
}

add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
update_option('c767_stripe_secret_key', 'sk_test_classified_network_fixture');
update_option('c767_paypal_client_id', 'classified-network-sandbox-client');
update_option('c767_paypal_secret', 'classified-network-sandbox-secret');
update_option('c767_paypal_sandbox', '1');

$check = static function (bool $condition, string $label): void {
    if (!$condition) {
        throw new RuntimeException($label);
    }
    echo 'PASS ' . $label . PHP_EOL;
};
$call = static function (string $path, array $params, int $user, string $method = 'POST'): WP_REST_Response {
    wp_set_current_user(0);
    $request = new WP_REST_Request($method, '/connect767/v1' . $path);
    if ($method === 'GET') {
        $request->set_query_params($params);
    } else {
        $request->set_body_params($params);
    }
    if ($user) {
        $request->set_header('Authorization', 'Bearer ' . C767_JWT::issue(['user_id' => $user]));
    }
    return rest_do_request($request);
};
$expect_success = static function (WP_REST_Response $response, string $operation): array {
    if ($response->get_status() >= 400) {
        throw new RuntimeException($operation . ': ' . wp_json_encode($response->get_data()));
    }
    return $response->get_data();
};

$stripe = [];
$paypal = [];
$paypal_captures = 0;
$offline_response = static function (array $payload, int $status = 200): array {
    return ['headers' => [], 'body' => wp_json_encode($payload), 'response' => ['code' => $status, 'message' => 'Fixture'], 'cookies' => []];
};
add_filter('pre_http_request', static function ($pre, array $args, string $url) use (&$stripe, &$paypal, &$paypal_captures, $offline_response) {
    $method = $args['method'] ?? 'GET';
    $hostname = wp_parse_url($url, PHP_URL_HOST);
    $path = wp_parse_url($url, PHP_URL_PATH);
    if ($hostname === 'api.stripe.com') {
        if ($method === 'POST' && $path === '/v1/payment_intents') {
            $request = (array) $args['body'];
            if ((int) ($request['amount'] ?? 0) !== 4000 || ($request['currency'] ?? '') !== 'usd') {
                throw new RuntimeException('The Classified Stripe charge must be set server-side to 40 USD.');
            }
            $id = 'pi_classified_network_' . (count($stripe) + 1);
            $stripe[$id] = [
                'id' => $id,
                'client_secret' => $id . '_secret_fixture',
                'status' => 'requires_payment_method',
                'amount' => 4000,
                'amount_received' => 0,
                'currency' => 'usd',
                'metadata' => $request['metadata'],
            ];
            return $offline_response($stripe[$id]);
        }
        if ($method === 'GET' && preg_match('#^/v1/payment_intents/(pi_classified_network_\d+)$#D', $path, $match) && isset($stripe[$match[1]])) {
            return $offline_response($stripe[$match[1]]);
        }
    }
    if ($hostname === 'api-m.sandbox.paypal.com') {
        if ($method === 'POST' && $path === '/v1/oauth2/token') {
            return $offline_response(['access_token' => 'classified-network-sandbox-token']);
        }
        if ($method === 'POST' && $path === '/v2/checkout/orders') {
            $unit = json_decode($args['body'], true)['purchase_units'][0];
            if (($unit['amount']['value'] ?? '') !== '40.00' || ($unit['amount']['currency_code'] ?? '') !== 'USD') {
                throw new RuntimeException('The Classified PayPal charge must be set server-side to 40 USD.');
            }
            $id = 'CLASSIFIED-NETWORK-' . (count($paypal) + 1);
            $paypal[$id] = ['id' => $id, 'status' => 'CREATED', 'purchase_units' => [$unit]];
            return $offline_response($paypal[$id], 201);
        }
        if (preg_match('#^/v2/checkout/orders/(CLASSIFIED-NETWORK-\d+)(/capture)?$#D', $path, $match) && isset($paypal[$match[1]])) {
            $order = $paypal[$match[1]];
            if ($method === 'GET' && empty($match[2])) {
                return $offline_response($order);
            }
            if ($method === 'POST' && ($match[2] ?? '') === '/capture') {
                $paypal_captures++;
                if ($order['status'] === 'VOIDED') {
                    return $offline_response(['name' => 'UNPROCESSABLE_ENTITY', 'message' => 'Order is voided.'], 422);
                }
                return $offline_response($order, 201);
            }
        }
    }
    return new WP_Error('classified_network_fixture_offline', 'The fixture blocks all other HTTP requests.');
}, PHP_INT_MAX, 3);

$make_user = static function (string $label): int {
    $id = wp_insert_user([
        'user_login' => 'classified-network-fixture-' . $label,
        'user_email' => 'classified-network-fixture-' . $label . '@example.test',
        'user_pass' => wp_generate_password(),
        'role' => 'subscriber',
    ]);
    if (is_wp_error($id)) {
        throw new RuntimeException($id->get_error_message());
    }
    return $id;
};
$make_listing = static function (int $user, string $title, string $tier = 'Free', string $status = 'publish'): int {
    $id = wp_insert_post([
        'post_type' => 'listing', 'post_status' => $status, 'post_title' => $title, 'post_author' => $user,
        'meta_input' => [
            'tier' => $tier,
            'payment_status' => $tier === 'Free' ? 'n/a' : 'unpaid',
            '_c767_listing_submission_setup' => $status === 'publish' ? 'finished' : 'ready',
        ],
    ], true);
    if (is_wp_error($id)) {
        throw new RuntimeException($id->get_error_message());
    }
    return $id;
};

$owner = $make_user('owner');
$peer = $make_user('peer');
$peer_id = $make_listing($peer, 'Classified fixture professional peer');
$expect_success($call('/network/settings', ['actorId' => $peer_id, 'type' => 'personal'], $peer), 'Set peer professional identity');

$payments = [];
$submissions = [];
add_action('c767_listing_payment_confirmed', static function (int $listing_id) use (&$payments): void {
    $payments[$listing_id] = ($payments[$listing_id] ?? 0) + 1;
}, 5);
add_action('c767_listing_submitted', static function (int $listing_id) use (&$submissions): void {
    $submissions[$listing_id] = ($submissions[$listing_id] ?? 0) + 1;
}, 5);

$seed_audience = static function (int $listing_id) use ($call, $expect_success, $owner, $peer, $peer_id): void {
    $expect_success($call('/network/settings', ['actorId' => $listing_id, 'type' => 'personal'], $owner), 'Set listing professional identity');
    $expect_success($call('/network/action', ['actorId' => $peer_id, 'profileId' => $listing_id, 'action' => 'follow'], $peer), 'Follow the Free listing');
    $expect_success($call('/network/action', ['actorId' => $peer_id, 'profileId' => $listing_id, 'action' => 'connect'], $peer), 'Request a professional connection');
    $expect_success($call('/network/action', ['actorId' => $listing_id, 'profileId' => $peer_id, 'action' => 'accept'], $owner), 'Accept the professional connection');
};
$audience = static function (int $listing_id) use ($peer, $peer_id): array {
    global $wpdb;
    $follows = C767_Network_Storage::table('follows');
    $connections = C767_Network_Storage::table('connections');
    return [
        $wpdb->get_row($wpdb->prepare("SELECT * FROM $follows WHERE follower_user_id = %d AND follower_listing_id = %d AND subject_id = %d", $peer, $peer_id, $listing_id), ARRAY_A),
        $wpdb->get_row($wpdb->prepare("SELECT * FROM $connections WHERE profile_low = %d AND profile_high = %d", min($peer_id, $listing_id), max($peer_id, $listing_id)), ARRAY_A),
    ];
};
$expect_public = static function (int $id, string $tier, array $before, string $label) use ($check, $audience, $call, $peer, $peer_id, $expect_success): void {
    $data = $expect_success($call('/network/status', ['ids' => (string) $id, 'actorId' => $peer_id], $peer, 'GET'), 'Read the public listing’s network status');
    $status = ((array) ($data['profiles'] ?? []))[$id] ?? [];
    $check(get_post_status($id) === 'publish' && get_post_meta($id, 'tier', true) === $tier
        && get_post_meta($id, 'payment_status', true) === ($tier === 'Free' ? 'n/a' : 'paid')
        && ($status['followers'] ?? null) === 1 && ($status['viewerFollowing'] ?? false)
        && ($status['connectionState'] ?? '') === 'connected' && $audience($id) === $before, $label);
};
$upgrade = static function (int $id) use ($call, $check, $expect_success, $owner): void {
    $response = $expect_success($call("/listings/$id/tier", ['tier' => 'classified'], $owner), 'Request the Classified upgrade');
    $check(($response['paymentRequired'] ?? false) === true, 'An owner’s upgrade requires provider payment');
};
$list_payment = static function (string $operation, int $id) use ($call, $owner): WP_REST_Response {
    return $call('/listings/' . $operation, ['listingId' => $id, 'status' => 'paid'], $owner);
};

$stripe_id = $make_listing($owner, 'Stripe Classified upgrade fixture');
$seed_audience($stripe_id);
$stripe_before = $audience($stripe_id);
$check((bool) $stripe_before[0] && ($stripe_before[1]['state'] ?? '') === 'connected', 'The published Free listing begins with a stored follow and connection');
$upgrade($stripe_id);
$expect_public($stripe_id, 'Free', $stripe_before, 'Opening Stripe checkout preserves the published Free listing and original audience');
$stripe_intent = $expect_success($list_payment('payment-intent', $stripe_id), 'Create a sandbox Stripe intent');
$intent_id = array_key_last($stripe);
$check(!empty($stripe_intent['clientSecret']) && $intent_id !== null, 'The Free listing can open a sandbox Stripe payment');
foreach (['processing', 'requires_payment_method', 'canceled'] as $status) {
    $stripe[$intent_id]['status'] = $status;
    $response = $expect_success($list_payment('payment-confirm', $stripe_id), 'Check Stripe state ' . $status);
    $check(($response['status'] ?? '') === $status, 'Stripe tells the server it is ' . $status . ' despite the client claiming payment');
    $expect_public($stripe_id, 'Free', $stripe_before, 'Stripe ' . $status . ' keeps the Free listing and audience intact');
}
$expect_success($list_payment('payment-intent', $stripe_id), 'Retry a canceled Stripe payment');
$intent_id = array_key_last($stripe);
$stripe[$intent_id]['status'] = 'succeeded';
$stripe[$intent_id]['amount_received'] = 3999;
$wrong_stripe = $list_payment('payment-confirm', $stripe_id);
$check(($wrong_stripe->get_data()['status'] ?? '') !== 'paid', 'A succeeded Stripe intent for the wrong received amount is rejected');
$expect_public($stripe_id, 'Free', $stripe_before, 'A mismatched Stripe confirmation preserves the Free listing and audience');
$stripe[$intent_id]['amount_received'] = 4000;
$stripe_paid = $expect_success($list_payment('payment-confirm', $stripe_id), 'Confirm paid sandbox Stripe intent');
$stripe_repeat = $expect_success($list_payment('payment-confirm', $stripe_id), 'Repeat confirmation of paid Stripe intent');
$check(($stripe_paid['status'] ?? '') === 'paid' && $stripe_paid === $stripe_repeat
    && ($payments[$stripe_id] ?? 0) === 1 && empty($submissions[$stripe_id]), 'Verified Stripe payment is applied once without resubmitting the listing');
$expect_public($stripe_id, 'Classified', $stripe_before, 'A confirmed Stripe upgrade applies Classified and preserves the original audience');
wp_update_post(['ID' => $stripe_id, 'post_status' => 'draft'], true);
$list_payment('payment-confirm', $stripe_id);
$check(get_post_status($stripe_id) === 'draft' && $audience($stripe_id) === [null, null] && ($payments[$stripe_id] ?? 0) === 1,
    'Reconfirming a paid upgrade does not undo a later deliberate unpublish');

$paypal_id = $make_listing($owner, 'PayPal Classified upgrade fixture');
$seed_audience($paypal_id);
$paypal_before = $audience($paypal_id);
$upgrade($paypal_id);
$paypal_started = $expect_success($list_payment('paypal-order', $paypal_id), 'Create a sandbox PayPal order');
$order_id = $paypal_started['paypalOrderId'];
$expect_public($paypal_id, 'Free', $paypal_before, 'Canceling the PayPal popup before capture leaves the Free listing and audience intact');
$paypal[$order_id]['status'] = 'VOIDED';
$voided = $list_payment('paypal-capture', $paypal_id);
$check(($voided->get_data()['status'] ?? '') !== 'paid', 'A voided PayPal order does not count as payment');
$expect_public($paypal_id, 'Free', $paypal_before, 'PayPal provider cancellation keeps the Free listing and audience intact');

$paypal_started = $expect_success($list_payment('paypal-order', $paypal_id), 'Retry a voided PayPal order');
$order_id = $paypal_started['paypalOrderId'];
$paypal[$order_id]['status'] = 'COMPLETED';
foreach (['DECLINED', 'PENDING'] as $status) {
    $paypal[$order_id]['purchase_units'][0]['payments']['captures'] = [[
        'id' => 'CAPTURE-' . $order_id, 'status' => $status, 'amount' => ['value' => '40.00', 'currency_code' => 'USD'],
    ]];
    $result = $list_payment('paypal-capture', $paypal_id);
    $check(($result->get_data()['status'] ?? '') !== 'paid', 'A completed PayPal order with a ' . strtolower($status) . ' capture is unpaid');
    $expect_public($paypal_id, 'Free', $paypal_before, 'PayPal ' . strtolower($status) . ' keeps the Free listing and audience intact');
}
$paypal[$order_id]['purchase_units'][0]['payments']['captures'][0]['status'] = 'COMPLETED';
$paypal[$order_id]['purchase_units'][0]['payments']['captures'][0]['amount']['value'] = '39.99';
$wrong_paypal = $list_payment('paypal-capture', $paypal_id);
$check(($wrong_paypal->get_data()['status'] ?? '') !== 'paid', 'A completed PayPal capture for the wrong amount is rejected');
$expect_public($paypal_id, 'Free', $paypal_before, 'A mismatched PayPal confirmation preserves the Free listing and audience');
$paypal[$order_id]['purchase_units'][0]['payments']['captures'][0]['amount']['value'] = '40.00';
$paypal_paid = $expect_success($list_payment('paypal-capture', $paypal_id), 'Confirm paid sandbox PayPal capture');
$capture_count = $paypal_captures;
$paypal_repeat = $expect_success($list_payment('paypal-capture', $paypal_id), 'Repeat confirmation of paid PayPal capture');
$check(($paypal_paid['status'] ?? '') === 'paid' && $paypal_paid === $paypal_repeat && $paypal_captures === $capture_count
    && ($payments[$paypal_id] ?? 0) === 1 && empty($submissions[$paypal_id]), 'Verified PayPal payment is applied once without recapturing or resubmitting the listing');
$expect_public($paypal_id, 'Classified', $paypal_before, 'A confirmed PayPal upgrade applies Classified and preserves the original audience');

$draft_id = $make_listing($owner, 'New unpaid Classified submission fixture', 'Classified', 'draft');
$expect_success($list_payment('payment-intent', $draft_id), 'Create a sandbox payment for a new Classified submission');
$intent_id = array_key_last($stripe);
$expect_success($list_payment('payment-confirm', $draft_id), 'Check unpaid new Classified submission');
$check(get_post_status($draft_id) === 'draft' && get_post_meta($draft_id, 'payment_status', true) === 'unpaid', 'An unpaid new Classified submission remains a private draft');
$stripe[$intent_id]['status'] = 'succeeded';
$stripe[$intent_id]['amount_received'] = 4000;
$draft_paid = $expect_success($list_payment('payment-confirm', $draft_id), 'Confirm payment for new Classified submission');
$check(($draft_paid['listingStatus'] ?? '') === 'publish' && ($submissions[$draft_id] ?? 0) === 1, 'A completed new Classified submission still publishes after verified payment');

$cancelled_id = $make_listing($owner, 'Canceled by owner Classified upgrade fixture');
$seed_audience($cancelled_id);
$cancelled_before = $audience($cancelled_id);
$upgrade($cancelled_id);
$expect_success($list_payment('payment-intent', $cancelled_id), 'Open sandbox payment before choosing to stay Free');
$expect_success($call("/listings/$cancelled_id/tier", ['tier' => 'free'], $owner), 'Cancel the pending upgrade by choosing Free');
$expect_public($cancelled_id, 'Free', $cancelled_before, 'Choosing to stay Free cancels the unpaid upgrade and preserves the audience');

foreach (['draft', 'pending', 'deleted'] as $status) {
    $hidden_id = $make_listing($owner, 'Deliberate ' . $status . ' Classified upgrade fixture');
    $seed_audience($hidden_id);
    $upgrade($hidden_id);
    $expect_success($list_payment('payment-intent', $hidden_id), 'Open sandbox payment before a deliberate status change');
    $intent_id = array_key_last($stripe);
    if ($status === 'deleted') {
        wp_delete_post($hidden_id, true);
        $expected = false;
    } else {
        wp_update_post(['ID' => $hidden_id, 'post_status' => $status], true);
        $expected = $status;
    }
    $check($audience($hidden_id) === [null, null], 'Deliberate ' . $status . ' still clears stored relationships');
    $stripe[$intent_id]['status'] = 'succeeded';
    $stripe[$intent_id]['amount_received'] = 4000;
    $list_payment('payment-confirm', $hidden_id);
    $check(get_post_status($hidden_id) === $expected && $audience($hidden_id) === [null, null], 'A later confirmation does not reverse deliberate ' . $status);
}

$manual_id = $make_listing($owner, 'Manually published Free upgrade fixture');
update_post_meta($manual_id, '_c767_listing_submission_setup', 'ready');
update_post_meta($manual_id, 'payment_status', 'paid');
update_post_meta($manual_id, '_c767_stripe_payment_intent', $intent_id);
$seed_audience($manual_id);
$manual_before = $audience($manual_id);
$upgrade($manual_id);
$fresh_payment = $expect_success($list_payment('payment-intent', $manual_id), 'Start a fresh checkout for a previously downgraded Free listing');
$fresh_intent = array_key_last($stripe);
$check($fresh_intent !== $intent_id && !empty($fresh_payment['clientSecret']), 'An old paid intent cannot buy a new upgrade');
$expect_public($manual_id, 'Free', $manual_before, 'An old receipt does not change the Free plan or audience');
wp_update_post(['ID' => $manual_id, 'post_status' => 'draft'], true);
$stripe[$fresh_intent]['status'] = 'succeeded';
$stripe[$fresh_intent]['amount_received'] = 4000;
$list_payment('payment-confirm', $manual_id);
$list_payment('payment-confirm', $manual_id);
$check(get_post_status($manual_id) === 'draft' && empty($submissions[$manual_id]), 'A confirmation replay never republishes a moderated upgrade whose original wizard was left ready');
