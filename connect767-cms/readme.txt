=== Connect767 CMS ===
Contributors: connect767
Requires at least: 6.0
Tested up to: 6.6
Requires PHP: 7.4
License: GPLv2 or later

Content management, REST API, auth, and WooCommerce checkout bridge for the
Connect767 headless React frontend.

== Description ==

This plugin is the backend for the Connect767 React app (see the frontend
repo's WORDPRESS.md for the full architecture this was built against). It:

* Registers the `listing` CPT (the directory) and `uniform_template` CPT
  (the Uniform Studio's gallery), plus `listing_category` and
  `uniform_sport` taxonomies.
* Ships a proper **Connect767 admin dashboard** — live content counts, a
  pending-listings review queue (Approve/Reject), and direct links into
  every content type. Not just stock WP post-list screens.
* Row-based editors for gallery images and reviews (add/remove rows in the
  post editor) instead of raw JSON textareas.
* Exposes all the fields the frontend expects under a synthetic `acf` REST
  field — no ACF plugin required (though it steps back automatically if you
  install real ACF Pro with matching field names later).
* Adds structured location fields (`location_country` / `location_region` /
  `location_city` / `location_display`) so filtering by country/state/city
  is possible from day one.
* Ships a self-contained JWT auth implementation (`connect767/v1/auth/*`) —
  no third-party JWT plugin needed.
* Adds a server-side AI Matching endpoint (`connect767/v1/match`) that
  mirrors the frontend's local scoring algorithm exactly.
* Adds authenticated listing submission (`connect767/v1/listings`) and
  Uniform Studio quote requests (`connect767/v1/uniform-quotes`).
* Bridges headless checkout to WooCommerce (`connect767/v1/checkout`) —
  creates a real WooCommerce order and hands off to WooCommerce's own
  hosted payment page, rather than reimplementing payment processing.
* Includes a one-click sample content importer (Connect767 menu in
  wp-admin) seeded from the exact same data the React app ships with
  locally, so the two stay in sync during development.

== Installation ==

1. Upload the `connect767-cms` folder to `/wp-content/plugins/`.
2. Activate the plugin through the "Plugins" menu in WordPress.
3. (Optional, for shop/checkout) Install and activate WooCommerce first.
4. Go to **Connect767** in the admin sidebar — the dashboard shows live
   content counts and everything you can manage.
5. Under **Connect767 → Import Sample Content**, click **Import sample
   content**.
6. In the React app, copy `.env.example` to `.env.local` and set
   `VITE_WP_BASE_URL` to this site's URL.
7. Restart the frontend dev server. It now reads from this backend instead
   of local fixtures.

Pairs with the separate **Connect767 Frontend Loader** plugin if you want
WordPress to serve the built React app directly at this site's domain
instead of hosting it elsewhere — entirely optional, this plugin's REST API
works the same either way.

== CORS ==

By default, only `http://localhost:5173` and `http://localhost:4173` (Vite's
dev and preview ports) are allowed to call the REST API with credentials.
Add your production frontend origin via the `c767_allowed_origins` filter,
e.g. in a small mu-plugin or your theme's `functions.php`:

    add_filter('c767_allowed_origins', function ($origins) {
        $origins[] = 'https://app.connect767.com';
        return $origins;
    });

== Payments ==

This plugin does not process payments itself. `/connect767/v1/checkout`
creates a WooCommerce order and returns WooCommerce's own checkout payment
URL — configure your payment gateways (Stripe, PayPal, etc.) in WooCommerce
as normal under WooCommerce → Settings → Payments.

== Uninstall notes ==

This plugin does not delete any content on deactivation or uninstall.
Listings, uniform templates, and quote requests remain in the database as
regular posts.

== Changelog ==

= 2.17.25 =
* Include early access to Shop sales and new features in the Classified benefits email.

= 2.17.24 =
* Add the Connect767 logo to shared HTML signatures and stock profile reminder headers. Preserve custom reminders.

= 2.17.23 =
* Add the administrator Payments Dashboard, period filters and CSV export. Record the time of newly verified booking payments.

= 2.17.22 =
* Queue the owner's Classified benefits and blog invitation five minutes after a new listing's verified payment. Exclude upgrades and renewals.

= 2.17.21 =
* Email info@connect767.com a separate receipt for each new verified Stripe or PayPal Classified payment, including upgrades and renewals.
* Keep the transaction reference, confirmed amount and term dates tied to the original payment when delivery is delayed.

= 2.17.20 =
* Require at least two complete sentences before submitting a new directory listing.
* Let owners save unfinished listing descriptions as drafts.

= 2.17.19 =
* Add verified-purchase Shop reviews. Moderate new reviews under Products > Reviews in WooCommerce.
* Share approved product ratings and reviews with the storefront and product structured data.

= 2.17.18 =
* Restore verified vendor product reviews and keep ratings in sync with moderation.
* Track 12-month terms for new confirmed Classified payments. Keep existing grants and public listings intact.
* Validate uniform order quantities and retain custom garment choices and proofs in product quotes.

= 2.17.17 =
* Remove the Connect767 Design Fee from new custom and pre-designed uniform orders and official quotes.

= 2.17.16 =
* Retry failed publication writes for eligible, completed listings. Preserve moderation and Classified payment requirements.
* Queue business registration, listing and payment notifications with duplicate protection and bounded retries.
* Skip unused image sizes on listing logos and galleries while retaining responsive covers.
* Run WP-Cron regularly for queued work. See docs/listing-publication.md for rollout, monitoring and rollback.

= 2.17.15 =
* Protect account drafts with per-owner keys, atomic revisions, conflict recovery and durable terminal states.
* Validate and stage listing photos, protect unpublished attachments from discovery and preserve gallery order.
* Commit final details and booking together and reuse pending Classified payment attempts after connection loss.
* Install the draft sync table on first use. See docs/listing-draft-sync.md in the repository for rollout and rollback.

= 2.17.14 =
* Keep a published Free listing and its network public while a Classified upgrade awaits confirmed Stripe or PayPal payment.

= 2.17.13 =
* Add directory profile following, professional connection requests, My Network, in-app alerts, and a Following community feed with relationship privacy and account-wide blocking.
* Migrate existing listing follows as private account follows without publishing buyer information.

= 2.17.12 =
* Preserve the cart after a hosted WooCommerce checkout is canceled and verify payment status before removing purchased items.

= 2.17.11 =
* Add a listing owner media endpoint for editing profile photos, cover photos, and galleries independently of listing settings.

= 2.17.10 =
* Add Consultation as a booking type with meeting durations, free and paid pricing, and confirmed meeting links.

= 2.17.9 =
* Adds authenticated server-side listing drafts with cross-device dashboard recovery.
* Keeps the existing mobile browser fallback while excluding passwords, payout details and private meeting credentials from draft synchronization.

= 2.17.8 =
* Restrict directory profile reminders to business listing accounts so Buyers Accounts never receive listing-onboarding reminders.

= 2.17.7 =
* Create a business account only after its first listing and settings have been saved during final submission.
* Keep incomplete listing submissions private and require final confirmation before moving them out of draft.

= 2.17.6 =
* Give Buyers Account registrations a Shop welcome email with a buyer-specific subject, greeting, and Shop link.

= 2.17.5 =
* Allow a custom maximum meeting length in whole minutes up to 24 hours. Customers can choose the exact maximum or the regular 15-minute increments.

= 2.17.4 =
* Add a Free pricing option for appointments and services. Free meetings use the booking request and approval process without payment.

= 2.17.3 =
* Add 13 industries across Services, Rentals, and Events, including Music Artiste, DJ Services, and Mechanic.
* Make performer and mechanic search aliases available in directory searches and support daily booking for event venues and event equipment.

= 2.17.2 =
* Show the Shop order email date after the order number in MM/DD/YYYY format without parentheses.

= 2.17.1 =
* Remove square brackets from outgoing email subjects and body text, including WooCommerce plain-text emails.

= 2.17.0 =
* Share the cream-and-green Connect767 email layout across native Shop emails, Custom Uniform quote emails, and directory listing notifications.
* Keep WooCommerce order content and plain-text email support, and preserve Uniform Studio quote PDF attachments.

= 2.16.0 =
* Automatically publish new Free listings after setup and new Classified listings after setup and verified payment. Send one administrator submission notice with a link to manage the listing.
* Apply contact visibility rules to all public REST listing fields before and after publication.

= 2.15.2 =
* Send one administrator review notification for each new submitted listing. Business signup still sends a welcome email to the account owner.
* Simplify the listing review email subject and remove the small label above the heading.

= 2.15.1 =
* Allow guest checkout for standard Shop products and require a signed-in customer for orders containing a pre-designed uniform.

= 2.15.0 =
* Record customer delivery address confirmation, landmark and delivery instructions on WooCommerce orders. Show the current review status and a street-level Google Maps link in the order admin.

= 2.14.7 =
* Identify which owned listings are eligible to share as public booking profiles.

= 2.14.6 =
* Include the customer's shared public profile in all listing-owner booking emails, including reminder and reschedule notices.
* Indicate when an owner email has no shared profile and report successful attachment to the booking form.

= 2.14.5 =
* Show the shared customer profile as the only profile link in listing-owner booking emails.

= 2.14.4 =
* Include the customer’s shared public profile in the listing owner’s booking request email and confirmation.

= 2.14.3 =
* Restore the listing owner's booking confirmation layout with inline meeting, listing, and shared customer profile links.

= 2.14.2 =
* Always provide the WordPress site time zone to the public booking form as a safe fallback when a listing-specific zone is unavailable.
* Prevent the booking card from displaying a generic time-zone placeholder.

= 2.14.1 =
* Expose each listing's effective booking time zone so customers see the zone used for appointment validation and confirmation.
* Highlight, explain, and focus missing or invalid booking fields before a request is sent.

= 2.14.0 =
* Add separate customer and listing-owner booking notification preferences, secure guest booking management, a durable reminder queue, and calendar invitations.
* Configure a system WP-Cron runner and validate email delivery before enabling booking notifications on a production site.

= 2.13.8 =
* Prevent a duplicate Connect767 CMS installation from crashing WordPress when activated. Update the existing plugin in place.

= 2.13.7 =
* Improves mobile access to listing review, shipping address review, and payout tables with labelled, keyboard-scrollable regions.

= 2.13.6 =
* Shows the requester’s name in the host confirmation banner and removes the small label above it.

= 2.13.5 =
* Lets signed-in clients share a published listing they own with the booking host, and links to that profile in the host's confirmation email.

= 2.13.4 =
* Lets listing owners archive and restore confirmed bookings after the appointment ends or the rental checkout date passes.
* Includes the saved meeting link in the host's appointment confirmation email.

= 2.13.3 =
* Removes the small text label above customer booking emails and explains when an appointment meeting link will arrive.

= 2.13.2 =
* Lets administrators send a sample appointment confirmation with a meeting link and attendee instructions without creating a booking.

= 2.13.1 =
* Adds one tall meeting-details field for links, passcodes, dial-in details, and attendee instructions.
* Keeps private instructions hidden until a booking is confirmed, then includes them in confirmations, dashboards, emails, and calendar files.

= 2.13.0 =
* Adds a compact cached shop-catalog response while retaining full image, variation, and size-guide data on product-detail requests.
* Adds privacy-minimized, 10% sampled real-user LCP, INP, CLS, FCP, and TTFB collection to Marketing & Growth.
* Shows 75th-percentile performance results and a threshold warning to administrators without storing IP addresses or personal data.

= 2.12.27 =
* Adds a professional personalized greeting to official uniform quote emails using the quote contact's name.
* Refines the opening copy so the recipient is thanked before reviewing the attached official quote PDF.

= 2.12.26 =
* Applies the polished Connect767 quote layout to the live Email Official Quote action instead of the previous one-line message.
* Adds professional quote-ready wording, a reference panel, order summary, follow-up guidance, support links, and a branded footer while preserving the attached PDF.

= 2.12.25 =
* Redesigns the Uniform Studio quote-request confirmation email with a clear request reference, compact order summary, next steps, and Connect767 footer.
* Generates and attaches a branded quote-request summary PDF to both the customer confirmation and the monitored support email.
* Records the generated attachment name and reports attachment status in the quote API response.

= 2.12.24 =
* Uses Lob for US shipping address suggestions and postal delivery-point verification.
* Limits each WordPress site to 300 live Lob verification requests per UTC calendar month and offers manual review when verification is unavailable.
* Enables Lob verification with `C767_US_ADDRESS_VERIFICATION` and a live secret stored in `C767_LOB_API_KEY`.

= 2.12.23 =
* Adds configurable US shipping address autocomplete and postal delivery-point verification.
* Adds private manual review, WooCommerce verification records, and provider usage limits.

= 2.12.22 =
* Updates Custom Uniform Studio Caribbean shipping to US$500 for 10–21 units, US$650 for 22–30, US$750 for 31–50, and US$1,000 for 51 or more.

= 2.12.21 =
* Updates Custom Uniform Studio Caribbean shipping tiers: US$450 for 10–21 units, US$500 for 22–30, US$600 for 31–50, and US$800 for 51 or more.

= 2.12.20 =
* Removes brackets from the official quote email subject and replaces the footer image with Connect767 text.

= 2.12.19 =
* Simplifies official quote emails to one sentence in the existing branded template.
* Keeps order notes and the complete quote terms in the attached PDF.

= 2.12.18 =
* Adds a rounded white background behind the Connect767 logo in the official quote preview and PDF.

= 2.12.17 =
* Adds the approved dark-green Connect767 banner and orange accent to generated official quote PDFs.
* Synchronizes the printable preview and emailed attachment header, metadata card and borderless logo treatment.

= 2.12.16 =
* Removes the visible square border around the Connect767 logo on official quote PDFs.
* Moves the USD currency label from the quote header to the final total amount.

= 2.12.15 =
* Rebuilds official quote attachments to match the approved customer-facing A4 quote layout.
* Includes the current Connect767 AI logo, customer and delivery details, production summary, itemized pricing, totals, terms and company contact information.

= 2.12.14 =
* Renames Print Quote to Generate Official Quote in both uniform checkout workflows.
* Generates a branded official quote PDF server-side and attaches it to support@connect767.com quote emails.

= 2.12.13 =
* Adds signed-in Print Quote and Email Quote workflows to both the Custom Uniform Studio and ready-made uniform checkout.
* Sends the complete customer-visible quote, including contact, delivery, production, discount, line-item and total details, to support@connect767.com.

= 2.12.12 =
* Raises signed-in AI usage to 15 prompts per active day.
* Limits pre-order AI access to two active days per UTC week, while paid uniform customers retain the daily allowance without the weekly-day restriction.
* Displays the daily prompt balance and pre-order weekly-day usage in the Design Studio.

= 2.12.11 =
* Routes internal Uniform Studio quote notifications to support@connect767.com while preserving customer confirmations at the customer's submitted address.

= 2.12.10 =
* Routes quote and directory transactional mail through the verified no-reply Brevo connection instead of sending from and to info@connect767.com.
* Adds support@connect767.com as the default Reply-To address while preserving customer Reply-To headers on administrator quote notifications.

= 2.12.9 =
* Returns customers to the same checkout or Uniform Studio review step after sign-in or registration.
* Uses the verified Connect767 sender for quote confirmations and records customer/admin mail handoff results on each quote.
* Prevents the success screen from claiming a confirmation email was sent when WordPress reports a mail failure.

= 2.12.8 =
* Standardizes Shop, WooCommerce order, directory and quote-request emails with the approved cream card, green title bar and Connect767 footer.
* Reapplies WooCommerce branding at the final mail stage so administrator new-order emails cannot lose the approved formatting.

= 2.12.7 =
* Adds an independent Short or Long sleeve choice to each Design Studio supporter-jersey size row.
* Applies the existing US$2.00 long-sleeve upgrade to supporter jerseys in saved designs, quotes and server-authoritative checkout.
* Aligns Design Studio supporter-jersey sizes with the current XS–3XL size list.

= 2.12.6 =
* Adds an independent Short or Long sleeve choice to each ready-made supporter-jersey size row.
* Applies the existing US$2.00 long-sleeve upgrade consistently in the browser and server-authoritative checkout.

= 2.12.5 =
* Sets the Dominica pickup-service charge to a flat US$60.00 throughout checkout.
* Keeps the service inclusions and separately billed government customs-duty disclosure visible.

= 2.12.4 =
* Adds the EC$150.00 XCD Dominica pickup-service charge to checkout as US$55.56 at the fixed EC$2.70-to-US$1.00 rate.
* Discloses that the pickup service includes customs-clearance processing, brokerage services and pickup-location scheduling, while government customs duties, taxes and assessments remain the customer's separate responsibility.

= 2.12.3 =
* Enforces the confirmed Uniform Studio minimum quantities consistently for every sport category.
* Keeps North America and Caribbean shipping boundaries aligned between the browser and WooCommerce checkout.
* Adds free local pickup in Dominica as a validated fulfillment option without weakening server-side checkout rules.
* Corrects outdated Cricket minimum-order guidance in the Uniform Studio.

= 2.12.1 =
* Uses the listing cover photo as the signed-in account avatar when no Profile Photo is available, including a broken-image fallback with saved crop positioning.

= 2.12.0 =
* Adds an authenticated account-state endpoint for securely syncing saved listings and cart contents across a customer's signed-in devices.

= 2.11.0 =

* Added per-product store availability for Both stores, Dominica only, or United States only.
* Extended the same availability controls to products sold from every listing storefront.
* Added store filtering to the public product APIs and enforced availability during Stripe, PayPal, and WooCommerce checkout.

= 2.10.4 =

* Added a dedicated customer email for quote requests with quote status, order summary, protected attachment names, file types, placement notes, secure order access, and clear next steps.
* Prevented the standard WooCommerce on-hold payment message from being sent for quote requests while retaining administrator order notifications.

= 2.10.3 =

* Added a reliable `robots.txt` response for the private `admin.` CMS origin.
* Reinforced `noindex`, `nofollow`, and `noarchive` headers and disabled CMS-origin sitemaps without changing public-host installs.

= 2.10.0 =

* Added a Campaign Workspace that turns approved marketing strategies into assignable, measurable execution tasks.
* Added campaign dates, ownership, status, planning budget caps, UTM link generation, progress tracking, manual tasks, and CSV export.
* Preserved explicit administrator control: the workspace never publishes, sends outreach, creates ads, or spends money automatically.

= 2.3.2 =

* Sets the daily registered-user AI allowance to five prompts.
* Migrates existing allowance settings without resetting usage or changing other studio settings.

= 2.0.15 =

* Added category-specific uniform prices, minimum quantities, and product descriptions.
* Updated Caribbean uniform-studio shipping bands while retaining North America rules.
* Kept server-side quote and checkout validation aligned with the design studio.
