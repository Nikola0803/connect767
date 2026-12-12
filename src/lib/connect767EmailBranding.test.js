import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const cmsRoot = path.join(process.cwd(), "connect767-cms");

function phpFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return phpFiles(target);
    return entry.name.endsWith(".php") ? [target] : [];
  });
}

describe("Connect767 email branding", () => {
  it("keeps every direct wp_mail call behind the shared notification renderer", () => {
    const directMailFiles = phpFiles(cmsRoot)
      .filter((file) => /\bwp_mail\s*\(/.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(cmsRoot, file).replaceAll("\\", "/"));

    expect(directMailFiles).toEqual(["includes/class-notifications.php"]);
  });

  it("uses the shared template for account, quote, message, and commerce mail", () => {
    const notifications = fs.readFileSync(
      path.join(cmsRoot, "includes/class-notifications.php"),
      "utf8",
    );
    expect(notifications).toContain('data-c767-email="1"');
    expect(notifications).toContain('data-c767-email-title="1"');
    expect(notifications).toContain("background:#f8f5ef");
    expect(notifications).toContain("brand_outgoing_mail");
    expect(notifications).toContain("woocommerce_email_styles");
    expect(notifications).toContain('data-c767-woocommerce-email="1"');
    expect(notifications).toContain("woocommerce_email_css");
    expect(notifications).toContain("wp_mail_failed");
    expect(notifications).toContain("Connect767 mail handoff failed");
    expect(notifications).toContain("get_option('c767_directory_mail_from', 'no-reply@connect767.com')");
    expect(notifications).toContain("Reply-To: support@connect767.com");
    expect(notifications).toContain("if (!$has_reply_to)");

    for (const file of [
      "class-rest-messages.php",
      "class-rest-product-quotes.php",
      "class-rest-uniform-quotes.php",
    ]) {
      expect(
        fs.readFileSync(path.join(cmsRoot, "includes", file), "utf8"),
      ).toContain("C767_Notifications::send_branded_mail");
    }
  });

  it("reports the customer quote-email handoff instead of always claiming success", () => {
    const quotes = fs.readFileSync(
      path.join(cmsRoot, "includes/class-rest-uniform-quotes.php"),
      "utf8",
    );

    expect(quotes).toContain("$customer_email_sent = C767_Notifications::send_branded_mail");
    expect(quotes).toContain("'customer_email_sent'");
    expect(quotes).toContain("'confirmationEmailSent' => (bool) $customer_email_sent");
    expect(quotes).toContain("the confirmation email could not be sent");
  });

  it("routes internal uniform quote notifications to the support inbox", () => {
    const quotes = fs.readFileSync(
      path.join(cmsRoot, "includes/class-rest-uniform-quotes.php"),
      "utf8",
    );

    expect(quotes).toContain("'c767_uniform_quote_recipient'");
    expect(quotes).toContain("'support@connect767.com'");
    expect(quotes).toContain("$contact['email']");
  });

  it("only sends directory profile reminders to business listing accounts", () => {
    const notifications = fs.readFileSync(
      path.join(cmsRoot, "includes/class-notifications.php"),
      "utf8",
    );
    const buyerRegistration = fs.readFileSync(
      path.join(process.cwd(), "src/pages/AuthPage.jsx"),
      "utf8",
    );
    const listingRegistration = fs.readFileSync(
      path.join(cmsRoot, "includes/class-rest-listings.php"),
      "utf8",
    );
    const listingPage = fs.readFileSync(
      path.join(process.cwd(), "src/pages/AddListingPage.jsx"),
      "utf8",
    );

    expect(notifications).toContain(
      "get_user_meta($user->ID, 'c767_account_type', true) === 'business'",
    );
    expect(notifications).toContain("if ($is_business) {");
    expect(notifications).toContain("self::clear_profile_completion_reminders($user_id);");
    expect(notifications).toContain("Account type: Buyers Account (shopping and orders only)");
    expect(buyerRegistration).toContain('accountType: "customer"');
    expect(listingRegistration).toContain("insert_registration_user($account, 'business')");
    expect(listingRegistration).toContain("registration_session($user_id, 'business')");
    expect(listingPage).toContain("Your Listing Account Details");
  });

  it("sends quote requests through a dedicated protected-file confirmation email", () => {
    const commerce = fs.readFileSync(
      path.join(cmsRoot, "includes/class-woocommerce.php"),
      "utf8",
    );
    const artwork = fs.readFileSync(
      path.join(cmsRoot, "includes/class-ready-made-artwork.php"),
      "utf8",
    );

    expect(commerce).toContain("woocommerce_email_enabled_customer_on_hold_order");
    expect(commerce).toContain("Quote requested &mdash; no payment taken");
    expect(commerce).toContain("Files included with your request");
    expect(commerce).toContain("View quote request");
    expect(commerce).toContain("send_quote_request_confirmation");
    expect(commerce).toContain("_c767_quote_email_sent");
    expect(artwork).toContain("order_file_summaries");
    expect(artwork).toContain("never expose stored file bytes or data URLs");
  });
});
