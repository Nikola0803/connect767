<?php
/**
 * Plugin Name: Connect767 CMS
 * Plugin URI: https://connect767.com
 * Description: Content management, REST API, auth, and WooCommerce checkout bridge for the Connect767 headless React frontend. Registers the Listing and Uniform Template custom post types, exposes the connect767/v1 REST namespace (auth, AI matching, listing submissions, uniform quotes, headless checkout), and includes a one-click sample content importer matching the frontend's local fixture data.
 * Version: 2.12.25
 * Author: Connect767
 * Text Domain: connect767-cms
 * Requires PHP: 7.4
 * Requires at least: 6.0
 *
 * WooCommerce is a soft dependency: shop/checkout routes only activate if
 * WooCommerce is active. Everything else (listings, blog, uniforms, auth)
 * works standalone.
 */

if (!defined('ABSPATH')) {
    exit; // No direct access.
}

define('C767_VERSION', '2.12.25');
define('C767_PLUGIN_FILE', __FILE__);
define('C767_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('C767_PLUGIN_URL', plugin_dir_url(__FILE__));

/**
 * Build links to the public React frontend from WordPress emails.
 *
 * Headless installs commonly keep WordPress on an `admin.` subdomain. When a
 * dedicated URL has not been configured, using home_url() directly sends
 * customers to a WordPress route that does not exist. Prefer the explicit
 * constant or option, otherwise remove the conventional admin subdomain.
 */
function c767_frontend_url($path = '/')
{
    $configured = defined('C767_FRONTEND_URL') && C767_FRONTEND_URL
        ? C767_FRONTEND_URL
        : get_option('c767_frontend_url', '');
    $base = $configured ? untrailingslashit(esc_url_raw($configured)) : '';

    if (!$base) {
        $home = untrailingslashit(home_url());
        $host = strtolower((string) wp_parse_url($home, PHP_URL_HOST));

        if ($host && strpos($host, 'admin.') === 0) {
            $scheme = (string) wp_parse_url($home, PHP_URL_SCHEME);
            $port = wp_parse_url($home, PHP_URL_PORT);
            $base = ($scheme ?: 'https') . '://' . substr($host, 6) . ($port ? ':' . (int) $port : '');
        } else {
            $base = $home;
        }
    }

    $base = untrailingslashit((string) apply_filters('c767_frontend_url', $base));
    return $base . '/' . ltrim((string) $path, '/');
}

/** Allow safe redirects from the WordPress host to the public frontend. */
function c767_allow_frontend_redirect_host($hosts)
{
    $frontend_host = (string) wp_parse_url(c767_frontend_url('/'), PHP_URL_HOST);
    if ($frontend_host && !in_array($frontend_host, $hosts, true)) {
        $hosts[] = $frontend_host;
    }
    return $hosts;
}
add_filter('allowed_redirect_hosts', 'c767_allow_frontend_redirect_host');

/**
 * Keep links from previously delivered message emails working. Older plugin
 * versions linked to /messages on the WordPress admin host.
 */
function c767_redirect_legacy_messages_link()
{
    $request_path = (string) wp_parse_url(isset($_SERVER['REQUEST_URI']) ? wp_unslash($_SERVER['REQUEST_URI']) : '', PHP_URL_PATH);
    if (untrailingslashit($request_path) !== '/messages') {
        return;
    }

    $url = c767_frontend_url('/messages');
    $thread_id = isset($_GET['thread']) ? absint(wp_unslash($_GET['thread'])) : 0;
    if ($thread_id) {
        $url = add_query_arg('thread', $thread_id, $url);
    }

    wp_safe_redirect($url, 302, 'Connect767');
    exit;
}
add_action('template_redirect', 'c767_redirect_legacy_messages_link');

/**
 * Autoload the plugin's own includes. Kept intentionally simple (no
 * Composer dependency) so the plugin works by just uploading the folder,
 * no build step required.
 */
function c767_require_includes()
{
    $includes = [
        'includes/class-security-hardening.php',
        'includes/class-cors.php',
        'includes/class-jwt.php',
        'includes/class-social-database.php',
        'includes/class-post-types.php',
        'includes/class-meta-fields.php',
        'includes/class-rest-auth.php',
        'includes/class-rest-account-state.php',
        'includes/class-rest-match.php',
        'includes/class-rest-listings.php',
        'includes/class-rest-listing-reviews.php',
        'includes/class-rest-bookings.php',
        'includes/class-rest-messages.php',
        'includes/class-rest-community.php',
        'includes/class-rest-uniform-quotes.php',
        'includes/class-rest-product-quotes.php',
        'includes/class-ready-made-artwork.php',
        'includes/class-us-shipping-address.php',
        'includes/class-us-address-admin.php',
        'includes/class-woocommerce.php',
        'includes/class-checkout-branding.php',
        'includes/class-stripe-checkout.php',
        'includes/class-paypal-checkout.php',
        'includes/class-uniform-checkout.php',
        'includes/class-design-studio-security.php',
        'includes/class-stripe-listing-checkout.php',
        'includes/class-rest-vendor-products.php',
        'includes/class-admin-dashboard.php',
        'includes/class-marketing-growth.php',
        'includes/class-marketing-strategy.php',
        'includes/class-campaign-workspace.php',
        'includes/class-listing-review.php',
        'includes/class-notifications.php',
        'includes/class-importer.php',
        'includes/class-experience-cron.php',
    ];

    foreach ($includes as $file) {
        $path = C767_PLUGIN_DIR . $file;
        if (file_exists($path)) {
            require_once $path;
        }
    }
}
c767_require_includes();

/**
 * Boot every module. Each class exposes a static init() that wires its own
 * hooks — keeps this file a plain manifest, easy to see everything the
 * plugin does at a glance.
 */
function c767_init_plugin()
{
    C767_Security_Hardening::init();
    C767_JWT::init();
    C767_CORS::init();
    C767_Social_Database::init();
    C767_Post_Types::init();
    C767_Meta_Fields::init();
    C767_REST_Auth::init();
    C767_REST_Account_State::init();
    C767_REST_Match::init();
    C767_REST_Listings::init();
    C767_Rest_Listing_Reviews::init();
    C767_Rest_Bookings::init();
    C767_REST_Messages::init();
    C767_REST_Community::init();
    C767_REST_Uniform_Quotes::init();
    C767_REST_Product_Quotes::init();
    C767_US_Shipping_Address::init();
    C767_US_Address_Admin::init();
    C767_WooCommerce::init();
    C767_Checkout_Branding::init();
    C767_Stripe_Checkout::init();
    C767_PayPal_Checkout::init();
    C767_Uniform_Checkout::init();
    C767_Design_Studio_Security::init();
    C767_Stripe_Listing_Checkout::init();
    C767_Rest_Vendor_Products::init();
    C767_Admin_Dashboard::init();
    C767_Marketing_Growth::init();
    C767_Marketing_Strategy::init();
    C767_Campaign_Workspace::init();
    C767_Listing_Review::init();
    C767_Notifications::init();
    C767_Importer::init();
    C767_Experience_Cron::init();
}
add_action('plugins_loaded', 'c767_init_plugin');

/**
 * Flush rewrite rules on activation/deactivation so the new CPT permalinks
 * and REST routes work immediately without needing a manual visit to
 * Settings > Permalinks.
 */
function c767_activate()
{
    c767_require_includes();
    C767_Post_Types::register_post_types();
    C767_Post_Types::register_taxonomies();
    C767_Social_Database::install();
    C767_Design_Studio_Security::install();
    C767_Marketing_Growth::install();
    C767_Marketing_Strategy::install();
    C767_Campaign_Workspace::install();
    flush_rewrite_rules();
}
register_activation_hook(__FILE__, 'c767_activate');

function c767_deactivate()
{
    if (class_exists('C767_Notifications')) {
        C767_Notifications::clear_profile_reminder_schedule();
    }
    if (class_exists('C767_Marketing_Growth')) {
        C767_Marketing_Growth::deactivate();
    }
    wp_clear_scheduled_hook('c767_us_address_review_cleanup');
    flush_rewrite_rules();
}
register_deactivation_hook(__FILE__, 'c767_deactivate');
