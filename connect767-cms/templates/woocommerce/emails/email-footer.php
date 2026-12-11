<?php
/** Preserve the WooCommerce merchant footer inside the Connect767 shell. */

defined('ABSPATH') || exit;

$footer = get_option('woocommerce_email_footer_text', '');
if (apply_filters('woocommerce_is_email_preview', false)) {
    $preview_footer = get_transient('woocommerce_email_footer_text');
    if ($preview_footer !== false) {
        $footer = $preview_footer;
    }
}
$footer = (string) apply_filters('woocommerce_email_footer_text', $footer, $email ?? null);
$footer_html = wp_kses_post(wpautop(wptexturize($footer)));
?>
                </div>
            </td>
        </tr>
    </table>
</div>
<?php
echo C767_Notifications::email_layout_close([ // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
    'footer_reason' => 'This is a notification from Connect767 Shop.',
    'footer_html' => $footer_html,
]);
?>
</body>
</html>
