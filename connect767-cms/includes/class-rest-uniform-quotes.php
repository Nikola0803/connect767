<?php
/**
 * POST /connect767/v1/uniform-quotes — the Uniform Studio's roster/quote
 * request (src/pages/UniformStudioPage.jsx). Stores the full design state
 * (layers, colors, roster) as a private `uniform_quote` post and emails the
 * site admin, rather than trying to re-render the design server-side —
 * the client-generated PNG preview is stored as-is.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_REST_Uniform_Quotes
{
    const NAMESPACE_ = 'connect767/v1';
    const MAX_REQUEST_BYTES = 12582912;
    const MAX_PREVIEW_BYTES = 5242880;

    public static function minimum_full_kits($sport)
    {
        $minimums = ['soccer' => 22, 'basketball' => 10, 'cricket' => 20, 'netball' => 10, 'goalkeeper' => 1, 'other' => 10];
        return $minimums[sanitize_key((string) $sport)] ?? 1;
    }

    public static function validate_full_kit_minimum($sport, $unit_count)
    {
        $minimum = self::minimum_full_kits($sport);
        if ($unit_count < $minimum) {
            return new WP_Error('c767_kit_minimum', sprintf(
                'Minimum order: %d full kits for %s. Extra shirts do not count toward this minimum.',
                $minimum,
                sanitize_key((string) $sport) ?: 'this sport'
            ), ['status' => 400, 'minimumKits' => $minimum, 'kitCount' => $unit_count]);
        }
        return true;
    }

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/uniform-quotes', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'submit'],
            'permission_callback' => '__return_true',
        ]);
        register_rest_route(self::NAMESPACE_, '/uniform-quotes/email-copy', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'email_copy'],
            'permission_callback' => '__return_true',
        ]);
    }

    private static function pdf_ascii($value)
    {
        $value = wp_strip_all_tags((string) $value);
        if (function_exists('iconv')) {
            $converted = iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $value);
            if ($converted !== false) $value = $converted;
        }
        return preg_replace('/[^\x20-\x7E]/', '', $value);
    }

    private static function pdf_escape($value)
    {
        return str_replace(['\\', '(', ')'], ['\\\\', '\\(', '\\)'], self::pdf_ascii($value));
    }

    /** Build a dependency-free PDF matching the customer-facing printable quote. */
    private static function official_quote_pdf($reference, $quote)
    {
        $items = array_values((array) ($quote['lineItems'] ?? []));
        $first_rows = array_splice($items, 0, 6);
        $pages = [['first' => true, 'rows' => $first_rows]];
        while (!empty($items)) {
            $pages[] = ['first' => false, 'rows' => array_splice($items, 0, 12)];
        }

        $objects = [];
        $objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
        $kids = [];
        foreach ($pages as $index => $unused) $kids[] = (7 + ($index * 2)) . ' 0 R';
        $objects[2] = '<< /Type /Pages /Kids [' . implode(' ', $kids) . '] /Count ' . count($pages) . ' >>';
        $objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
        $objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';
        $objects[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>';

        $logo_path = dirname(__DIR__) . '/assets/connect767-quote-logo.jpg';
        $logo = is_readable($logo_path) ? file_get_contents($logo_path) : '';
        $objects[6] = "<< /Type /XObject /Subtype /Image /Width 300 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " . strlen($logo) . ">>\nstream\n" . $logo . "\nendstream";

        $text = function ($x, $y, $value, $size = 9, $font = 'F1', $color = '0.14 0.22 0.17') {
            return sprintf("BT /%s %0.2f Tf %s rg %0.2f %0.2f Td (%s) Tj ET\n", $font, $size, $color, $x, $y, self::pdf_escape($value));
        };
        $line = function ($x1, $y1, $x2, $y2, $color = '0.84 0.89 0.86', $width = 0.7) {
            return sprintf("%s RG %0.2f w %0.2f %0.2f m %0.2f %0.2f l S\n", $color, $width, $x1, $y1, $x2, $y2);
        };
        $money = function ($value) {
            return '$' . number_format((float) $value, 2, '.', ',');
        };
        $wrap = function ($value, $length = 50) {
            return explode("\n", wordwrap(self::pdf_ascii($value), $length, "\n", true));
        };

        $issued = current_time('timestamp');
        $issued_text = wp_date('M j, Y', $issued);
        $valid_text = wp_date('M j, Y', $issued + (14 * DAY_IN_SECONDS));
        $total_pages = count($pages);
        foreach ($pages as $index => $page) {
            $page_id = 7 + ($index * 2);
            $content_id = $page_id + 1;
            $page_number = $index + 1;
            $stream = "q\n";

            // Header shared with the website quote preview.
            $stream .= "1 1 1 rg 42 760 54 54 re f\n0.90 0.92 0.91 RG 0.8 w 42 760 54 54 re S\n";
            if ($logo !== '') $stream .= "q 46 0 0 46 46 764 cm /Logo Do Q\n";
            $stream .= $text(108, 792, 'Connect767', 21, 'F2', '0.48 0.50 0.49');
            $stream .= $text(108, 775, 'C U S T O M   U N I F O R M S', 8, 'F1', '0.24 0.50 0.39');
            $stream .= $text(474, 797, 'connect767.com', 8, 'F2', '0.47 0.48 0.47');
            $stream .= $text(452, 781, 'support@connect767.com', 8, 'F1', '0.58 0.59 0.58');
            $stream .= $text(490, 765, '862-253-2076', 8, 'F1', '0.58 0.59 0.58');
            $stream .= "0.94 0.35 0.24 rg 42 742 511 4 re f\n";

            if ($page['first']) {
                $source_label = strtoupper((string) ($quote['sourceLabel'] ?? 'Custom Uniform Studio'));
                $stream .= $text(42, 711, $source_label, 8, 'F2', '0.03 0.47 0.26');
                $stream .= $text(42, 680, 'Uniform Quote', 28, 'F3', '0.03 0.17 0.11');
                $stream .= $text(42, 661, 'Prepared from your Connect767 ' . (string) ($quote['sourceLabel'] ?? 'Custom Uniform Studio') . ' order.', 8.5, 'F1', '0.36 0.41 0.38');
                $stream .= $text(378, 702, 'Quote', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(446, 702, $reference, 8, 'F2');
                $stream .= $text(378, 684, 'Issued', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(474, 684, $issued_text, 8, 'F1');
                $stream .= $text(378, 666, 'Valid Until', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(474, 666, $valid_text, 8, 'F1');
                $stream .= $text(378, 648, 'Currency', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(515, 648, 'USD', 8, 'F1');
                $stream .= $line(42, 628, 553, 628);

                $stream .= $text(42, 603, 'PREPARED FOR', 8, 'F3', '0.03 0.47 0.26');
                $stream .= $text(42, 579, (string) ($quote['customerName'] ?? 'Customer'), 11, 'F2');
                $customer_y = 563;
                foreach (array_filter([$quote['customerClub'] ?? '', $quote['customerEmail'] ?? '', $quote['customerPhone'] ?? '']) as $customer_line) {
                    $stream .= $text(42, $customer_y, $customer_line, 8.5, 'F1', '0.36 0.41 0.38');
                    $customer_y -= 15;
                }
                $stream .= $text(304, 603, 'DELIVERY', 8, 'F3', '0.03 0.47 0.26');
                $stream .= $text(304, 579, (string) ($quote['deliveryMethod'] ?? 'Shipping'), 10, 'F2');
                $address_y = 563;
                foreach (array_slice((array) ($quote['addressLines'] ?? []), 0, 5) as $address_line) {
                    $stream .= $text(304, $address_y, $address_line, 8.5, 'F1', '0.36 0.41 0.38');
                    $address_y -= 12;
                }
                $stream .= $line(42, 522, 553, 522);

                $stream .= $text(42, 497, 'DESIGN & PRODUCTION SUMMARY', 8, 'F3', '0.03 0.47 0.26');
                $summary = [
                    ['DESIGN', $quote['templateName'] ?? 'Custom Design'], ['SPORT', $quote['sportLabel'] ?? ''],
                    ['FIT TYPE', $quote['fitType'] ?? ''], ['KIT', $quote['kitType'] ?? ''],
                    ['COLLAR', $quote['collar'] ?? ''], ['SLEEVE', $quote['sleeve'] ?? ''],
                    ['LOGO FINISH', $quote['logoApplication'] ?? ''], ['ORDER', sprintf('%d design%s - %d kits', (int) ($quote['orderDesignCount'] ?? 1), (int) ($quote['orderDesignCount'] ?? 1) === 1 ? '' : 's', (int) ($quote['unitCount'] ?? 0))],
                ];
                $columns = [42, 174, 306, 438];
                foreach ($summary as $summary_index => $pair) {
                    $row = intdiv($summary_index, 4);
                    $x = $columns[$summary_index % 4];
                    $label_y = 471 - ($row * 42);
                    $stream .= $text($x, $label_y, $pair[0], 6.5, 'F2', '0.43 0.48 0.45');
                    $value_lines = $wrap((string) $pair[1], 24);
                    $stream .= $text($x, $label_y - 15, $value_lines[0] ?? '-', 8.5, 'F2');
                }
                $roster_count = (int) ($quote['rosterLineCount'] ?? 0);
                $stream .= "0.96 0.97 0.96 rg 42 390 511 24 re f\n";
                $stream .= $text(52, 399, sprintf('Roster: %d line%s  -  Supporter jerseys: %d  -  Uploaded/placed artwork: %d', $roster_count, $roster_count === 1 ? '' : 's', (int) ($quote['supporterCount'] ?? 0), (int) ($quote['artworkCount'] ?? 0)), 7.2, 'F1', '0.36 0.41 0.38');
                $stream .= $line(42, 374, 553, 374);
                $table_top = 344;
            } else {
                $stream .= $text(42, 708, 'UNIFORM QUOTE - CONTINUED', 15, 'F3', '0.03 0.17 0.11');
                $stream .= $text(430, 708, 'Quote ' . $reference, 8, 'F1', '0.36 0.41 0.38');
                $stream .= $line(42, 692, 553, 692);
                $table_top = 662;
            }

            $stream .= $text(42, $table_top + 18, 'QUOTE DETAILS', 8, 'F3', '0.03 0.47 0.26');
            $stream .= "0.96 0.97 0.96 rg 42 " . ($table_top - 8) . " 511 24 re f\n";
            $stream .= $line(42, $table_top + 16, 553, $table_top + 16);
            $stream .= $line(42, $table_top - 8, 553, $table_top - 8);
            $stream .= $text(52, $table_top, 'DESCRIPTION', 7, 'F2', '0.39 0.44 0.41');
            $stream .= $text(352, $table_top, 'QTY', 7, 'F2', '0.39 0.44 0.41');
            $stream .= $text(412, $table_top, 'UNIT PRICE', 7, 'F2', '0.39 0.44 0.41');
            $stream .= $text(508, $table_top, 'AMOUNT', 7, 'F2', '0.39 0.44 0.41');
            $row_y = $table_top - 36;
            foreach ($page['rows'] as $item) {
                $label = (string) ($item['label'] ?? 'Item');
                $stream .= $text(52, $row_y, $label, 8.2, 'F2');
                $stream .= $text(355, $row_y, (string) ((int) ($item['quantity'] ?? 0)), 8.2, 'F1', '0.36 0.41 0.38');
                $stream .= $text(432, $row_y, $money($item['unitPrice'] ?? 0), 8.2, 'F1', '0.36 0.41 0.38');
                $stream .= $text(507, $row_y, $money($item['total'] ?? 0), 8.2, 'F2');
                $stream .= $line(42, $row_y - 13, 553, $row_y - 13, '0.90 0.93 0.91', 0.5);
                $row_y -= 30;
            }

            if ($page_number === $total_pages) {
                $totals = (array) ($quote['totals'] ?? []);
                $total_y = min($row_y - 5, 245);
                $label_x = 318;
                $value_x = 505;
                foreach ([
                    ['Subtotal', $totals['subtotal'] ?? 0], ['Tax', $totals['tax'] ?? 0],
                    [$totals['shippingLabel'] ?? 'Shipping', $totals['shipping'] ?? 0],
                ] as $total_row) {
                    $stream .= $text($label_x, $total_y, $total_row[0], 8.5, 'F1', '0.36 0.41 0.38');
                    $stream .= $text($value_x, $total_y, $money($total_row[1]), 8.5, 'F1');
                    $total_y -= 18;
                }
                if ((float) ($totals['designerFee'] ?? 0) > 0) {
                    $stream .= $text($label_x, $total_y, $totals['designerFeeLabel'] ?? 'Connect767 Design Fee', 8.5, 'F1', '0.36 0.41 0.38');
                    $stream .= $text($value_x, $total_y, $money($totals['designerFee']), 8.5, 'F1');
                    $total_y -= 18;
                }
                $stream .= $line($label_x, $total_y + 6, 553, $total_y + 6, '0.03 0.17 0.11', 1.2);
                $stream .= $text($label_x, $total_y - 18, 'Total', 13, 'F2', '0.03 0.17 0.11');
                $stream .= $text(480, $total_y - 18, $money($totals['total'] ?? 0), 13, 'F2', '0.03 0.17 0.11');

                $terms_y = max(76, $total_y - 72);
                $stream .= "1.00 0.97 0.95 rg 42 " . ($terms_y - 7) . " 511 47 re f\n0.94 0.85 0.81 RG 0.7 w 42 " . ($terms_y - 7) . " 511 47 re S\n";
                $stream .= $text(52, $terms_y + 24, 'OFFICIAL QUOTE TERMS', 7.5, 'F2', '0.62 0.24 0.17');
                $terms = 'Valid for 14 days, subject to final artwork approval, availability and payment confirmation. Shipping, taxes and design fees use the supplied delivery details. Customs duties remain the customer responsibility. Custom and predesigned uniforms are non-refundable.';
                $terms_lines = $wrap($terms, 112);
                $stream .= $text(52, $terms_y + 8, $terms_lines[0] ?? '', 6.8, 'F1', '0.42 0.29 0.24');
                if (!empty($terms_lines[1])) $stream .= $text(52, $terms_y - 2, $terms_lines[1], 6.8, 'F1', '0.42 0.29 0.24');
            } else {
                $stream .= $text(42, 76, 'Quote details continue on the next page.', 8, 'F2', '0.03 0.47 0.26');
            }

            $stream .= $line(42, 49, 553, 49);
            $stream .= $text(42, 33, 'Connect767 - support@connect767.com - 862-253-2076', 7.2, 'F1', '0.44 0.48 0.46');
            $stream .= $text(510, 33, "Page {$page_number} of {$total_pages}", 7.2, 'F1', '0.44 0.48 0.46');
            $stream .= "Q";
            $objects[$page_id] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> /XObject << /Logo 6 0 R >> >> /Contents ' . $content_id . ' 0 R >>';
            $objects[$content_id] = "<< /Length " . strlen($stream) . " >>\nstream\n" . $stream . "\nendstream";
        }

        ksort($objects);
        $pdf = "%PDF-1.4\n%Connect767\n";
        $offsets = [0];
        foreach ($objects as $id => $object) {
            $offsets[$id] = strlen($pdf);
            $pdf .= $id . " 0 obj\n" . $object . "\nendobj\n";
        }
        $xref = strlen($pdf);
        $count = max(array_keys($objects)) + 1;
        $pdf .= "xref\n0 {$count}\n0000000000 65535 f \n";
        for ($id = 1; $id < $count; $id++) {
            $pdf .= sprintf('%010d 00000 n ', $offsets[$id] ?? 0) . "\n";
        }
        $pdf .= "trailer\n<< /Size {$count} /Root 1 0 R >>\nstartxref\n{$xref}\n%%EOF\n";

        $filename = sanitize_file_name('Connect767-Official-Quote-' . $reference . '.pdf');
        $path = trailingslashit(get_temp_dir()) . wp_unique_filename(get_temp_dir(), $filename);
        if (file_put_contents($path, $pdf) === false) {
            return new WP_Error('c767_quote_pdf_failed', 'The official quote PDF could not be generated.', ['status' => 500]);
        }
        return ['path' => $path, 'name' => basename($path), 'bytes' => strlen($pdf), 'total' => (float) (($quote['totals']['total'] ?? 0))];
    }

    /** Email the customer-visible printable quote to the monitored support inbox. */
    public static function email_copy(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('uniform-quote-email', 10, HOUR_IN_SECONDS);
        if (is_wp_error($limited)) return $limited;

        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return new WP_Error('c767_account_required', 'Sign in before emailing a uniform quote.', ['status' => 401]);
        }

        $contact = self::sanitize_contact($request->get_param('contact'));
        $shipping_in = (array) $request->get_param('shipping');
        $shipping = [
            'firstName' => sanitize_text_field((string) ($shipping_in['firstName'] ?? '')),
            'lastName' => sanitize_text_field((string) ($shipping_in['lastName'] ?? '')),
            'company' => sanitize_text_field((string) ($shipping_in['company'] ?? '')),
            'address1' => sanitize_text_field((string) ($shipping_in['address1'] ?? '')),
            'address2' => sanitize_text_field((string) ($shipping_in['address2'] ?? '')),
            'city' => sanitize_text_field((string) ($shipping_in['city'] ?? '')),
            'state' => sanitize_text_field((string) ($shipping_in['state'] ?? '')),
            'postcode' => sanitize_text_field((string) ($shipping_in['postcode'] ?? '')),
            'country' => sanitize_text_field((string) ($shipping_in['country'] ?? '')),
            'email' => sanitize_email((string) ($shipping_in['email'] ?? '')),
            'phone' => sanitize_text_field((string) ($shipping_in['phone'] ?? '')),
            'fulfillmentMethod' => sanitize_key((string) ($shipping_in['fulfillmentMethod'] ?? 'shipping')),
        ];
        $customer_name = $contact['name'] !== ''
            ? $contact['name']
            : trim($shipping['firstName'] . ' ' . $shipping['lastName']);
        $customer_email = $contact['email'] !== '' ? $contact['email'] : $shipping['email'];
        if ($customer_name === '' || !is_email($customer_email)) {
            return new WP_Error('c767_quote_contact_required', 'Add a customer name and valid email before emailing the quote.', ['status' => 400]);
        }

        $reference = strtoupper(sanitize_text_field((string) $request->get_param('quoteReference')));
        $reference = preg_replace('/[^A-Z0-9-]/', '', $reference);
        if ($reference === '') $reference = 'C767-DRAFT';

        $details = (array) $request->get_param('details');
        $detail_lines = [];
        $detail_values = [];
        foreach (['templateName' => 'Design', 'sportLabel' => 'Sport', 'fitType' => 'Fit Type', 'kitType' => 'Kit', 'collar' => 'Collar', 'sleeve' => 'Sleeve', 'logoApplication' => 'Logo Finish'] as $key => $label) {
            $value = sanitize_text_field((string) ($details[$key] ?? ''));
            $detail_values[$key] = $value;
            if ($value !== '') $detail_lines[] = $label . ': ' . $value;
        }

        $item_lines = [];
        $quote_items = [];
        foreach (array_slice((array) $request->get_param('lineItems'), 0, 30) as $item) {
            $item = (array) $item;
            $label = sanitize_text_field((string) ($item['label'] ?? 'Item'));
            $quantity = max(0, min(999, absint($item['quantity'] ?? 0)));
            $unit_price = round(max(-100000, min(100000, (float) ($item['unitPrice'] ?? 0))), 2);
            $total = round(max(-100000, min(100000, (float) ($item['total'] ?? 0))), 2);
            $item_lines[] = sprintf('%s — Qty %d × US$%0.2f = US$%0.2f', $label, $quantity, $unit_price, $total);
            $quote_items[] = ['label' => $label, 'quantity' => $quantity, 'unitPrice' => $unit_price, 'total' => $total];
        }
        if (empty($item_lines)) {
            return new WP_Error('c767_quote_items_required', 'The quote has no line items to email.', ['status' => 400]);
        }

        $totals_in = (array) $request->get_param('totals');
        $subtotal = round(max(0, (float) ($totals_in['subtotal'] ?? 0)), 2);
        $tax = round(max(0, (float) ($totals_in['tax'] ?? 0)), 2);
        $shipping_total = round(max(0, (float) ($totals_in['shipping'] ?? 0)), 2);
        $designer_fee = round(max(0, (float) ($totals_in['designerFee'] ?? 0)), 2);
        $total = round(max(0, (float) ($totals_in['total'] ?? 0)), 2);
        if ($total <= 0) return new WP_Error('c767_quote_total_required', 'Calculate the quote total before emailing it.', ['status' => 400]);

        $delivery_method = $shipping['fulfillmentMethod'] === 'local-pickup' ? 'Local Pickup in Dominica' : sanitize_text_field((string) ($totals_in['shippingLabel'] ?? 'Shipping'));
        $address = array_filter([
            $shipping['company'], $shipping['address1'], $shipping['address2'],
            trim(implode(', ', array_filter([$shipping['city'], $shipping['state'], $shipping['postcode']]))),
            $shipping['country'],
        ]);
        $body = "QUOTE " . $reference . "\n\nCUSTOMER\n"
            . 'Name: ' . $customer_name . "\n"
            . 'Email: ' . $customer_email . "\n"
            . 'Phone: ' . ($contact['phone'] !== '' ? $contact['phone'] : ($shipping['phone'] ?: '(not provided)')) . "\n"
            . 'Club / Team: ' . ($contact['club'] !== '' ? $contact['club'] : ($shipping['company'] ?: '(not provided)')) . "\n\n"
            . "DELIVERY\nMethod: " . $delivery_method . "\n" . implode("\n", $address) . "\n\n"
            . "DESIGN & PRODUCTION\n" . implode("\n", $detail_lines) . "\n"
            . 'Full Kits: ' . absint($details['unitCount'] ?? 0) . "\n"
            . 'Supporter Jerseys: ' . absint($details['supporterCount'] ?? 0) . "\n"
            . 'Designs: ' . max(1, absint($details['orderDesignCount'] ?? 1)) . "\n"
            . 'Artwork Layers: ' . absint($details['artworkCount'] ?? 0) . "\n\n"
            . "QUOTE DETAILS\n" . implode("\n", $item_lines) . "\n\n"
            . sprintf("Subtotal: US$%0.2f\nTax: US$%0.2f\n%s: US$%0.2f\n", $subtotal, $tax, $delivery_method, $shipping_total)
            . ($designer_fee > 0 ? sprintf("Connect767 Design Fee: US$%0.2f\n", $designer_fee) : '')
            . sprintf("TOTAL: US$%0.2f\n\n", $total)
            . "NOTES\n" . ($contact['notes'] !== '' ? $contact['notes'] : '(none)') . "\n\n"
            . "This quote is valid for 14 days and is subject to final artwork approval, availability and payment confirmation. Custom and predesigned uniforms are non-refundable.";

        $body = "The official Connect767 quote PDF is attached.\n\n" . $body;
        $pdf = self::official_quote_pdf($reference, [
            'sourceLabel' => sanitize_text_field((string) ($details['sourceLabel'] ?? 'Custom Uniform Studio')),
            'customerName' => $customer_name,
            'customerEmail' => $customer_email,
            'customerPhone' => $contact['phone'] !== '' ? $contact['phone'] : $shipping['phone'],
            'customerClub' => $contact['club'] !== '' ? $contact['club'] : $shipping['company'],
            'deliveryMethod' => $delivery_method,
            'addressLines' => $address,
            'templateName' => $detail_values['templateName'] ?? '',
            'sportLabel' => $detail_values['sportLabel'] ?? '',
            'fitType' => $detail_values['fitType'] ?? '',
            'kitType' => $detail_values['kitType'] ?? '',
            'collar' => $detail_values['collar'] ?? '',
            'sleeve' => $detail_values['sleeve'] ?? '',
            'logoApplication' => $detail_values['logoApplication'] ?? '',
            'unitCount' => absint($details['unitCount'] ?? 0),
            'supporterCount' => absint($details['supporterCount'] ?? 0),
            'orderDesignCount' => max(1, absint($details['orderDesignCount'] ?? 1)),
            'artworkCount' => absint($details['artworkCount'] ?? 0),
            'rosterLineCount' => absint($details['rosterLineCount'] ?? 0),
            'lineItems' => $quote_items,
            'totals' => [
                'subtotal' => $subtotal,
                'tax' => $tax,
                'shipping' => $shipping_total,
                'shippingLabel' => $delivery_method,
                'designerFee' => $designer_fee,
                'designerFeeLabel' => 'Connect767 Design Fee',
                'total' => $total,
            ],
        ]);
        if (is_wp_error($pdf)) return $pdf;

        $to = sanitize_email(apply_filters('c767_uniform_quote_recipient', 'support@connect767.com'));
        if (!is_email($to)) $to = 'support@connect767.com';
        $headers = [sprintf('Reply-To: %s <%s>', $customer_name, $customer_email)];
        try {
            $sent = C767_Notifications::send_branded_mail(
                $to,
                sprintf('[Connect767] Official uniform quote — %s — %s', $reference, $customer_name),
                $body,
                $headers,
                [
                    'heading' => 'Official uniform quote - ' . $reference,
                    'preheader' => 'The official Connect767 quote PDF is attached.',
                    'attachments' => [$pdf['path']],
                ]
            );
        } finally {
            if (is_file($pdf['path'])) unlink($pdf['path']);
        }
        if (!$sent) {
            return new WP_Error('c767_quote_email_failed', 'The quote could not be emailed. Please try again or contact Connect767 support.', ['status' => 502]);
        }

        return rest_ensure_response([
            'sent' => true,
            'recipient' => $to,
            'attachmentName' => $pdf['name'],
            'attachmentBytes' => $pdf['bytes'],
            'message' => 'Official quote emailed to Connect767 Support with the PDF attached.',
        ]);
    }

    public static function submit(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('uniform-quote', 10, HOUR_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return new WP_Error('c767_account_required', 'Sign in before requesting a uniform quote.', ['status' => 401]);
        }
        if (strlen(wp_json_encode($request->get_params())) > self::MAX_REQUEST_BYTES) {
            return new WP_Error('c767_quote_too_large', 'The quote request is too large. Remove oversized previews or attachments and try again.', ['status' => 413]);
        }
        $raw_designs = (array) $request->get_param('designs');
        if (empty($raw_designs)) $raw_designs = [(array) $request->get_params()];
        if (count($raw_designs) > 10) return new WP_Error('c767_too_many_designs', 'A quote can contain up to 10 uniform designs.', ['status' => 400]);
        $quote_designs = [];
        $unit_count = 0;
        foreach ($raw_designs as $index => $raw_design) {
            $design = self::sanitize_quote_design((array) $raw_design);
            if (empty($design['roster'])) return new WP_Error('c767_empty_roster', 'At least one player is required for design ' . ($index + 1) . '.', ['status' => 400]);
            $design_unit_count = self::roster_unit_count($design['roster']);
            $minimum_check = self::validate_full_kit_minimum($design['sport'], $design_unit_count);
            if (is_wp_error($minimum_check)) return $minimum_check;
            $design['unitCount'] = $design_unit_count;
            $unit_count += $design_unit_count;
            $quote_designs[] = $design;
        }
        $template = $quote_designs[0]['template'];
        $roster = $quote_designs[0]['roster'];

        // Validate the reachable contact address independently of account auth.
        $contact_email = sanitize_email((string) (((array) $request->get_param('contact'))['email'] ?? ''));
        if (!is_email($contact_email)) {
            return new WP_Error(
                'c767_contact_required',
                'A valid email address is required so we can send the quote back.',
                ['status' => 400]
            );
        }

        $title = sprintf(
            '%s%s — %d kit%s — %s',
            $template ?: 'Custom design',
            count($quote_designs) > 1 ? ' +' . (count($quote_designs) - 1) . ' design' . (count($quote_designs) === 2 ? '' : 's') : '',
            $unit_count,
            $unit_count === 1 ? '' : 's',
            current_time('Y-m-d H:i')
        );

        $post_id = wp_insert_post([
            'post_type' => 'uniform_quote',
            'post_status' => 'private',
            'post_title' => $title,
        ], true);

        if (is_wp_error($post_id)) {
            return new WP_Error('c767_quote_failed', $post_id->get_error_message(), ['status' => 400]);
        }

        $contact = self::sanitize_contact($request->get_param('contact'));
        $collar_attachment = rest_sanitize_boolean($request->get_param('insideCollarMessage'))
            ? self::sanitize_collar_attachment($request->get_param('insideCollarAttachment')) : null;
        if ($collar_attachment) {
            update_post_meta($post_id, 'inside_collar_attachment', $collar_attachment);
        }

        $payload = $quote_designs[0];
        $payload['designs'] = $quote_designs;
        $payload['designCount'] = count($quote_designs);
        $payload['unitCount'] = $unit_count;
        $payload['grandTotal'] = round((float) $request->get_param('grandTotal'), 2);
        $payload['contact'] = $contact;

        update_post_meta($post_id, 'quote_payload', wp_json_encode($payload));
        update_post_meta($post_id, 'roster_count', count($roster));
        update_post_meta($post_id, 'unit_count', $unit_count);
        update_post_meta($post_id, 'design_count', count($quote_designs));

        // Promoted out of the payload blob so wp-admin can show and search
        // them as columns, and so a reply doesn't require opening the JSON.
        foreach ($contact as $key => $value) {
            if ($value !== '') {
                update_post_meta($post_id, 'contact_' . $key, $value);
            }
        }

        // The preview image is a large base64 PNG from html-to-image — store
        // it as its own meta key so it's easy to skip when just listing quotes.
        $preview = (string) $request->get_param('previewImage');
        if ($preview && strpos($preview, 'data:image/') === 0 && strlen($preview) <= self::MAX_PREVIEW_BYTES) {
            update_post_meta($post_id, 'preview_image', $preview);
        }
        foreach ($raw_designs as $index => $raw_design) {
            $design_preview = (string) (((array) $raw_design)['previewImage'] ?? '');
            if (strpos($design_preview, 'data:image/') === 0 && strlen($design_preview) <= 5242880) {
                update_post_meta($post_id, 'preview_image_' . ($index + 1), $design_preview);
            }
        }

        $user = get_user_by('id', get_current_user_id());
        // Uniform quote requests belong in the monitored support inbox rather
        // than the general WordPress administrator address. Keep the address
        // filterable for deployments that use a different support mailbox.
        $to = sanitize_email(apply_filters(
            'c767_uniform_quote_recipient',
            'support@connect767.com'
        ));
        if (!is_email($to)) {
            $to = sanitize_email(get_option('admin_email'));
        }
        $subject = sprintf(
            '[Connect767] Uniform quote — %s — %d design%s / %d kits',
            $contact['club'] !== '' ? $contact['club'] : ($contact['name'] !== '' ? $contact['name'] : 'New request'),
            count($quote_designs),
            count($quote_designs) === 1 ? '' : 's',
            $unit_count
        );
        $body = sprintf(
            "Template: %s\nSport: %s\nDesigns: %d\nKits: %d\n\n"
                . "FROM\n  Name:  %s\n  Email: %s\n  Phone: %s\n  Club:  %s\n\nNotes:\n%s\n\n"
                . "Account: %s\n\nView in wp-admin: %s",
            $template ?: 'Custom design',
            $quote_designs[0]['sport'] ?: 'n/a',
            count($quote_designs),
            $unit_count,
            $contact['name'] !== '' ? $contact['name'] : '(not given)',
            $contact['email'] !== '' ? $contact['email'] : '(not given)',
            $contact['phone'] !== '' ? $contact['phone'] : '(not given)',
            $contact['club'] !== '' ? $contact['club'] : '(not given)',
            $contact['notes'] !== '' ? $contact['notes'] : '(none)',
            $user ? $user->user_email : 'Guest (not signed in)',
            admin_url('post.php?post=' . $post_id . '&action=edit')
        );

        // Reply-To the customer, so hitting reply in the inbox actually
        // reaches them instead of bouncing back to the site's own address.
        $headers = [];
        if ($contact['email'] !== '') {
            $headers[] = sprintf(
                'Reply-To: %s <%s>',
                $contact['name'] !== '' ? $contact['name'] : $contact['email'],
                $contact['email']
            );
        }
        $admin_email_sent = C767_Notifications::send_branded_mail(
            $to,
            $subject,
            $body,
            $headers,
            ['cta_url' => admin_url('post.php?post=' . $post_id . '&action=edit'), 'cta_label' => 'Review quote']
        );

        // Acknowledgement to the customer. Someone who has just spent twenty
        // minutes designing a kit and hit send with no confirmation has no way
        // to tell whether it worked.
        $customer_email_sent = false;
        if ($contact['email'] !== '') {
            $customer_email_sent = C767_Notifications::send_branded_mail(
                $contact['email'],
                'We received your Connect767 uniform quote request',
                sprintf(
                    "Hi %s,\n\nThanks — we've got your %d uniform design%s for %d kit%s.\n\n"
                        . "Our team will follow up with pricing and a production proof, usually "
                        . "within one business day.\n\n— Connect767",
                    $contact['name'] !== '' ? $contact['name'] : 'there',
                    count($quote_designs),
                    count($quote_designs) === 1 ? '' : 's',
                    $unit_count,
                    $unit_count === 1 ? '' : 's'
                ),
                [],
                [
                    'cta_url' => c767_frontend_url('/uniforms'),
                    'cta_label' => 'Return to Uniform Studio',
                ]
            );
        }

        update_post_meta($post_id, 'admin_email_sent', $admin_email_sent ? 'yes' : 'no');
        update_post_meta($post_id, 'customer_email_sent', $customer_email_sent ? 'yes' : 'no');
        update_post_meta($post_id, 'customer_email_recipient', $contact['email']);

        do_action('c767_uniform_quote_submitted', $post_id);

        return rest_ensure_response([
            'id' => $post_id,
            'message' => $customer_email_sent
                ? "We've received your quote request and queued your confirmation email."
                : "Your quote request was saved, but the confirmation email could not be sent. Please contact Connect767 support.",
            'confirmationEmailSent' => (bool) $customer_email_sent,
            'adminEmailSent' => (bool) $admin_email_sent,
        ]);
    }

    /**
     * Customer contact block. Kept to a fixed set of keys rather than passing
     * the posted object through, so a crafted request can't write arbitrary
     * meta. Email is validated rather than merely escaped — an unusable
     * address defeats the whole point of collecting it.
     */
    public static function sanitize_collar_attachment($value)
    {
        if (!is_array($value)) return null;
        $src = (string) ($value['src'] ?? '');
        if (strlen($src) > 2800000 || !preg_match('#^data:(image/png|image/jpeg|image/webp|application/pdf);base64,([A-Za-z0-9+/=]+)$#D', $src, $matches)) return null;
        $bytes = base64_decode($matches[2], true);
        if ($bytes === false || strlen($bytes) === 0 || strlen($bytes) > 2097152) return null;
        if ($matches[1] === 'application/pdf') {
            if (strpos($bytes, '%PDF-') !== 0) return null;
        } else {
            $image = @getimagesizefromstring($bytes);
            if (!$image || ($image['mime'] ?? '') !== $matches[1]) return null;
        }
        return ['name' => sanitize_file_name((string) ($value['name'] ?? 'collar-artwork')), 'type' => $matches[1], 'size' => strlen($bytes), 'src' => $src];
    }

    private static function sanitize_quote_design(array $input)
    {
        $collar_attachment = rest_sanitize_boolean($input['insideCollarMessage'] ?? false)
            ? self::sanitize_collar_attachment($input['insideCollarAttachment'] ?? null) : null;
        return [
            'template' => sanitize_text_field((string) ($input['template'] ?? 'Custom design')),
            'templateSlug' => sanitize_key((string) ($input['templateSlug'] ?? '')),
            'sport' => sanitize_key((string) ($input['sport'] ?? '')),
            'collar' => sanitize_text_field((string) ($input['collar'] ?? '')),
            'sleeve' => sanitize_text_field((string) ($input['sleeve'] ?? '')),
            'fitType' => sanitize_text_field((string) ($input['fitType'] ?? '')),
            'kitType' => 'Full',
            'extraTeamShirts' => self::sanitize_supporter_jerseys($input['extraTeamShirts'] ?? []),
            'logoApplication' => sanitize_text_field((string) ($input['logoApplication'] ?? '')),
            'insideCollarMessage' => rest_sanitize_boolean($input['insideCollarMessage'] ?? false),
            'insideCollarText' => sanitize_text_field((string) ($input['insideCollarText'] ?? '')),
            'insideCollarAttachment' => $collar_attachment ? array_diff_key($collar_attachment, ['src' => true]) : null,
            'fanJerseyAdded' => rest_sanitize_boolean($input['fanJerseyAdded'] ?? false),
            'supporterJerseys' => self::sanitize_supporter_jerseys($input['supporterJerseys'] ?? []),
            'unitPrice' => round((float) ($input['unitPrice'] ?? 0), 2),
            'grandTotal' => round((float) ($input['grandTotal'] ?? 0), 2),
            'colors' => self::sanitize_shallow_array($input['colors'] ?? []),
            'layers' => $input['layers'] ?? [],
            'placements3d' => $input['placements3d'] ?? [],
            'designMode' => sanitize_text_field((string) ($input['designMode'] ?? 'flat')),
            'roster' => self::sanitize_roster($input['roster'] ?? []),
            'socksQuantity' => absint($input['socksQuantity'] ?? 0),
            'projectId' => sanitize_text_field((string) ($input['projectId'] ?? '')),
            'aiPromptHistory' => self::sanitize_prompt_history($input['aiPromptHistory'] ?? []),
        ];
    }

    private static function sanitize_prompt_history($value)
    {
        $out = [];
        foreach (array_slice((array) $value, 0, 100) as $entry) {
            $row = (array) $entry;
            $response = $row['response'] ?? '';
            if (!is_string($response)) $response = wp_json_encode($response);
            $out[] = [
                'id' => sanitize_text_field((string) ($row['id'] ?? '')),
                'prompt' => sanitize_textarea_field((string) ($row['prompt'] ?? '')),
                'mode' => sanitize_key((string) ($row['mode'] ?? 'uniform')),
                'kind' => sanitize_text_field((string) ($row['kind'] ?? 'AI design')),
                'brandName' => sanitize_text_field((string) ($row['brandName'] ?? '')),
                'style' => sanitize_text_field((string) ($row['style'] ?? '')),
                'response' => sanitize_textarea_field((string) $response),
                'createdAt' => sanitize_text_field((string) ($row['createdAt'] ?? '')),
            ];
        }
        return $out;
    }

    private static function sanitize_contact($value)
    {
        $in = (array) $value;
        $email = sanitize_email((string) ($in['email'] ?? ''));

        return [
            'name' => sanitize_text_field((string) ($in['name'] ?? '')),
            'email' => is_email($email) ? $email : '',
            'phone' => sanitize_text_field((string) ($in['phone'] ?? '')),
            'club' => sanitize_text_field((string) ($in['club'] ?? '')),
            'notes' => sanitize_textarea_field((string) ($in['notes'] ?? '')),
        ];
    }

    /**
     * Preserve the production fields required for a full team order while
     * rejecting arbitrary keys from this public endpoint.
     */
    private static function sanitize_roster($value)
    {
        $out = [];
        foreach ((array) $value as $entry) {
            $in = (array) $entry;
            $name = sanitize_text_field((string) ($in['name'] ?? ''));
            if ($name === '') {
                continue;
            }
            $out[] = [
                'id' => sanitize_text_field((string) ($in['id'] ?? '')),
                'name' => $name,
                'number' => sanitize_text_field((string) ($in['number'] ?? '')),
                'shortsNumber' => sanitize_text_field((string) ($in['shortsNumber'] ?? '')),
                'shirtSize' => sanitize_text_field((string) ($in['shirtSize'] ?? '')),
                'shortSize' => sanitize_text_field((string) ($in['shortSize'] ?? '')),
                'sockSize' => sanitize_text_field((string) ($in['sockSize'] ?? '')),
                'bottomLength' => sanitize_text_field((string) ($in['bottomLength'] ?? '')),
                'sleevePreference' => sanitize_text_field((string) ($in['sleevePreference'] ?? '')),
                'role' => sanitize_text_field((string) ($in['role'] ?? 'Player')),
                'quantity' => max(1, min(99, absint($in['quantity'] ?? 1))),
                'notes' => sanitize_textarea_field((string) ($in['notes'] ?? '')),
            ];
        }
        return $out;
    }

    private static function roster_unit_count($roster)
    {
        return array_reduce($roster, function ($total, $entry) {
            return $total + max(1, absint($entry['quantity'] ?? 1));
        }, 0);
    }

    private static function sanitize_supporter_jerseys($value)
    {
        $allowed_sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
        $combined = [];
        foreach ((array) $value as $entry) {
            $row = (array) $entry;
            $size = strtoupper(sanitize_text_field((string) ($row['size'] ?? '')));
            if (!in_array($size, $allowed_sizes, true)) {
                continue;
            }
            $sleeve = ($row['sleeve'] ?? 'Short') === 'Long' ? 'Long' : 'Short';
            $quantity = max(1, min(99, absint($row['quantity'] ?? 1)));
            $key = $size . '|' . $sleeve;
            $combined[$key] = min(99, ($combined[$key] ?? 0) + $quantity);
        }
        return array_map(function ($key, $quantity) {
            [$size, $sleeve] = explode('|', $key, 2);
            return ['size' => $size, 'sleeve' => $sleeve, 'quantity' => $quantity];
        }, array_keys($combined), array_values($combined));
    }

    private static function sanitize_shallow_array($value)
    {
        $out = [];
        foreach ((array) $value as $key => $v) {
            $out[sanitize_key($key)] = sanitize_text_field((string) $v);
        }
        return $out;
    }
}
