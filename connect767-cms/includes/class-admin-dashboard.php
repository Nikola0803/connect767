<?php
/**
 * The "where do I actually manage content" answer: a proper dashboard
 * under the Connect767 admin menu with live counts, a pending-listings
 * queue, and direct links into everything — instead of expecting the
 * admin to already know that Listings/Quote Requests/Products are separate
 * stock WP post-type screens.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_Admin_Dashboard
{
    public static function init()
    {
        add_action('admin_menu', [__CLASS__, 'add_menu'], 5);
    }

    public static function add_menu()
    {
        add_menu_page(
            'Connect767',
            'Connect767',
            'manage_options',
            'connect767-cms',
            [__CLASS__, 'render'],
            'dashicons-store',
            3
        );

        add_submenu_page(
            'connect767-cms',
            'Dashboard',
            'Dashboard',
            'manage_options',
            'connect767-cms',
            [__CLASS__, 'render']
        );

        add_submenu_page(
            'connect767-cms',
            'Booking Payouts',
            'Booking Payouts',
            'manage_options',
            'connect767-booking-payouts',
            [__CLASS__, 'render_booking_payouts']
        );

        add_submenu_page(
            'connect767-cms',
            'Storefront Payouts',
            'Storefront Payouts',
            'manage_options',
            'connect767-storefront-payouts',
            [__CLASS__, 'render_storefront_payouts']
        );

        add_submenu_page(
            'connect767-cms',
            'Community Reports',
            'Community Reports',
            'manage_options',
            'connect767-community-reports',
            [__CLASS__, 'render_community_reports']
        );
    }

    public static function render_community_reports()
    {
        if (!current_user_can('manage_options')) {
            wp_die(esc_html__('You do not have permission to review community reports.', 'connect767-cms'));
        }

        global $wpdb;
        $table = C767_Social_Database::table('reports');
        if (isset($_POST['c767_report_id'], $_POST['c767_report_action'])) {
            $id = absint($_POST['c767_report_id']);
            check_admin_referer('c767_moderate_report_' . $id);
            $action = sanitize_key(wp_unslash($_POST['c767_report_action']));
            if (in_array($action, ['resolved', 'dismissed'], true)) {
                $updated = $wpdb->update(
                    $table,
                    ['status' => $action, 'updated_at' => current_time('mysql', true)],
                    ['id' => $id, 'status' => 'open'],
                    ['%s', '%s'],
                    ['%d', '%s']
                );
                if ($updated === false) {
                    echo '<div class="notice notice-error"><p>The report could not be updated.</p></div>';
                } elseif ($updated) {
                    echo '<div class="notice notice-success is-dismissible"><p>Report updated.</p></div>';
                }
            }
        }

        $base = admin_url('admin.php?page=connect767-community-reports');
        $requested = isset($_GET['status']) ? sanitize_key(wp_unslash($_GET['status'])) : '';
        $statuses = ['open' => 'Open', 'resolved' => 'Resolved', 'dismissed' => 'Dismissed'];
        $status = isset($statuses[$requested]) ? $requested : 'open';
        $page = min(10000, max(1, isset($_GET['paged']) ? absint($_GET['paged']) : 1));
        $limit = 25;
        $rows = (array) $wpdb->get_results($wpdb->prepare(
            "SELECT id, object_type, object_id, reason, details, created_at FROM $table
            WHERE status = %s AND object_type IN ('listing', 'post') ORDER BY created_at DESC, id DESC LIMIT %d OFFSET %d",
            $status,
            $limit + 1,
            ($page - 1) * $limit
        ), ARRAY_A);
        ?>
        <div class="wrap">
            <h1>Community Reports</h1>
            <ul class="subsubsub" aria-label="Report status">
                <?php foreach ($statuses as $key => $name) : ?>
                    <li><a href="<?php echo esc_url(add_query_arg('status', $key, $base)); ?>" <?php if ($key === $status) echo 'class="current" aria-current="page"'; ?>><?php echo esc_html($name); ?></a></li>
                <?php endforeach; ?>
            </ul>
            <table class="widefat striped" style="margin-top:15px;overflow-wrap:anywhere">
                <thead><tr><th>Reported content</th><th>Reason</th><th>Reported</th><th>Review</th></tr></thead>
                <tbody>
                    <?php if (!$rows) : ?><tr><td colspan="4">No reports in this view.</td></tr><?php endif; ?>
                    <?php foreach (array_slice($rows, 0, $limit) as $row) :
                        $post = get_post((int) $row['object_id']);
                        $type = $row['object_type'] === 'listing' ? 'Profile' : 'Community post';
                        $expected_type = $row['object_type'] === 'listing' ? 'listing' : 'community_update';
                        $post = $post && $post->post_type === $expected_type ? $post : null;
                        $link = $post ? get_edit_post_link($post->ID) : '';
                        $title = $post ? get_the_title($post) : 'Content unavailable';
                        ?>
                        <tr>
                            <td><strong><?php echo esc_html($type); ?></strong><br><?php if ($link) : ?><a href="<?php echo esc_url($link); ?>"><?php echo esc_html($title); ?></a><?php else : echo esc_html($title); endif; ?></td>
                            <td><?php echo esc_html(ucfirst($row['reason'])); ?><?php if ($row['details']) : ?><br><?php echo esc_html($row['details']); ?><?php endif; ?></td>
                            <td><?php echo esc_html(get_date_from_gmt($row['created_at'], get_option('date_format') . ' ' . get_option('time_format'))); ?></td>
                            <td>
                                <?php if ($status === 'open') : ?>
                                <form method="post">
                                    <?php wp_nonce_field('c767_moderate_report_' . (int) $row['id']); ?>
                                    <input type="hidden" name="c767_report_id" value="<?php echo esc_attr($row['id']); ?>">
                                    <button type="submit" class="button" name="c767_report_action" value="resolved">Resolve</button>
                                    <button type="submit" class="button" name="c767_report_action" value="dismissed">Dismiss</button>
                                </form>
                                <?php else : echo esc_html($statuses[$status]); endif; ?>
                            </td>
                        </tr>
                    <?php endforeach; ?>
                </tbody>
            </table>
            <p>
                <?php if ($page > 1) : ?><a class="button" href="<?php echo esc_url(add_query_arg(['status' => $status, 'paged' => $page - 1], $base)); ?>">Previous page</a><?php endif; ?>
                <?php if (count($rows) > $limit) : ?><a class="button" href="<?php echo esc_url(add_query_arg(['status' => $status, 'paged' => $page + 1], $base)); ?>">Next page</a><?php endif; ?>
            </p>
        </div>
        <?php
    }

    private static function count($post_type, $status = 'publish')
    {
        $counts = wp_count_posts($post_type);
        return isset($counts->$status) ? (int) $counts->$status : 0;
    }

    public static function render_booking_payouts()
    {
        if (!current_user_can('manage_options')) {
            wp_die(esc_html__('You do not have permission to manage payouts.', 'connect767-cms'));
        }

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_payout_action'])) {
            check_admin_referer('c767_update_booking_payout');
            $booking_id = isset($_POST['booking_id']) ? (int) $_POST['booking_id'] : 0;
            $status = isset($_POST['payout_status']) ? sanitize_key(wp_unslash($_POST['payout_status'])) : '';
            $booking = get_post($booking_id);
            if ($booking && $booking->post_type === 'booking' && in_array($status, ['processing', 'paid'], true)) {
                update_post_meta($booking_id, 'owner_payout_status', $status);
                update_post_meta($booking_id, 'owner_payout_' . $status . '_at', current_time('mysql', true));
                if ($status === 'paid') {
                    do_action('c767_booking_payout_paid', $booking_id);
                }
                echo '<div class="notice notice-success is-dismissible"><p>Payout status updated.</p></div>';
            }
        }

        $booking_ids = get_posts([
            'post_type' => 'booking',
            'post_status' => 'publish',
            'numberposts' => -1,
            'fields' => 'ids',
            'orderby' => 'date',
            'order' => 'DESC',
            'meta_query' => [[
                'key' => 'owner_payout_status',
                'value' => ['requested', 'processing'],
                'compare' => 'IN',
            ]],
        ]);
        ?>
        <div class="wrap">
            <h1 id="c767-booking-payouts-title">Booking Payouts</h1>
            <p class="description">Connect767 retains the recorded 10% service fee. Process only the owner's 90% balance using the verified private destination below.</p>
            <div role="region" aria-labelledby="c767-booking-payouts-title" tabindex="0" style="max-width:100%;overflow-x:auto;margin-top:18px">
            <table class="widefat striped" style="min-width:680px;overflow-wrap:anywhere">
                <thead><tr><th>Booking</th><th>Listing owner</th><th>Accounting</th><th>Private payout destination</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                <?php if (empty($booking_ids)) : ?>
                    <tr><td colspan="6">No cash-out requests are waiting.</td></tr>
                <?php else : foreach ($booking_ids as $booking_id) :
                    $listing_id = (int) get_post_meta($booking_id, 'listing_id', true);
                    $listing = get_post($listing_id);
                    $owner = $listing ? get_userdata($listing->post_author) : null;
                    $gross = (int) get_post_meta($booking_id, 'amount_cents', true);
                    $fee = (int) get_post_meta($booking_id, 'platform_fee_amount_cents', true);
                    $payout = (int) get_post_meta($booking_id, 'owner_payout_amount_cents', true);
                    $status = (string) get_post_meta($booking_id, 'owner_payout_status', true);
                    $destination = C767_REST_Listings::payout_destination_for_admin($listing_id);
                    $details = $destination['details'] ?? [];
                    if (($destination['method'] ?? '') === 'digital') {
                        $destination_text = trim(($details['digitalProvider'] ?? '') . ': ' . ($details['digitalAccount'] ?? ''), ': ');
                    } else {
                        $destination_text = implode(' · ', array_filter([
                            $details['accountName'] ?? '', $details['bankName'] ?? '', $details['bankCountry'] ?? '',
                            $details['accountNumber'] ?? '', $details['routingNumber'] ?? '', $details['swiftCode'] ?? '',
                        ]));
                    }
                    ?>
                    <tr>
                        <td><strong>#<?php echo esc_html($booking_id); ?></strong><br><?php echo esc_html($listing ? $listing->post_title : 'Listing unavailable'); ?></td>
                        <td><?php echo esc_html($owner ? ($owner->display_name ?: $owner->user_login) : 'Unknown'); ?><br><a href="mailto:<?php echo esc_attr($owner ? $owner->user_email : ''); ?>"><?php echo esc_html($owner ? $owner->user_email : ''); ?></a></td>
                        <td>Gross: <strong>$<?php echo esc_html(number_format($gross / 100, 2)); ?></strong><br>Connect767 fee: $<?php echo esc_html(number_format($fee / 100, 2)); ?><br>Owner payout: <strong>$<?php echo esc_html(number_format($payout / 100, 2)); ?></strong></td>
                        <td><?php echo esc_html($destination_text ?: 'Destination unavailable — contact owner'); ?></td>
                        <td><strong><?php echo esc_html(ucfirst($status)); ?></strong></td>
                        <td>
                            <form method="post">
                                <?php wp_nonce_field('c767_update_booking_payout'); ?>
                                <input type="hidden" name="c767_payout_action" value="1">
                                <input type="hidden" name="booking_id" value="<?php echo esc_attr($booking_id); ?>">
                                <select name="payout_status" aria-label="<?php echo esc_attr(sprintf('Payout status for booking %d', $booking_id)); ?>"><option value="processing">Mark processing</option><option value="paid">Mark paid</option></select>
                                <button type="submit" class="button button-primary">Update</button>
                            </form>
                        </td>
                    </tr>
                <?php endforeach; endif; ?>
                </tbody>
            </table>
            </div>
        </div>
        <?php
    }

    public static function render_storefront_payouts()
    {
        if (!current_user_can('manage_options')) {
            wp_die(esc_html__('You do not have permission to manage payouts.', 'connect767-cms'));
        }

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_storefront_connect_settings'])) {
            check_admin_referer('c767_storefront_connect_settings');
            update_option('connect767_stripe_connect_enabled', isset($_POST['stripe_connect_enabled']) ? '1' : '0');
            echo '<div class="notice notice-success is-dismissible"><p>Stripe Connect payout setting updated.</p></div>';
        }

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['c767_storefront_payout_action'])) {
            check_admin_referer('c767_update_storefront_payout');
            $order_id = isset($_POST['order_id']) ? (int) $_POST['order_id'] : 0;
            $status = isset($_POST['payout_status']) ? sanitize_key(wp_unslash($_POST['payout_status'])) : '';
            $order = get_post($order_id);
            if ($order && $order->post_type === 'vendor_order' && in_array($status, ['processing', 'paid'], true)) {
                update_post_meta($order_id, 'owner_payout_status', $status);
                update_post_meta($order_id, 'owner_payout_' . $status . '_at', current_time('mysql', true));
                if ($status === 'paid') {
                    do_action('c767_vendor_payout_paid', $order_id);
                }
                echo '<div class="notice notice-success is-dismissible"><p>Storefront payout status updated.</p></div>';
            }
        }

        $order_ids = get_posts([
            'post_type' => 'vendor_order',
            'post_status' => 'publish',
            'numberposts' => -1,
            'fields' => 'ids',
            'orderby' => 'date',
            'order' => 'DESC',
            'meta_query' => [
                'relation' => 'AND',
                ['key' => 'status', 'value' => 'paid'],
                ['key' => 'owner_payout_status', 'value' => ['pending', 'processing'], 'compare' => 'IN'],
            ],
        ]);
        ?>
        <div class="wrap">
            <h1 id="c767-storefront-payouts-title">Storefront Payouts</h1>
            <p class="description">Connect767 retains 10% of each product price. Shipping is passed through in full. Process only the recorded owner payout.</p>
            <div class="card" style="max-width:760px;margin-top:18px;padding:18px 22px">
                <h2 style="margin-top:0">Automated Stripe Connect payouts</h2>
                <p>When enabled, Stripe sends 90% of each product amount to a seller's connected account and records Connect767's 10% platform fee. Shipping is passed through to the seller. Keep this disabled until Stripe Connect is approved and every participating seller has a valid <code>acct_...</code> account ID.</p>
                <form method="post">
                    <?php wp_nonce_field('c767_storefront_connect_settings'); ?>
                    <input type="hidden" name="c767_storefront_connect_settings" value="1">
                    <label><input type="checkbox" name="stripe_connect_enabled" value="1" <?php checked((bool) get_option('connect767_stripe_connect_enabled', false)); ?>> Enable automated Stripe Connect destination charges</label>
                    <p><button type="submit" class="button button-primary">Save payout setting</button></p>
                </form>
            </div>
            <div role="region" aria-labelledby="c767-storefront-payouts-title" tabindex="0" style="max-width:100%;overflow-x:auto;margin-top:18px">
            <table class="widefat striped" style="min-width:680px;overflow-wrap:anywhere">
                <thead><tr><th>Order</th><th>Listing owner</th><th>Accounting</th><th>Private payout destination</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                <?php if (empty($order_ids)) : ?>
                    <tr><td colspan="6">No paid storefront orders are awaiting payout.</td></tr>
                <?php else : foreach ($order_ids as $order_id) :
                    $listing_id = (int) get_post_meta($order_id, 'listing_id', true);
                    $product_id = (int) get_post_meta($order_id, 'product_id', true);
                    $listing = get_post($listing_id);
                    $product = get_post($product_id);
                    $owner = $listing ? get_userdata($listing->post_author) : null;
                    $gross = (int) get_post_meta($order_id, 'amount_cents', true);
                    $product_amount = (int) get_post_meta($order_id, 'product_amount_cents', true);
                    $shipping = (int) get_post_meta($order_id, 'shipping_fee_cents', true);
                    $fee = (int) get_post_meta($order_id, 'platform_fee_amount_cents', true);
                    $payout = (int) get_post_meta($order_id, 'owner_payout_amount_cents', true);
                    $status = (string) get_post_meta($order_id, 'owner_payout_status', true);
                    $destination = C767_REST_Listings::payout_destination_for_admin($listing_id);
                    $details = $destination['details'] ?? [];
                    if (($destination['method'] ?? '') === 'digital') {
                        $destination_text = trim(($details['digitalProvider'] ?? '') . ': ' . ($details['digitalAccount'] ?? ''), ': ');
                    } else {
                        $destination_text = implode(' · ', array_filter([
                            $details['accountName'] ?? '', $details['bankName'] ?? '', $details['bankCountry'] ?? '',
                            $details['accountNumber'] ?? '', $details['routingNumber'] ?? '', $details['swiftCode'] ?? '',
                        ]));
                    }
                    ?>
                    <tr>
                        <td><strong>#<?php echo esc_html($order_id); ?></strong><br><?php echo esc_html($product ? $product->post_title : 'Product unavailable'); ?><br><small><?php echo esc_html($listing ? $listing->post_title : 'Listing unavailable'); ?></small></td>
                        <td><?php echo esc_html($owner ? ($owner->display_name ?: $owner->user_login) : 'Unknown'); ?><br><a href="mailto:<?php echo esc_attr($owner ? $owner->user_email : ''); ?>"><?php echo esc_html($owner ? $owner->user_email : ''); ?></a></td>
                        <td>Gross: <strong>$<?php echo esc_html(number_format($gross / 100, 2)); ?></strong><br>Product: $<?php echo esc_html(number_format($product_amount / 100, 2)); ?><br>Shipping: $<?php echo esc_html(number_format($shipping / 100, 2)); ?><br>Connect767 fee (10%): <strong>$<?php echo esc_html(number_format($fee / 100, 2)); ?></strong><br>Owner payout: <strong>$<?php echo esc_html(number_format($payout / 100, 2)); ?></strong></td>
                        <td><?php echo esc_html($destination_text ?: 'Destination unavailable — contact owner'); ?></td>
                        <td><strong><?php echo esc_html(ucfirst($status)); ?></strong></td>
                        <td>
                            <form method="post">
                                <?php wp_nonce_field('c767_update_storefront_payout'); ?>
                                <input type="hidden" name="c767_storefront_payout_action" value="1">
                                <input type="hidden" name="order_id" value="<?php echo esc_attr($order_id); ?>">
                                <select name="payout_status" aria-label="<?php echo esc_attr(sprintf('Payout status for order %d', $order_id)); ?>"><option value="processing">Mark processing</option><option value="paid">Mark paid</option></select>
                                <button type="submit" class="button button-primary">Update</button>
                            </form>
                        </td>
                    </tr>
                <?php endforeach; endif; ?>
                </tbody>
            </table>
            </div>
        </div>
        <?php
    }

    public static function render()
    {
        $pending_listings = self::count('listing', 'pending');
        $published_listings = self::count('listing', 'publish');
        $quote_requests = self::count('uniform_quote', 'private');
        $blog_posts = self::count('post', 'publish');
        $templates = self::count('uniform_template', 'publish');
        $has_woocommerce = class_exists('WooCommerce');
        $products = $has_woocommerce ? self::count('product', 'publish') : null;
        ?>
        <div class="wrap c767-dashboard">
            <h1>Connect767 Content Management</h1>
            <p class="description">This is the home base for everything the frontend reads from —
                listings, uniform templates, blog posts, quote requests<?php echo $has_woocommerce ? ', and shop products' : ''; ?>.</p>

            <?php if ($pending_listings > 0) : ?>
                <div class="notice notice-warning" style="margin: 16px 0;">
                    <p>
                        <strong><?php echo esc_html($pending_listings); ?> listing<?php echo $pending_listings === 1 ? '' : 's'; ?></strong>
                        submitted through the Add Listing wizard <?php echo $pending_listings === 1 ? 'is' : 'are'; ?> waiting for review.
                        <a href="<?php echo esc_url(admin_url('admin.php?page=connect767-review-listings')); ?>" class="button button-primary" style="margin-left:10px;">
                            Review now
                        </a>
                    </p>
                </div>
            <?php endif; ?>

            <div class="c767-stat-grid">
                <a class="c767-stat-card" href="<?php echo esc_url(admin_url('edit.php?post_type=listing')); ?>">
                    <span class="c767-stat-number"><?php echo esc_html($published_listings); ?></span>
                    <span class="c767-stat-label">Published listings</span>
                </a>
                <a class="c767-stat-card <?php echo $pending_listings ? 'is-alert' : ''; ?>" href="<?php echo esc_url(admin_url('admin.php?page=connect767-review-listings')); ?>">
                    <span class="c767-stat-number"><?php echo esc_html($pending_listings); ?></span>
                    <span class="c767-stat-label">Pending review</span>
                </a>
                <a class="c767-stat-card" href="<?php echo esc_url(admin_url('edit.php?post_type=uniform_quote')); ?>">
                    <span class="c767-stat-number"><?php echo esc_html($quote_requests); ?></span>
                    <span class="c767-stat-label">Uniform quote requests</span>
                </a>
                <a class="c767-stat-card" href="<?php echo esc_url(admin_url('edit.php?post_type=uniform_template')); ?>">
                    <span class="c767-stat-number"><?php echo esc_html($templates); ?></span>
                    <span class="c767-stat-label">Uniform templates</span>
                </a>
                <a class="c767-stat-card" href="<?php echo esc_url(admin_url('edit.php')); ?>">
                    <span class="c767-stat-number"><?php echo esc_html($blog_posts); ?></span>
                    <span class="c767-stat-label">Blog posts</span>
                </a>
                <?php if ($has_woocommerce) : ?>
                    <a class="c767-stat-card" href="<?php echo esc_url(admin_url('edit.php?post_type=product')); ?>">
                        <span class="c767-stat-number"><?php echo esc_html($products); ?></span>
                        <span class="c767-stat-label">Shop products</span>
                    </a>
                <?php else : ?>
                    <div class="c767-stat-card is-disabled">
                        <span class="c767-stat-number">—</span>
                        <span class="c767-stat-label">Shop products (install WooCommerce)</span>
                    </div>
                <?php endif; ?>
            </div>

            <h2>Manage content</h2>
            <table class="widefat striped c767-links-table">
                <tbody>
                    <tr>
                        <td><strong>Listings (Directory)</strong><br /><span class="description">Business listings shown on /listings — category, tier, contact info, gallery, reviews.</span></td>
                        <td>
                            <a class="button" href="<?php echo esc_url(admin_url('edit.php?post_type=listing')); ?>">View all</a>
                            <a class="button" href="<?php echo esc_url(admin_url('post-new.php?post_type=listing')); ?>">Add new</a>
                            <a class="button button-primary" href="<?php echo esc_url(admin_url('admin.php?page=connect767-review-listings')); ?>">Review pending (<?php echo esc_html($pending_listings); ?>)</a>
                        </td>
                    </tr>
                    <tr>
                        <td><strong>Categories &amp; Industries</strong><br /><span class="description">The 7-category / 191-industry taxonomy used across the directory, Add Listing wizard, and AI Matching.</span></td>
                        <td><a class="button" href="<?php echo esc_url(admin_url('edit-tags.php?taxonomy=listing_category&post_type=listing')); ?>">Manage taxonomy</a></td>
                    </tr>
                    <tr>
                        <td><strong>Uniform Studio Templates</strong><br /><span class="description">The template gallery shown in the Uniform Studio customizer.</span></td>
                        <td>
                            <a class="button" href="<?php echo esc_url(admin_url('edit.php?post_type=uniform_template')); ?>">View all</a>
                            <a class="button" href="<?php echo esc_url(admin_url('post-new.php?post_type=uniform_template')); ?>">Add new</a>
                        </td>
                    </tr>
                    <tr>
                        <td><strong>Uniform Quote Requests</strong><br /><span class="description">Roster + design submissions from the Uniform Studio, including the exported design preview.</span></td>
                        <td><a class="button" href="<?php echo esc_url(admin_url('edit.php?post_type=uniform_quote')); ?>">View all</a></td>
                    </tr>
                    <tr>
                        <td><strong>Blog Posts</strong><br /><span class="description">Standard WordPress posts — the frontend reads reading_time, author_key, tags, and body from the custom fields below the editor.</span></td>
                        <td>
                            <a class="button" href="<?php echo esc_url(admin_url('edit.php')); ?>">View all</a>
                            <a class="button" href="<?php echo esc_url(admin_url('post-new.php')); ?>">Add new</a>
                        </td>
                    </tr>
                    <?php if ($has_woocommerce) : ?>
                        <tr>
                            <td><strong>Shop Products</strong><br /><span class="description">Standard WooCommerce products. Category "icon" field is under each Product Category's edit screen.</span></td>
                            <td>
                                <a class="button" href="<?php echo esc_url(admin_url('edit.php?post_type=product')); ?>">View all</a>
                                <a class="button" href="<?php echo esc_url(admin_url('edit-tags.php?taxonomy=product_cat&post_type=product')); ?>">Categories</a>
                            </td>
                        </tr>
                    <?php endif; ?>
                    <tr>
                        <td><strong>Sample content</strong><br /><span class="description">One-click seed matching what the frontend shows locally — safe to re-run.</span></td>
                        <td><a class="button" href="<?php echo esc_url(admin_url('admin.php?page=connect767-import')); ?>">Go to importer</a></td>
                    </tr>
                </tbody>
            </table>

            <h2>REST API</h2>
            <p>Base URL for the frontend's <code>VITE_WP_BASE_URL</code>:
                <code><?php echo esc_url(home_url()); ?></code></p>
            <?php
            $frontend_url = defined('C767_FRONTEND_URL') && C767_FRONTEND_URL ? C767_FRONTEND_URL : null;
            ?>
            <p>Frontend URL (used in transactional emails):
                <?php if ($frontend_url) : ?>
                    <code><?php echo esc_url($frontend_url); ?></code>
                    <span class="description"> — set via <code>C767_FRONTEND_URL</code> in wp-config.php</span>
                <?php else : ?>
                    <code><?php echo esc_url(home_url()); ?></code>
                    <span class="description"> — falling back to <code>home_url()</code>. Define <code>C767_FRONTEND_URL</code> in wp-config.php if the frontend is on a different domain (e.g. Vercel).</span>
                <?php endif; ?></p>
            <ul style="list-style:disc;padding-left:20px;">
                <li><code>GET /wp-json/wp/v2/listing</code> — directory</li>
                <li><code>GET /wp-json/wp/v2/posts</code> — blog</li>
                <li><code>GET /wp-json/wc/v3/products</code> — shop (requires WooCommerce)</li>
                <li><code>POST /wp-json/connect767/v1/auth/register</code> / <code>/auth/login</code></li>
                <li><code>POST /wp-json/connect767/v1/match</code> — AI matching</li>
                <li><code>POST /wp-json/connect767/v1/listings</code> — Add Listing wizard (auth required)</li>
                <li><code>POST /wp-json/connect767/v1/uniform-quotes</code> — Uniform Studio quote requests</li>
                <li><code>POST /wp-json/connect767/v1/checkout</code> — headless WooCommerce checkout</li>
            </ul>
        </div>

        <style>
            .c767-stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin: 20px 0 30px; }
            .c767-stat-card { display: flex; flex-direction: column; gap: 4px; background: #fff; border: 1px solid #dcdcde; border-radius: 6px; padding: 18px; text-decoration: none; transition: box-shadow .15s ease, border-color .15s ease; }
            .c767-stat-card:hover { box-shadow: 0 2px 8px rgba(0,0,0,.08); border-color: #2271b1; }
            .c767-stat-card.is-alert { border-color: #d63638; background: #fcf0f1; }
            .c767-stat-card.is-disabled { opacity: .6; }
            .c767-stat-number { font-size: 28px; font-weight: 600; color: #1d2327; line-height: 1.1; }
            .c767-stat-label { font-size: 13px; color: #646970; }
            .c767-links-table td { vertical-align: middle; padding: 14px 12px; }
            .c767-links-table .button { margin-right: 6px; }
        </style>
        <?php
    }
}
