<?php
/**
 * Plugin Name: Connect767 CMS
 * Plugin URI: https://connect767.com
 * Description: Content management, REST API, auth, and WooCommerce checkout bridge for the Connect767 headless React frontend. Registers the Listing and Uniform Template custom post types, exposes the connect767/v1 REST namespace (auth, AI matching, listing submissions, uniform quotes, headless checkout), and includes a one-click sample content importer matching the frontend's local fixture data.
 * Version: 2.17.15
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

// Refuse a second installation before loading any shared functions or classes.
if (defined('C767_PLUGIN_FILE')) {
    if (C767_PLUGIN_FILE !== __FILE__) {
        register_activation_hook(__FILE__, static function () {
            wp_die(
                esc_html__('Connect767 CMS is already active. Update the existing plugin in place before activating another copy.', 'connect767-cms'),
                esc_html__('Connect767 CMS already active', 'connect767-cms'),
                ['response' => 409, 'back_link' => true]
            );
        });
    }

    return;
}

define('C767_VERSION', '2.17.15');
define('C767_PLUGIN_FILE', __FILE__);
define('C767_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('C767_PLUGIN_URL', plugin_dir_url(__FILE__));

require_once C767_PLUGIN_DIR . 'includes/plugin-bootstrap.php';
