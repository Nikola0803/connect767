<?php
/**
 * POST /connect767/v1/product-quotes — the shop Product Customizer's
 * "Request order" submission (src/pages/ProductCustomizerPage.jsx). Same
 * pattern as class-rest-uniform-quotes.php: stores the full design state
 * as a private `product_quote` post and emails the site admin, rather than
 * trying to re-render the design server-side — the client-generated PNG
 * preview is stored as-is.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_REST_Product_Quotes
{
    const NAMESPACE_ = 'connect767/v1';
    const MAX_QUANTITY = 500;
    const MAX_LAYERS = 50;
    const MAX_LAYERS_JSON_BYTES = 262144;
    const MAX_PREVIEW_BYTES = 3145728;
    const SLEEVE_LABELS = ['short' => 'Short sleeves', 'long' => 'Long sleeves', 'none' => 'Sleeveless'];

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
        add_action('add_meta_boxes_product_quote', [__CLASS__, 'register_proof_box']);
    }

    public static function register_proof_box()
    {
        add_meta_box('c767-product-proof', 'Customer design', [__CLASS__, 'render_proof'], 'product_quote', 'normal', 'high');
    }

    private static function valid_preview($preview)
    {
        if (!is_string($preview) || strlen($preview) > self::MAX_PREVIEW_BYTES
            || !preg_match('#^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$#D', $preview, $match)) {
            return false;
        }
        $bytes = base64_decode(explode(',', $preview, 2)[1], true);
        $info = $bytes ? @getimagesizefromstring($bytes) : false;
        return $info && $info['mime'] === 'image/' . $match[1] && $info[0] * $info[1] <= 16000000;
    }

    public static function render_proof($post)
    {
        if ($post->post_type !== 'product_quote' || !current_user_can('edit_post', $post->ID)) {
            return;
        }
        $data = json_decode((string) get_post_meta($post->ID, 'quote_payload', true), true);
        $preview = get_post_meta($post->ID, 'preview_image', true);
        $fields = [
            'Product' => $data['productType'] ?? '',
            'Sleeves' => self::SLEEVE_LABELS[$data['sleeveStyle'] ?? ''] ?? 'Not specified',
            'Color' => $data['color'] ?? '',
            'Quantity' => $data['quantity'] ?? '',
            'Sizes' => $data['sizes'] ?? '',
            'Contact' => get_post_meta($post->ID, 'contact_email', true),
        ];
        foreach ($fields as $label => $value) {
            printf('<p><strong>%s</strong> %s</p>', esc_html($label), esc_html($value));
        }
        if (self::valid_preview($preview)) {
            printf('<img style="max-width:100%%;height:auto" alt="Submitted design preview" src="%s">', esc_attr($preview));
        } else {
            echo '<p>Preview unavailable. Confirm the design with the customer before production.</p>';
        }
    }

    public static function register_routes()
    {
        register_rest_route(self::NAMESPACE_, '/product-quotes', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'submit'],
            'permission_callback' => '__return_true',
        ]);
    }

    public static function submit(WP_REST_Request $request)
    {
        $limited = C767_Stripe_Checkout::check_public_rate_limit('product-quote', 5, HOUR_IN_SECONDS);
        if (is_wp_error($limited)) {
            return $limited;
        }

        $product_type = sanitize_text_field((string) $request->get_param('productType'));
        $sleeve = $request->get_param('sleeveStyle') ?? '';
        $needs_sleeve = in_array(sanitize_title($product_type), ['t-shirt', 'tshirt', 'jersey', 'hoodie'], true);
        if (!is_string($sleeve) || (($needs_sleeve || $sleeve !== '') && !isset(self::SLEEVE_LABELS[$sleeve]))) {
            return new WP_Error('c767_sleeve_invalid', 'Choose short sleeves, long sleeves or sleeveless before requesting an order.', ['status' => 400]);
        }
        $quantity = filter_var($request->get_param('quantity'), FILTER_VALIDATE_INT, [
            'options' => ['min_range' => 1, 'max_range' => self::MAX_QUANTITY],
        ]);
        if ($quantity === false) {
            return new WP_Error('c767_quote_quantity', 'Enter a whole quantity between 1 and 500.', ['status' => 400]);
        }
        $layers = $request->get_param('layers');

        if (!is_array($layers) || empty($layers)) {
            return new WP_Error('c767_empty_design', 'Add at least one text or artwork layer before requesting an order.', ['status' => 400]);
        }
        if (count($layers) > self::MAX_LAYERS || strlen(wp_json_encode($layers)) > self::MAX_LAYERS_JSON_BYTES) {
            return new WP_Error('c767_design_too_large', 'The submitted design contains too much data.', ['status' => 413]);
        }

        $email = sanitize_email((string) $request->get_param('email'));
        if (!$email || !is_email($email)) {
            return new WP_Error('c767_quote_email_required', 'Enter a valid email address before requesting an order.', ['status' => 400]);
        }

        $preview = $request->get_param('previewImage');
        if (!self::valid_preview($preview)) {
            $too_large = is_string($preview) && strlen($preview) > self::MAX_PREVIEW_BYTES;
            return new WP_Error('c767_preview_invalid', 'A valid design preview is required. Go back to your design and try again.', ['status' => $too_large ? 413 : 400]);
        }

        $title = sprintf(
            '%s — qty %d — %s',
            $product_type ?: 'Custom product',
            $quantity,
            current_time('Y-m-d H:i')
        );

        $post_id = wp_insert_post([
            'post_type' => 'product_quote',
            'post_status' => 'private',
            'post_title' => $title,
        ], true);

        if (is_wp_error($post_id)) {
            return new WP_Error('c767_quote_failed', $post_id->get_error_message(), ['status' => 400]);
        }

        $payload = [
            'productType' => $product_type,
            'sleeveStyle' => $sleeve,
            'color' => sanitize_text_field((string) $request->get_param('color')),
            'quantity' => $quantity,
            'sizes' => sanitize_text_field((string) $request->get_param('sizes')),
            'layers' => $layers,
        ];

        // WordPress unslashes meta on write. Preserve escaped artwork text.
        update_post_meta($post_id, 'quote_payload', wp_slash(wp_json_encode($payload)));
        update_post_meta($post_id, 'quantity', $quantity);

        // The preview image is a large base64 PNG from html-to-image — store
        // it as its own meta key so it's easy to skip when just listing orders.
        update_post_meta($post_id, 'preview_image', $preview);

        update_post_meta($post_id, 'contact_email', $email);

        $user = get_user_by('id', get_current_user_id());
        $to = get_option('admin_email');
        $subject = sprintf('Connect767 — New custom product order — %s x%d', $product_type ?: 'product', $quantity);
        $body = sprintf(
            "Product: %s\nSleeves: %s\nQuantity: %d\nContact: %s\nSubmitted by: %s\n\nView in wp-admin: %s",
            $product_type ?: 'Custom product',
            self::SLEEVE_LABELS[$sleeve] ?? 'Not applicable',
            $quantity,
            $email ?: 'not provided',
            $user ? $user->user_email : 'Guest',
            admin_url('post.php?post=' . $post_id . '&action=edit')
        );
        C767_Notifications::send_branded_mail(
            $to,
            $subject,
            $body,
            $email ? ['Reply-To: ' . $email] : [],
            ['cta_url' => admin_url('post.php?post=' . $post_id . '&action=edit'), 'cta_label' => 'Review request']
        );

        do_action('c767_product_quote_submitted', $post_id);

        return rest_ensure_response([
            'id' => $post_id,
            'message' => "We've received your order request.",
        ]);
    }
}
