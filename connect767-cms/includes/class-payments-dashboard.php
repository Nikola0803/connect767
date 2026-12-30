<?php
defined('ABSPATH') || exit;

final class C767_Payments_Dashboard
{
    private const PAGE = 'connect767-payments-dashboard';
    private const SOURCES = [
        'directory' => 'Directory Classified', 'shop' => 'Shop',
        'uniform' => 'Custom Uniform Studio', 'booking' => 'Bookings', 'vendor' => 'Vendor storefronts',
    ];

    public static function init()
    {
        add_action('admin_menu', static function () {
            $hook = add_submenu_page('connect767-cms', 'Payments Dashboard', 'Payments Dashboard',
                'manage_options', self::PAGE, [__CLASS__, 'render'], 1);
            if ($hook) {
                add_action('load-' . $hook, static function () {
                    nocache_headers();
                    wp_enqueue_style('c767-payments', C767_PLUGIN_URL . 'assets/css/payments.css', [], C767_VERSION);
                });
            }
        }, 6);
        add_action('admin_post_c767_payments_csv', [__CLASS__, 'export']);
    }

    private static function filters()
    {
        $year = (int) wp_date('Y');
        $f = ['yr' => $year, 'mo' => (int) wp_date('n'), 'source' => 'all'];
        foreach ($f as $key => $default) {
            if (isset($_GET[$key]) && is_string($_GET[$key])) {
                $f[$key] = sanitize_key(wp_unslash($_GET[$key]));
            }
        }
        $f['yr'] = max(2000, min($year, (int) $f['yr']));
        $f['mo'] = max(0, min(12, (int) $f['mo']));
        if (!isset(self::SOURCES[$f['source']])) {
            $f['source'] = 'all';
        }
        return $f;
    }

    // Use only the receipt ledger for Classified income. Manual tier changes are not charges.
    private static function directory($post, $m, $created)
    {
        $ledger = maybe_unserialize($m['_c767_classified_terms'] ?? '');
        foreach (($ledger['payments'] ?? []) as $key => $payment) {
            $provider = $payment['provider'] ?? '';
            $ref = $payment['transaction_id'] ?? '';
            if (!$ref && in_array($provider, ['stripe','paypal'], true)) {
                $candidate = $m[$provider === 'stripe' ? '_c767_stripe_payment_intent' : '_c767_paypal_order_id'] ?? '';
                if ($candidate && hash('sha256', $provider . ':' . $candidate) === $key) {
                    $ref = $candidate;
                }
            }
            $amount = isset($payment['amount_usd_cents']) ? (int) $payment['amount_usd_cents'] : null;
            yield [(int) ($payment['confirmed'] ?? 0), 'directory', $post->post_title, $provider, $ref,
                'Paid', $amount, $amount, $post->ID, 'Paid'];
        }
        if ($post->post_status !== 'trash' && ($m['tier'] ?? '') === 'Classified' && ($m['payment_status'] ?? '') === 'unpaid'
            && ($post->post_status !== 'draft' || !empty($m['_c767_stripe_payment_intent']) || !empty($m['_c767_paypal_order_id']))) {
            yield [$created, 'directory', $post->post_title, '', '', 'Unpaid', null, 0, $post->ID, 'Created'];
        }
    }

    private static function records($source)
    {
        global $wpdb;
        $types = ['directory' => 'listing', 'booking' => 'booking', 'vendor' => 'vendor_order'];
        if ($source !== 'all') {
            $types = array_intersect_key($types, [$source => true]);
        }
        if (!$types) return;
        $after = 0;
        // Bounded batches avoid loading photos, contact fields and private booking notes.
        do {
            $posts = $wpdb->get_results($wpdb->prepare(
                "SELECT ID, post_title, post_type, post_status, post_date_gmt FROM {$wpdb->posts}
                 WHERE ID > %d AND post_type IN (" . implode(',', array_fill(0, count($types), '%s')) . ")
                 AND post_status NOT IN ('auto-draft','inherit') ORDER BY ID LIMIT 250",
                array_merge([$after], array_values($types))
            ));
            if ($wpdb->last_error) wp_die('Payment records are unavailable.');
            if (!$posts) break;
            $ids = implode(',', array_map('intval', wp_list_pluck($posts, 'ID')));
            $meta = [];
            $values = $wpdb->get_results("SELECT post_id, meta_key, meta_value FROM {$wpdb->postmeta}
                WHERE post_id IN ($ids) AND meta_key IN ('_c767_classified_terms','tier','payment_status',
                '_c767_stripe_payment_intent','_c767_paypal_order_id','amount_cents','platform_fee_amount_cents',
                'payment_reference','stripe_payment_intent','paypal_order_id','status','paid_at','_c767_booking_paid_at','listing_id')");
            if ($wpdb->last_error) wp_die('Payment amounts are unavailable.');
            foreach ($values as $value) {
                $meta[$value->post_id][$value->meta_key] = $value->meta_value;
            }
            foreach ($posts as $post) {
                $after = (int) $post->ID;
                $m = $meta[$after] ?? [];
                $created = (int) strtotime($post->post_date_gmt . ' UTC');
                if ($post->post_type === 'listing') {
                    yield from self::directory($post, $m, $created);
                    continue;
                }
                $booking = $post->post_type === 'booking';
                $amount = (int) ($m['amount_cents'] ?? 0);
                $status = $m[$booking ? 'payment_status' : 'status'] ?? '';
                if ($amount <= 0 || !$status || ($status !== 'paid' && $post->post_status !== 'publish')) continue;
                $paid = $status === 'paid';
                $stamp = !$paid ? 0 : ($booking ? (int) ($m['_c767_booking_paid_at'] ?? 0)
                    : (!empty($m['paid_at']) ? (int) strtotime($m['paid_at'] . ' UTC') : 0));
                $ref = $m['payment_reference'] ?? '';
                $stripe = $m['stripe_payment_intent'] ?? '';
                $paypal = $m['paypal_order_id'] ?? '';
                if ($paid && !$ref && (!$stripe || !$paypal)) $ref = $stripe ?: $paypal;
                $provider = !$ref ? '' : ($ref === $stripe ? 'stripe' : ($ref === $paypal ? 'paypal' : ''));
                $fee = isset($m['platform_fee_amount_cents']) ? (int) $m['platform_fee_amount_cents'] : null;
                $label = ($booking ? 'Booking #' : 'Vendor order #') . $after;
                if (!empty($m['listing_id'])) $label .= ' · Listing #' . (int) $m['listing_id'];
                yield [$stamp ?: $created, $booking ? 'booking' : 'vendor', $label, $provider, $ref,
                    ucfirst($status), $amount, $paid ? $fee : 0, $after, $stamp ? 'Paid' : 'Created'];
            }
        } while (count($posts) === 250);
    }

    private static function commerce($source, $start, $end)
    {
        if (!function_exists('wc_get_orders') || !in_array($source, ['all','shop','uniform'], true)) return;
        // Use WooCommerce CRUD for both HPOS and classic storage. Paid orders use payment date.
        foreach (['date_paid', 'date_created'] as $date_field) {
            $page = 1;
            do {
                $orders = wc_get_orders(['type' => 'shop_order', 'limit' => 80, 'page' => $page++,
                    'orderby' => 'ID', 'order' => 'DESC', $date_field => $start . '...' . ($end - 1)]);
                foreach ($orders as $order) {
                    $paid = $order->get_date_paid();
                    if (($date_field === 'date_paid') !== (bool) $paid || (!$paid && $order->get_meta('_c767_quote_request'))
                        || $order->get_status() === 'checkout-draft') continue;
                    $channel = $order->get_meta('_c767_uniform_order') ? 'uniform' : 'shop';
                    if ($source !== 'all' && $channel !== $source) continue;
                    $date = $paid ?: $order->get_date_created();
                    if (!$date || $date->getTimestamp() < $start || $date->getTimestamp() >= $end) continue;
                    $ref = $order->get_transaction_id();
                    $method = $order->get_payment_method_title();
                    if ($ref && $ref === $order->get_meta('_c767_paypal_order_id')) $method = 'paypal';
                    if ($ref && $ref === $order->get_meta('_c767_stripe_payment_intent')) $method = 'stripe';
                    $amount = (int) round((float) $order->get_total() * 100);
                    $refund = (int) round((float) $order->get_total_refunded() * 100);
                    $status = $paid ? 'Paid' : wc_get_order_status_name($order->get_status());
                    if ($refund) $status = $refund >= $amount ? 'Refunded' : 'Partial refund';
                    $net = $paid ? $amount - $refund : 0;
                    yield [$date->getTimestamp(), $channel, 'Order #' . $order->get_order_number(), $method, $ref,
                        $status, $amount, $net, $order->get_id(), $paid ? 'Paid' : 'Created', $order->get_currency(), $refund];
                }
            } while (count($orders) === 80);
        }
    }

    private static function report($f)
    {
        $start = new DateTimeImmutable(sprintf('%04d-%02d-01', $f['yr'], $f['mo'] ?: 1), wp_timezone());
        $end = $start->modify($f['mo'] ? '+1 month' : '+1 year')->getTimestamp();
        $start = $start->getTimestamp();
        $totals = array_fill_keys(array_keys(self::SOURCES), 0);
        $gross = $refunds = $missing = $count = 0;
        $rows = [];
        foreach ([self::records($f['source']), self::commerce($f['source'], $start, $end)] as $stream) {
            foreach ($stream as $item) {
                [$time,$channel,$label,$provider,$ref,$status,$amount,$share,$id,$basis] = $item;
                if ($time < $start || $time >= $end) continue;
                $currency = $item[10] ?? 'USD';
                $refund = $item[11] ?? 0;
                $provider = ['stripe'=>'Stripe','paypal'=>'PayPal'][$provider] ?? $provider;
                if ($basis === 'Paid' || $status === 'Paid') {
                    if ($currency !== 'USD' || $amount === null || $share === null) ++$missing;
                    if ($currency === 'USD') {
                        $gross += (int) $amount;
                        $refunds += $refund;
                        $totals[$channel] += (int) $share;
                        ++$count;
                    }
                }
                $rows[] = compact('time','channel','label','provider','ref','status','amount','share','id','basis','currency','refund');
            }
        }
        usort($rows, static function ($a,$b) {
            return [$b['time'],$b['id']] <=> [$a['time'],$a['id']];
        });
        return compact('rows','totals','gross','refunds','missing','count');
    }

    private static function decimal($value)
    {
        return $value === null ? '' : number_format($value / 100, 2, '.', '');
    }

    private static function money($value, $currency = 'USD')
    {
        if ($value === null) return '—';
        return ($currency === 'USD' ? '$' : $currency . ' ') . number_format($value / 100, 2);
    }

    private static function csv_row($stream, $fields)
    {
        foreach ($fields as &$field) {
            if (preg_match('/^[\s\x{FEFF}]*[=+@\-]/u', (string) $field)) $field = "'" . $field;
        }
        fputcsv($stream, $fields, ',', '"', '');
    }

    public static function export()
    {
        if (!current_user_can('manage_options')) wp_die('Access denied.', '', ['response' => 403]);
        check_admin_referer('c767_payments_csv');
        $f = self::filters();
        $report = self::report($f);
        nocache_headers();
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="connect767-payments-' . $f['yr'] . '-' . ($f['mo'] ?: 'all') . '.csv"');
        $out = fopen('php://output', 'w');
        self::csv_row($out, ['Date (site time)','Date type','Source','Record ID','Description','Method','Transaction or order ID',
            'Status','Currency','Amount','Refunded','Connect767 revenue']);
        foreach ($report['rows'] as $r) {
            self::csv_row($out, [wp_date('Y-m-d H:i:s P',$r['time']), $r['basis'], self::SOURCES[$r['channel']], $r['id'],
                $r['label'], $r['provider'], $r['ref'], $r['status'], $r['currency'], self::decimal($r['amount']),
                self::decimal($r['refund']), self::decimal($r['share'])]);
        }
        fclose($out);
        exit;
    }

    public static function render()
    {
        if (!current_user_can('manage_options')) wp_die('Access denied.', '', ['response' => 403]);
        $f = self::filters();
        $data = self::report($f);
        $total = count($data['rows']);
        $pages = max(1, (int) ceil($total / 25));
        $page = min($pages, max(1, (int) ($_GET['paged'] ?? 1)));
        $rows = array_slice($data['rows'], ($page-1)*25, 25);
        $channels = $f['source'] === 'all' ? self::SOURCES : [$f['source'] => self::SOURCES[$f['source']]];
        $icons = ['directory'=>'id-alt','shop'=>'cart','uniform'=>'art','booking'=>'calendar-alt','vendor'=>'store'];
        $period = ($f['mo'] ? date('F', mktime(12,0,0,$f['mo'],1)) . ' ' : '') . $f['yr'];
        $csv = wp_nonce_url(add_query_arg(['action'=>'c767_payments_csv'] + $f, admin_url('admin-post.php')), 'c767_payments_csv');
        require C767_PLUGIN_DIR . 'templates/payments-dashboard.php';
    }
}

