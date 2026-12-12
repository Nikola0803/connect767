<?php
/**
 * Auth endpoints under connect767/v1 — register (WP core has no REST
 * registration endpoint) and login (issues our own JWT rather than
 * depending on a third-party JWT plugin, so this works from a plain
 * plugin install with zero extra configuration).
 *
 * Matches src/lib/authClient.js in the frontend:
 *   POST /connect767/v1/auth/register  { name, email, password } for buyers
 *   POST /connect767/v1/auth/login     { email, password }
 *   POST /connect767/v1/auth/forgot-password { email }
 *   POST /connect767/v1/auth/reset-password  { login, key, password }
 *   GET  /connect767/v1/auth/me        (Authorization: Bearer <token>)
 * Business registration is completed through the listing submission endpoint.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_REST_Auth
{
    const NAMESPACE_ = 'connect767/v1';

    private static function rate_limit($scope, $limit, $window)
    {
        $address = sanitize_text_field((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
        $key = 'c767_auth_rate_' . md5($scope . '|' . $address);
        $count = (int) get_transient($key);
        if ($count >= $limit) {
            return new WP_Error(
                'c767_auth_rate_limit',
                'Too many attempts. Please wait a few minutes and try again.',
                ['status' => 429]
            );
        }
        set_transient($key, $count + 1, $window);
        return true;
    }

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/auth/register', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'register'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/auth/login', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'login'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/auth/forgot-password', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'forgot_password'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/auth/reset-password', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'reset_password'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/auth/me', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'me'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::NAMESPACE_, '/auth/logout', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'logout'],
            'permission_callback' => [__CLASS__, 'is_authenticated'],
        ]);
    }

    public static function register(WP_REST_Request $request)
    {
        if (sanitize_key($request->get_param('accountType')) === 'business') {
            return new WP_Error('c767_listing_required', 'Submit a completed listing to create a business account.', ['status' => 400]);
        }

        $limited = self::limit_registration_attempt();
        if (is_wp_error($limited)) {
            return $limited;
        }

        $fields = self::validate_registration($request->get_param('name'), $request->get_param('email'), $request->get_param('password'));
        if (is_wp_error($fields)) {
            return $fields;
        }

        $user_id = self::insert_registration_user($fields, 'customer');
        if (is_wp_error($user_id)) {
            return $user_id;
        }

        return rest_ensure_response(self::registration_session($user_id, 'customer'));
    }

    public static function limit_registration_attempt()
    {
        return self::rate_limit('register', 5, HOUR_IN_SECONDS);
    }

    public static function validate_registration($name, $email, $password)
    {
        $name = sanitize_text_field($name);
        $email = sanitize_email(is_scalar($email) ? (string) $email : '');
        $password = is_scalar($password) ? (string) $password : '';

        if (!$name || !$email || !$password) {
            return new WP_Error('c767_missing_fields', 'Name, email, and password are required.', ['status' => 400]);
        }
        if (!is_email($email)) {
            return new WP_Error('c767_invalid_email', 'Please enter a valid email address.', ['status' => 400]);
        }
        if (email_exists($email)) {
            return new WP_Error('c767_email_exists', 'An account with that email already exists.', ['status' => 409]);
        }
        if (strlen($password) < 8) {
            return new WP_Error('c767_weak_password', 'Password must be at least 8 characters.', ['status' => 400]);
        }

        return ['name' => $name, 'email' => $email, 'password' => $password];
    }

    /** Create the account without dispatching Connect767 registration notifications. */
    public static function insert_registration_user(array $fields, $account_type)
    {
        global $wpdb;

        // WordPress does not enforce unique email addresses in the database.
        // Claim a short lease on the unique option name across both registration routes.
        $lock = 'c767_registration_lock_' . hash_hmac('sha256', strtolower($fields['email']), wp_salt('auth'));
        $lease = (time() + 2 * MINUTE_IN_SECONDS) . ':' . wp_generate_uuid4();
        $wpdb->query($wpdb->prepare(
            "DELETE FROM {$wpdb->options} WHERE option_name = %s AND option_value < %s",
            $lock,
            time() . ':'
        ));
        $claimed = $wpdb->query($wpdb->prepare(
            "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')",
            $lock,
            $lease
        ));
        if ($claimed !== 1) {
            return new WP_Error('c767_registration_in_progress', 'Please wait a moment and try again.', ['status' => 409]);
        }

        try {
            if (email_exists($fields['email'])) {
                return new WP_Error('c767_email_exists', 'An account with that email already exists.', ['status' => 409]);
            }

            $user_id = wp_insert_user([
                'user_login' => self::unique_username_from_email($fields['email']),
                'user_email' => $fields['email'],
                'user_pass' => $fields['password'],
                'display_name' => $fields['name'],
                'first_name' => $fields['name'],
                'role' => 'subscriber',
                'meta_input' => ['c767_account_type' => $account_type],
            ]);

            if (is_wp_error($user_id)) {
                return new WP_Error('c767_registration_failed', $user_id->get_error_message(), ['status' => 400]);
            }

            return (int) $user_id;
        } finally {
            $wpdb->query($wpdb->prepare(
                "DELETE FROM {$wpdb->options} WHERE option_name = %s AND option_value = %s",
                $lock,
                $lease
            ));
        }
    }

    /** Complete registration only after the account can be returned to its owner. */
    public static function registration_session($user_id, $account_type)
    {
        do_action('c767_user_registered', $user_id, $account_type);
        $user = get_user_by('id', $user_id);
        return [
            'token' => C767_JWT::issue(['user_id' => $user_id]),
            'user' => self::format_user($user),
        ];
    }

    public static function login(WP_REST_Request $request)
    {
        $limited = self::rate_limit('login', 30, 5 * MINUTE_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $email = sanitize_email($request->get_param('email'));
        $password = (string) $request->get_param('password');

        if (!$email || !$password) {
            return new WP_Error('c767_missing_fields', 'Email and password are required.', ['status' => 400]);
        }

        $user = get_user_by('email', $email);
        $username = $user ? $user->user_login : $email;

        $result = wp_authenticate($username, $password);
        if (is_wp_error($result)) {
            return new WP_Error('c767_invalid_credentials', 'Incorrect email or password.', ['status' => 401]);
        }

        return rest_ensure_response([
            'token' => C767_JWT::issue(['user_id' => $result->ID]),
            'user' => self::format_user($result),
        ]);
    }

    /**
     * Sends a password-reset email without revealing whether an address is
     * registered. Keeping the response identical prevents account discovery.
     */
    public static function forgot_password(WP_REST_Request $request)
    {
        $email = sanitize_email((string) $request->get_param('email'));
        $response = [
            'message' => 'If an account exists for that email, a password reset link is on its way.',
        ];

        if (!$email || !is_email($email)) {
            return rest_ensure_response($response);
        }

        // Limit repeated requests without storing the email address itself.
        $rate_key = 'c767_password_reset_' . md5(strtolower($email));
        if (get_transient($rate_key)) {
            return rest_ensure_response($response);
        }
        set_transient($rate_key, 1, MINUTE_IN_SECONDS);

        $user = get_user_by('email', $email);
        if (!$user) {
            return rest_ensure_response($response);
        }

        $key = get_password_reset_key($user);
        if (is_wp_error($key)) {
            error_log('Connect767 password reset key error for user ' . $user->ID . ': ' . $key->get_error_message());
            return rest_ensure_response($response);
        }

        if (!C767_Notifications::send_password_reset($user, $key)) {
            error_log('Connect767 password reset email could not be sent for user ' . $user->ID . '.');
        }

        return rest_ensure_response($response);
    }

    public static function reset_password(WP_REST_Request $request)
    {
        $login = sanitize_user((string) $request->get_param('login'), true);
        $key = sanitize_text_field((string) $request->get_param('key'));
        $password = (string) $request->get_param('password');

        if (!$login || !$key || !$password) {
            return new WP_Error('c767_missing_reset_fields', 'The reset link and new password are required.', ['status' => 400]);
        }
        if (strlen($password) < 8) {
            return new WP_Error('c767_weak_password', 'Password must be at least 8 characters.', ['status' => 400]);
        }

        $user = check_password_reset_key($key, $login);
        if (is_wp_error($user)) {
            return new WP_Error(
                'c767_invalid_reset_key',
                'This password reset link is invalid or has expired. Please request a new one.',
                ['status' => 400]
            );
        }

        reset_password($user, $password);

        return rest_ensure_response([
            'message' => 'Your password has been reset. You can now sign in.',
        ]);
    }

    public static function me(WP_REST_Request $request)
    {
        $user = self::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        return rest_ensure_response(['user' => self::format_user($user)]);
    }

    public static function is_authenticated(WP_REST_Request $request)
    {
        $user = self::user_from_request($request);
        return is_wp_error($user) ? $user : true;
    }

    public static function logout(WP_REST_Request $request)
    {
        $user = self::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        C767_JWT::revoke_user($user->ID);
        return rest_ensure_response(['loggedOut' => true]);
    }

    /**
     * Resolves the current user from a Bearer token. Other route classes
     * (listings, uniform quotes) call this to require authentication.
     * Returns a WP_User on success, WP_Error on failure.
     */
    public static function user_from_request(WP_REST_Request $request)
    {
        $token = C767_JWT::bearer_token_from_request($request);
        if (!$token) {
            return new WP_Error('c767_no_token', 'Authorization required.', ['status' => 401]);
        }

        $payload = C767_JWT::verify($token);
        if (is_wp_error($payload)) {
            return $payload;
        }

        $user = get_user_by('id', $payload['user_id'] ?? 0);
        if (!$user) {
            return new WP_Error('c767_user_not_found', 'User no longer exists.', ['status' => 401]);
        }

        return $user;
    }

    private static function format_user($user)
    {
        $profile_photo = self::profile_photo_for_user($user->ID);
        return [
            'id' => $user->ID,
            'name' => $user->display_name,
            'email' => $user->user_email,
            'accountType' => get_user_meta($user->ID, 'c767_account_type', true) ?: 'customer',
            'profilePhoto' => $profile_photo['url'],
            'profilePhotoPosition' => $profile_photo['position'],
            'profilePhotoZoom' => $profile_photo['zoom'],
            'profilePhotoFallback' => $profile_photo['fallback_url'],
            'profilePhotoFallbackPosition' => $profile_photo['fallback_position'],
            'profilePhotoFallbackZoom' => $profile_photo['fallback_zoom'],
        ];
    }

    /**
     * Resolve the account avatar saved from the listing form. Existing users
     * are migrated lazily from their most recently edited listing, so their
     * header photo appears immediately after this plugin update without
     * requiring them to re-upload it.
     */
    private static function profile_photo_for_user($user_id)
    {
        $url = esc_url_raw((string) get_user_meta($user_id, 'c767_profile_photo_url', true));
        $position = sanitize_text_field((string) get_user_meta($user_id, 'c767_profile_photo_position', true));
        $zoom = (float) get_user_meta($user_id, 'c767_profile_photo_zoom', true);
        $fallback_url = '';
        $fallback_position = 'center';
        $fallback_zoom = 1;

        if ($url === '') {
            $listing_ids = get_posts([
                'post_type' => 'listing',
                'post_status' => ['publish', 'pending', 'draft'],
                'author' => $user_id,
                'posts_per_page' => 5,
                'orderby' => 'modified',
                'order' => 'DESC',
                'fields' => 'ids',
                'meta_query' => [[
                    'key' => 'logo',
                    'compare' => 'EXISTS',
                ]],
            ]);

            foreach ($listing_ids as $listing_id) {
                $candidate = esc_url_raw((string) get_post_meta($listing_id, 'logo', true));
                if ($candidate === '') {
                    continue;
                }
                $url = $candidate;
                $position = sanitize_text_field((string) get_post_meta($listing_id, 'logo_position', true));
                $zoom = (float) get_post_meta($listing_id, 'logo_zoom', true);
                update_user_meta($user_id, 'c767_profile_photo_url', $url);
                update_user_meta($user_id, 'c767_profile_photo_position', $position ?: 'center');
                update_user_meta($user_id, 'c767_profile_photo_zoom', $zoom ?: 1);
                break;
            }
        }

        // A cover is a useful account avatar when no dedicated Profile Photo
        // exists. Keep it as a separate fallback too, so the React header can
        // recover if a previously saved profile-photo URL no longer loads.
        $cover_listing_ids = get_posts([
            'post_type' => 'listing',
            'post_status' => ['publish', 'pending', 'draft'],
            'author' => $user_id,
            'posts_per_page' => 5,
            'orderby' => 'modified',
            'order' => 'DESC',
            'fields' => 'ids',
            'meta_query' => [[
                'key' => '_thumbnail_id',
                'compare' => 'EXISTS',
            ]],
        ]);

        foreach ($cover_listing_ids as $listing_id) {
            $candidate = esc_url_raw((string) get_the_post_thumbnail_url($listing_id, 'large'));
            if ($candidate === '') {
                continue;
            }
            $fallback_url = $candidate;
            $fallback_position = sanitize_text_field((string) get_post_meta($listing_id, 'cover_position', true)) ?: 'center';
            $fallback_zoom = (float) get_post_meta($listing_id, 'cover_zoom', true) ?: 1;
            break;
        }

        if ($url === '' && $fallback_url !== '') {
            $url = $fallback_url;
            $position = $fallback_position;
            $zoom = $fallback_zoom;
        }

        return [
            'url' => $url,
            'position' => $position ?: 'center',
            'zoom' => max(1, min(2.5, $zoom ?: 1)),
            'fallback_url' => $fallback_url,
            'fallback_position' => $fallback_position ?: 'center',
            'fallback_zoom' => max(1, min(2.5, $fallback_zoom ?: 1)),
        ];
    }

    private static function unique_username_from_email($email)
    {
        $base = sanitize_user(current(explode('@', $email)), true) ?: 'user';
        $username = $base;
        $i = 1;
        while (username_exists($username)) {
            $username = $base . $i;
            $i++;
        }
        return $username;
    }
}
