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

    /**
     * Customer-facing confirmation for a newly submitted quote request.
     * Kept separate from the general notification shell because quote mail
     * benefits from a scannable request reference and order summary.
     */
    public static function customer_quote_request_email_html($args = [])
    {
        $args = wp_parse_args((array) $args, [
            'customer_name' => 'there',
            'reference' => 'UQ',
            'design_count' => 1,
            'unit_count' => 0,
            'sport' => 'Custom uniform',
            'template' => 'Custom design',
            'club' => '',
            'studio_url' => c767_frontend_url('/uniforms'),
            'logo_url' => c767_frontend_url('/connect767-favicon.png'),
            'heading' => 'Your quote request is in.',
            'greeting' => null,
            'intro' => null,
            'attachment_note' => 'A PDF summary of your submitted request is attached for your records.',
            'reference_label' => 'REQUEST REFERENCE',
            'summary_heading' => 'Request summary',
            'next_steps_heading' => 'What happens next',
            'next_steps' => null,
            'cta_label' => 'Return to Uniform Studio',
            'footer_reason' => 'You received this email because you requested an official uniform quote from Connect767.',
        ]);

        $customer_name = trim((string) $args['customer_name']) ?: 'there';
        $reference = trim((string) $args['reference']) ?: 'UQ';
        $design_count = max(1, (int) $args['design_count']);
        $unit_count = max(0, (int) $args['unit_count']);
        $sport = trim((string) $args['sport']) ?: 'Custom uniform';
        $sport = ucwords(str_replace(['-', '_'], ' ', $sport));
        $template = trim((string) $args['template']) ?: 'Custom design';
        $club = trim((string) $args['club']);
        $studio_url = esc_url((string) $args['studio_url']);
        $logo_url = esc_url((string) $args['logo_url']);
        $website_url = esc_url(c767_frontend_url('/'));
        $support_url = 'mailto:support@connect767.com';
        $heading = trim((string) $args['heading']) ?: 'Connect767 uniform quote';
        $greeting = $args['greeting'] === null
            ? 'Hi ' . $customer_name . ','
            : trim((string) $args['greeting']);
        $intro = $args['intro'] === null
            ? 'We received your uniform design request. Our team will review the details and follow up with pricing and a production proof, usually within one business day.'
            : trim((string) $args['intro']);
        $attachment_note = trim((string) $args['attachment_note']);
        $reference_label = trim((string) $args['reference_label']) ?: 'QUOTE REFERENCE';
        $summary_heading = trim((string) $args['summary_heading']) ?: 'Quote summary';
        $next_steps_heading = trim((string) $args['next_steps_heading']);
        $next_steps = $args['next_steps'] === null
            ? [
                'We review your design, roster and production selections.',
                'A team member confirms pricing, timing and any final details.',
                'You receive an official quote and production proof for approval.',
            ]
            : array_values(array_filter(array_map('strval', (array) $args['next_steps'])));
        $cta_label = trim((string) $args['cta_label']) ?: 'Open Uniform Studio';
        $footer_reason = trim((string) $args['footer_reason']);

        $summary_rows = [
            ['Designs', sprintf('%d design%s', $design_count, $design_count === 1 ? '' : 's')],
            ['Quantity', sprintf('%d kit%s', $unit_count, $unit_count === 1 ? '' : 's')],
            ['Category', $sport],
            ['Design', $template],
        ];
        if ($club !== '') {
            $summary_rows[] = ['Team / club', $club];
        }

        $summary_html = '';
        foreach ($summary_rows as $index => $row) {
            $border = $index === count($summary_rows) - 1 ? '' : 'border-bottom:1px solid #d9dee3;';
            $summary_html .= '<tr>'
                . '<td style="padding:11px 14px;' . $border . 'font-size:13px;color:#5c6670;">' . esc_html($row[0]) . '</td>'
                . '<td style="padding:11px 14px;' . $border . 'font-size:13px;font-weight:700;color:#101820;text-align:right;">' . esc_html($row[1]) . '</td>'
                . '</tr>';
        }

        $next_steps_html = '';
        foreach ($next_steps as $index => $step) {
            $margin = $index === count($next_steps) - 1 ? '0' : '0 0 7px';
            $next_steps_html .= '<p style="margin:' . $margin . ';font-size:14px;line-height:1.55;color:#26313a;"><strong>' . ($index + 1) . '.</strong> ' . esc_html($step) . '</p>';
        }

        return '<div data-c767-email="1" style="margin:0;padding:26px 12px;background:#dfe4ea;font-family:Arial,Helvetica,sans-serif;color:#101820;">'
            . '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Your Connect767 uniform quote request has been received.</div>'
            . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;"><tr><td align="center">'
            . '<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;border-collapse:collapse;background:#ffffff;">'
            . '<tr><td style="padding:10px;">'
            . '<div style="padding:26px 20px;border-radius:10px;background:#e9edf1;text-align:center;">'
            . ($logo_url !== '' ? '<img src="' . $logo_url . '" width="58" height="58" alt="Connect767" style="display:inline-block;width:58px;height:58px;border:0;object-fit:contain;vertical-align:middle;" />' : '')
            . '<div style="margin-top:8px;font-family:Georgia,Times New Roman,serif;font-size:28px;line-height:1.1;font-weight:700;color:#0b2418;">Connect767</div>'
            . '<div style="margin-top:5px;font-size:10px;line-height:1.4;font-weight:700;letter-spacing:2px;color:#007a4d;">CUSTOM UNIFORMS</div>'
            . '</div></td></tr>'
            . '<tr><td style="padding:18px 36px 8px;">'
            . '<h1 style="margin:0 0 12px;font-family:Georgia,Times New Roman,serif;font-size:24px;line-height:1.25;color:#101820;">' . esc_html($heading) . '</h1>'
            . ($greeting !== '' ? '<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#26313a;">' . esc_html($greeting) . '</p>' : '')
            . ($intro !== '' ? '<p style="margin:0;font-size:15px;line-height:1.6;color:#26313a;">' . esc_html($intro) . '</p>' : '')
            . ($attachment_note !== '' ? '<p style="margin:12px 0 0;font-size:13px;line-height:1.55;color:#5c6670;">' . esc_html($attachment_note) . '</p>' : '')
            . '</td></tr>'
            . '<tr><td style="padding:16px 10px 0;">'
            . '<div style="padding:17px;border-radius:9px;background:#e9edf1;text-align:center;">'
            . '<div style="font-size:10px;font-weight:700;letter-spacing:1.5px;color:#5c6670;">' . esc_html($reference_label) . '</div>'
            . '<div style="margin-top:7px;padding:12px 16px;border-radius:7px;background:#ffffff;font-family:Georgia,Times New Roman,serif;font-size:23px;font-weight:700;letter-spacing:2px;color:#006a46;">' . esc_html($reference) . '</div>'
            . '</div></td></tr>'
            . '<tr><td style="padding:18px 36px 0;">'
            . '<h2 style="margin:0 0 10px;font-size:15px;line-height:1.4;color:#101820;">' . esc_html($summary_heading) . '</h2>'
            . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border:1px solid #d9dee3;border-radius:8px;border-collapse:separate;border-spacing:0;overflow:hidden;background:#f9fafb;">' . $summary_html . '</table>'
            . '</td></tr>'
            . '<tr><td style="padding:20px 36px 0;">'
            . ($next_steps_heading !== '' && $next_steps_html !== '' ? '<h2 style="margin:0 0 8px;font-size:15px;line-height:1.4;color:#101820;">' . esc_html($next_steps_heading) . '</h2>' : '')
            . $next_steps_html
            . ($studio_url !== '' ? '<p style="margin:20px 0 0;"><a href="' . $studio_url . '" style="display:inline-block;padding:12px 20px;border-radius:7px;background:#006a46;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">' . esc_html($cta_label) . '</a></p>' : '')
            . '<p style="margin:18px 0 0;font-size:13px;line-height:1.55;color:#5c6670;">Questions? Reply to this email or contact <a href="' . esc_url($support_url) . '" style="color:#006a46;">support@connect767.com</a>.</p>'
            . '<p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#26313a;">Regards,<br><strong>The Connect767 Team</strong></p>'
            . '</td></tr>'
            . '<tr><td style="padding:24px 10px 10px;">'
            . '<div style="padding:18px 24px;border-radius:9px;background:#e9edf1;text-align:left;">'
            . ($footer_reason !== '' ? '<p style="margin:0 0 7px;font-size:11px;line-height:1.5;color:#5c6670;">' . esc_html($footer_reason) . '</p>' : '')
            . '<p style="margin:0 0 12px;font-size:11px;line-height:1.5;color:#5c6670;">Need help? <a href="' . esc_url($support_url) . '" style="color:#006a46;">Email support</a> &nbsp;|&nbsp; <a href="' . $website_url . '" style="color:#006a46;">Visit Connect767</a></p>'
            . '<div style="font-family:Georgia,Times New Roman,serif;font-size:20px;font-weight:700;color:#6d7781;">Connect767</div>'
            . '<p style="margin:10px 0 0;font-size:10px;line-height:1.5;color:#6d7781;">&copy; ' . esc_html(wp_date('Y')) . ' Connect767. All rights reserved.</p>'
            . '</div></td></tr>'
            . '</table></td></tr></table></div>';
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
        // Reserve room for totals and terms when the first page would otherwise be the last.
        $first_row_limit = count($items) > 6 ? 6 : 3;
        $pages = [['first' => true, 'rows' => array_splice($items, 0, $first_row_limit)]];
        while (!empty($items)) {
            $pages[] = ['first' => false, 'rows' => array_splice($items, 0, 12)];
        }
        $last_pricing_page = count($pages) - 1;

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
        $render_notes = function ($lines, $top) use ($text) {
            $section = $text(42, $top, 'ORDER NOTES', 8, 'F3', '0.03 0.47 0.26');
            foreach ($lines as $index => $note_line) {
                $section .= $text(42, $top - 16 - $index * 11, $note_line, 8.5, 'F1', '0.36 0.41 0.38');
            }
            return $section;
        };

        $notes_lines = [];
        $notes = trim((string) ($quote['notes'] ?? ''));
        if ($notes !== '') {
            foreach (preg_split('/\r\n|\r|\n/', $notes) as $paragraph) {
                array_push($notes_lines, ...$wrap($paragraph, 60));
            }
        }
        $document_title = trim((string) ($quote['documentTitle'] ?? 'Uniform Quote')) ?: 'Uniform Quote';
        $document_label = trim((string) ($quote['documentLabel'] ?? 'Official-Quote')) ?: 'Official-Quote';
        $terms_title = trim((string) ($quote['termsTitle'] ?? 'OFFICIAL QUOTE TERMS')) ?: 'OFFICIAL QUOTE TERMS';
        $terms = trim((string) ($quote['terms'] ?? 'Valid for 14 days, subject to final artwork approval, availability and payment confirmation. Shipping, taxes and design fees use the supplied delivery details. Customs duties remain the customer responsibility. Custom and predesigned uniforms are non-refundable.'));
        $terms_lines = $wrap($terms, 112);
        $terms_height = 25 + 10 * count($terms_lines);
        $totals = (array) ($quote['totals'] ?? []);
        $has_designer_fee = (float) ($totals['designerFee'] ?? 0) > 0;
        $last_table_top = $last_pricing_page === 0 ? 344 : 662;
        $summary_y = min($last_table_top - 41 - 30 * count($pages[$last_pricing_page]['rows']), 269);
        $terms_top = $summary_y - ($has_designer_fee ? 100 : 82);
        $notes_height = 24 + 11 * count($notes_lines);
        $inline_notes = $notes_lines && $terms_top - $terms_height - $notes_height >= 58;
        if ($notes_lines && !$inline_notes) {
            foreach (array_chunk($notes_lines, 50) as $chunk) {
                $pages[] = ['first' => false, 'notes' => $chunk];
            }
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
            $stream .= "0.00 0.22 0.12 rg 42 742 511 80 re f\n";
            if ($logo !== '') {
                // The white logo tile has rounded, unoutlined corners.
                $stream .= "1 1 1 rg 60 757 m 86 757 l 92.63 757 98 762.37 98 769 c\n"
                    . "98 795 l 98 801.63 92.63 807 86 807 c\n"
                    . "60 807 l 53.37 807 48 801.63 48 795 c\n"
                    . "48 769 l 48 762.37 53.37 757 60 757 c h f\n";
                $stream .= "q 38 0 0 38 54 763 cm /Logo Do Q\n";
            }
            $stream .= $text(108, 792, 'Connect767', 21, 'F2', '1 1 1');
            $stream .= $text(108, 775, 'C U S T O M   U N I F O R M S', 8, 'F1', '0.68 0.90 0.79');
            $stream .= $text(474, 797, 'connect767.com', 8, 'F2', '1 1 1');
            $stream .= $text(452, 781, 'support@connect767.com', 8, 'F1', '0.86 0.91 0.88');
            $stream .= $text(490, 765, '862-253-2076', 8, 'F1', '0.86 0.91 0.88');
            $stream .= "0.94 0.35 0.24 rg 42 738 511 4 re f\n";

            if ($page['first']) {
                $source_label = strtoupper((string) ($quote['sourceLabel'] ?? 'Custom Uniform Studio'));
                $stream .= $text(42, 711, $source_label, 8, 'F2', '0.03 0.47 0.26');
                $stream .= $text(42, 680, $document_title, 28, 'F3', '0.03 0.17 0.11');
                $stream .= $text(42, 661, 'Prepared from your Connect767 ' . (string) ($quote['sourceLabel'] ?? 'Custom Uniform Studio') . ' order.', 8.5, 'F1', '0.36 0.41 0.38');
                $stream .= "0.96 0.97 0.96 rg 366 644 187 72 re f\n";
                $stream .= $text(378, 702, 'Quote', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(446, 702, $reference, 8, 'F2');
                $stream .= $text(378, 684, 'Issued', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(474, 684, $issued_text, 8, 'F1');
                $stream .= $text(378, 666, 'Valid Until', 8, 'F2', '0.39 0.44 0.41');
                $stream .= $text(474, 666, $valid_text, 8, 'F1');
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
                $stream .= $text(42, 708, strtoupper($document_title) . ' - CONTINUED', 15, 'F3', '0.03 0.17 0.11');
                $stream .= $text(430, 708, 'Quote ' . $reference, 8, 'F1', '0.36 0.41 0.38');
                $stream .= $line(42, 692, 553, 692);
                $table_top = 662;
            }

            if (isset($page['notes'])) {
                $stream .= $render_notes($page['notes'], $table_top);
            } else {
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
            }

            if ($index === $last_pricing_page) {
                $total_y = $summary_y;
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
                if ($has_designer_fee) {
                    $stream .= $text($label_x, $total_y, $totals['designerFeeLabel'] ?? 'Connect767 Design Fee', 8.5, 'F1', '0.36 0.41 0.38');
                    $stream .= $text($value_x, $total_y, $money($totals['designerFee']), 8.5, 'F1');
                    $total_y -= 18;
                }
                $stream .= $line($label_x, $total_y + 6, 553, $total_y + 6, '0.03 0.17 0.11', 1.2);
                $stream .= $text($label_x, $total_y - 18, 'Total', 13, 'F2', '0.03 0.17 0.11');
                $stream .= $text(455, $total_y - 18, $money($totals['total'] ?? 0) . ' USD', 13, 'F2', '0.03 0.17 0.11');

                if ($inline_notes) {
                    $stream .= $render_notes($notes_lines, $terms_top - 5);
                    $terms_top -= $notes_height;
                }
                $terms_box = '42 ' . ($terms_top - $terms_height) . ' 511 ' . $terms_height;
                $stream .= "1.00 0.97 0.95 rg {$terms_box} re f\n0.94 0.85 0.81 RG 0.7 w {$terms_box} re S\n";
                $stream .= $text(52, $terms_top - 14, $terms_title, 7.5, 'F2', '0.62 0.24 0.17');
                foreach ($terms_lines as $line_index => $terms_line) {
                    $stream .= $text(52, $terms_top - 28 - $line_index * 10, $terms_line, 6.8, 'F1', '0.42 0.29 0.24');
                }
            } elseif (isset($page['rows'])) {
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

        $filename = sanitize_file_name('Connect767-' . $document_label . '-' . $reference . '.pdf');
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
        $detail_values = [];
        foreach (['templateName', 'sportLabel', 'fitType', 'kitType', 'collar', 'sleeve', 'logoApplication'] as $key) {
            $detail_values[$key] = sanitize_text_field((string) ($details[$key] ?? ''));
        }

        $quote_items = [];
        foreach (array_slice((array) $request->get_param('lineItems'), 0, 30) as $item) {
            $item = (array) $item;
            $label = sanitize_text_field((string) ($item['label'] ?? 'Item'));
            $quantity = max(0, min(999, absint($item['quantity'] ?? 0)));
            $unit_price = round(max(-100000, min(100000, (float) ($item['unitPrice'] ?? 0))), 2);
            $total = round(max(-100000, min(100000, (float) ($item['total'] ?? 0))), 2);
            $quote_items[] = ['label' => $label, 'quantity' => $quantity, 'unitPrice' => $unit_price, 'total' => $total];
        }
        if (empty($quote_items)) {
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
        $pdf = self::official_quote_pdf($reference, [
            'sourceLabel' => sanitize_text_field((string) ($details['sourceLabel'] ?? 'Custom Uniform Studio')),
            'customerName' => $customer_name,
            'customerEmail' => $customer_email,
            'customerPhone' => $contact['phone'] !== '' ? $contact['phone'] : $shipping['phone'],
            'customerClub' => $contact['club'] !== '' ? $contact['club'] : $shipping['company'],
            'notes' => $contact['notes'],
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
                sprintf('Connect767 — Official uniform quote — %s — %s', $reference, $customer_name),
                self::customer_quote_request_email_html([
                    'customer_name' => $customer_name,
                    'reference' => $reference,
                    'design_count' => max(1, absint($details['orderDesignCount'] ?? 1)),
                    'unit_count' => absint($details['unitCount'] ?? 0),
                    'sport' => $detail_values['sportLabel'] ?: 'Custom uniform',
                    'template' => $detail_values['templateName'] ?: 'Custom design',
                    'club' => $contact['club'] !== '' ? $contact['club'] : $shipping['company'],
                    'heading' => 'Official uniform quote ready.',
                    'greeting' => 'Hello ' . $customer_name . ',',
                    'intro' => 'Thank you for choosing Connect767. Your official uniform quote has been prepared and is ready for review.',
                    'attachment_note' => 'The attached PDF includes itemized pricing, delivery details, production selections, totals and the quote validity period.',
                    'reference_label' => 'QUOTE REFERENCE',
                    'summary_heading' => 'Quote summary',
                    'next_steps_heading' => 'Recommended next steps',
                    'next_steps' => [
                        'Review the attached PDF for pricing and production details.',
                        'Confirm any requested changes with the customer before approval.',
                        'Use the quote reference in all follow-up communication.',
                    ],
                    'cta_label' => 'Open Uniform Studio',
                    'footer_reason' => 'You received this email because an official Connect767 uniform quote was generated for review.',
                ]),
                $headers,
                [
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
        $request_reference = 'UQ-' . str_pad((string) $post_id, 6, '0', STR_PAD_LEFT);
        update_post_meta($post_id, 'quote_reference', $request_reference);

        $request_line_items = [];
        $request_total = 0.0;
        foreach ($quote_designs as $index => $design) {
            $quantity = max(1, (int) ($design['unitCount'] ?? 0));
            $unit_price = max(0, (float) ($design['unitPrice'] ?? 0));
            $line_total = max(0, (float) ($design['grandTotal'] ?? 0));
            if ($line_total <= 0 && $unit_price > 0) {
                $line_total = $quantity * $unit_price;
            }
            if ($unit_price <= 0 && $line_total > 0) {
                $unit_price = $line_total / $quantity;
            }
            $request_total += $line_total;
            $request_line_items[] = [
                'label' => sprintf('Design %d - %s', $index + 1, (string) ($design['template'] ?: 'Custom uniform')),
                'quantity' => $quantity,
                'unitPrice' => round($unit_price, 2),
                'total' => round($line_total, 2),
            ];
        }
        $request_total = max($request_total, (float) ($payload['grandTotal'] ?? 0));
        $request_pdf = self::official_quote_pdf($request_reference, [
            'documentTitle' => 'Quote Request Summary',
            'documentLabel' => 'Quote-Request-Summary',
            'termsTitle' => 'REQUEST SUMMARY',
            'terms' => 'This document confirms the details submitted to Connect767. It is not final pricing, artwork approval or a production authorization. A final official quote and production proof will follow after review.',
            'sourceLabel' => 'Custom Uniform Studio',
            'customerName' => $contact['name'] !== '' ? $contact['name'] : 'Customer',
            'customerEmail' => $contact['email'],
            'customerPhone' => $contact['phone'],
            'customerClub' => $contact['club'],
            'notes' => $contact['notes'],
            'deliveryMethod' => 'To be confirmed',
            'addressLines' => [],
            'templateName' => $template ?: 'Custom design',
            'sportLabel' => ucwords(str_replace(['-', '_'], ' ', (string) ($quote_designs[0]['sport'] ?: 'Custom uniform'))),
            'fitType' => $quote_designs[0]['fitType'] ?? '',
            'kitType' => $quote_designs[0]['kitType'] ?? 'Full',
            'collar' => $quote_designs[0]['collar'] ?? '',
            'sleeve' => $quote_designs[0]['sleeve'] ?? '',
            'logoApplication' => $quote_designs[0]['logoApplication'] ?? '',
            'unitCount' => $unit_count,
            'supporterCount' => count((array) ($quote_designs[0]['supporterJerseys'] ?? [])),
            'orderDesignCount' => count($quote_designs),
            'artworkCount' => 0,
            'rosterLineCount' => count($roster),
            'lineItems' => $request_line_items,
            'totals' => [
                'subtotal' => $request_total,
                'tax' => 0,
                'shipping' => 0,
                'shippingLabel' => 'Shipping to be confirmed',
                'designerFee' => 0,
                'total' => $request_total,
            ],
        ]);
        $request_attachments = is_wp_error($request_pdf) ? [] : [$request_pdf['path']];
        update_post_meta($post_id, 'request_pdf_generated', is_wp_error($request_pdf) ? 'no' : 'yes');
        if (!is_wp_error($request_pdf)) {
            update_post_meta($post_id, 'request_pdf_filename', $request_pdf['name']);
        }

        // Acknowledgement to the customer. Someone who has just spent twenty
        // minutes designing a kit and hit send with no confirmation has no way
        // to tell whether it worked. The generated request summary is attached
        // to both copies so the customer and support review the same details.
        $admin_email_sent = false;
        $customer_email_sent = false;
        try {
            $admin_email_sent = C767_Notifications::send_branded_mail(
                $to,
                $subject,
                $body,
                $headers,
                [
                    'cta_url' => admin_url('post.php?post=' . $post_id . '&action=edit'),
                    'cta_label' => 'Review quote',
                    'attachments' => $request_attachments,
                ]
            );

            if ($contact['email'] !== '' && !is_wp_error($request_pdf)) {
                $customer_email_sent = C767_Notifications::send_branded_mail(
                    $contact['email'],
                    'We received your Connect767 uniform quote request',
                    self::customer_quote_request_email_html([
                        'customer_name' => $contact['name'] !== '' ? $contact['name'] : 'there',
                        'reference' => $request_reference,
                        'design_count' => count($quote_designs),
                        'unit_count' => $unit_count,
                        'sport' => $quote_designs[0]['sport'] ?: 'Custom uniform',
                        'template' => $template ?: 'Custom design',
                        'club' => $contact['club'],
                    ]),
                    [],
                    ['attachments' => $request_attachments]
                );
            }
        } finally {
            if (!is_wp_error($request_pdf) && is_file($request_pdf['path'])) {
                unlink($request_pdf['path']);
            }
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
            'confirmationPdfAttached' => !is_wp_error($request_pdf) && (bool) $customer_email_sent,
            'confirmationPdfName' => is_wp_error($request_pdf) ? '' : $request_pdf['name'],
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
