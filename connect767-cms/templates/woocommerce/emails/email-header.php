<?php
/** Connect767 shell around the native WooCommerce HTML email body. */

defined('ABSPATH') || exit;

$heading = $email_heading ?? 'Connect767 Shop';
$layout_args = [];
if (isset($email) && is_callable([$email, 'get_preheader'])) {
    $layout_args['preheader'] = $email->get_preheader();
}
?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
    <meta charset="<?php bloginfo('charset'); ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title><?php echo esc_html($heading); ?></title>
</head>
<body style="margin:0;padding:0;">
<?php echo C767_Notifications::email_layout_open($heading, $layout_args); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
<div id="body_content">
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
        <tr>
            <td style="padding:0;">
                <div id="body_content_inner">
