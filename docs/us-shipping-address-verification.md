# Connect767 U.S. shipping address verification

## Provider selection

The checkout audit found country, region, and ZIP format checks and WooCommerce shipping-rate integrations. The application did not have a shared address lookup or postal delivery-point confirmation service.

Connect767 uses Lob US Autocomplete for interactive street suggestions and Lob US Verification for USPS Delivery Point Verification (DPV), address standardization, and postal indicators such as vacancy and no-stat. [Lob US address verification and autocomplete](https://help.lob.com/address-verification/ready-to-start-av/us-av-product-suite) · [Lob API reference](https://docs.lob.com/)

## Checkout behavior

- Street suggestions come from Lob as the shopper types. Selecting a suggestion fills the shipping form. Shoppers enter apartment, suite, or unit numbers manually. The verification step evaluates the complete address.
- DPV Y can pass when required components and postal indicators are compatible. DPV D asks for the missing apartment, suite, or unit. DPV S asks the shopper to correct an unconfirmed unit. DPV N, ambiguous results, missing confirmation, vacancy, or a non-delivery indicator lead to correction or manual review.
- Shoppers review any proposed change before accepting it. Confirming the exact correction can reuse Lob's recent verification of that corrected address. Other address changes require fresh evidence. The verified address is used for shipping and tax calculations. Address edits clear the browser's verification state.
- WooCommerce checks the exact shipping address again at checkout entry. Stripe, PayPal, and hosted checkout use the server-calculated order. Order storage retains the verified address identity and evidence for fulfillment checks.
- The Connect767 checkout serves physical Shop products, Pre-Design uniforms, Custom Uniform Studio, and applicable vendor products. Digital purchases and directory listings do not require postal verification. Dominica pickup and non-U.S. checkouts use their existing flows.
- The server starts with U.S. states and DC. Limit coverage to the destinations configured for the business. Alaska and Hawaii require available WooCommerce rates or an explicit uniform service policy. APO, FPO, DPO, and territorial service require explicit support for the destination and provider address format. A compatible USPS or carrier service is still required for a postal-only destination.

Postal confirmation establishes that an address is recognized in postal data. A carrier rate or configured service rule determines eligibility for that carrier. Actual physical delivery depends on the shipment and service.

## WordPress configuration

1. Create a Lob account, verify its email address, and confirm under **Plans & Usage** that Address Verification is on the **Developer** plan. For a free-only setup, leave **Billing → Payment Methods** empty. [Lob account setup](https://help.lob.com/developer-docs/api-quickstart-guide) · [Lob plans and usage](https://help.lob.com/account-management/account-settings) · [Lob billing](https://help.lob.com/account-management/billing)
2. In **Lob Dashboard → Settings → API Keys**, copy the **Live Secret API Key**. It starts with `live_`. The checkout requires the secret key and rejects publishable keys such as `live_pub_` and test keys such as `test_`. Save it as `C767_LOB_API_KEY` in the WordPress host's secret configuration. Keep it out of frontend environment variables, Git, screenshots, and support messages. [Lob API keys](https://help.lob.com/account-management/api-keys)
3. Set the following in `wp-config.php` before WordPress is loaded. The example reads the key from the host environment. Keep production verification disabled while deploying both the CMS and the frontend.

   ```php
   define('C767_LOB_API_KEY', getenv('C767_LOB_API_KEY') ?: '');
   define('C767_US_ADDRESS_VERIFICATION', false);
   ```

4. Open **WordPress → Connect767 → Shipping Addresses**. Set the allowed states and an optional daily lookup limit. Leave the cost estimates and daily spending cap blank for a free-only setup. Review the monthly verification usage before enabling the feature.
5. Configure matching WooCommerce zones and carrier methods for the eligible locations. For fixed-rate uniform shipping, enable `C767_US_ADDRESS_USPS_ONLY` only when the configured uniform fulfillment service supports postal-only addresses. Confirm postal-only compatibility for any explicitly allowed military region.
6. On staging, set `C767_US_ADDRESS_VERIFICATION` to `true` with a valid live secret. Confirm live autocomplete and verification on the account with authorized addresses, and complete the checkout checklist with WooCommerce sandbox gateways. Set the production flag to `true` after both deployments and the staging checks pass.

The optional `C767_US_ADDRESS_REGIONS` constant takes a list of allowed state codes. Use it to opt in to military regions `AA`, `AE`, and `AP` only after checking their shipping setup. The dashboard can narrow the server list. The optional `C767_US_ADDRESS_DAILY_LOOKUP_LIMIT` constant caps all provider calls for the site in each UTC day. It defaults to 1,000 calls before dashboard limits.

## Review and operational records

Authorized staff use **Connect767 → Shipping Addresses** to review customer requests. Verify the actual delivery point and check the intended carrier before deciding. Record a reason and supporting evidence. Customers use the same checkout tab to recheck their request. Approval belongs to the exact reviewed address and expires after seven days.

WooCommerce shows the original and verified address, provider, UTC time, DPV result, classification when available, carrier information, and historical verification records on the order. Changes to the shipping address require fresh evidence. Staff can review orders held for a changed or unverified address on the dashboard. After approval, staff release fulfillment through the normal WooCommerce order controls.

The dashboard shows today's requests and categorized failures, including provider authentication, quota, timeout, and response issues. Verification failures preserve shopper input and allow a retry or review. Manual review is available when the site or provider limit is reached. [Lob service status](https://lob.statuspage.io/)

PayPal approval for a verified U.S. order uses the exact supplied shipping address. WooCommerce's Verify Address interface is on Connect767's headless checkout. Native WooCommerce order-pay, classic checkout, and Store API hooks enforce the verification gate if those entry points are enabled. Native checkout has no separate autocomplete form in this release. [PayPal supplied shipping addresses](https://developer.paypal.com/v5/checkout/add-shipping/)

## Data handling

Autocomplete and verification run through fixed HTTPS provider endpoints. The provider receives postal address fields and the autocomplete request metadata required for the lookup. Payment details, order contents, and shopper email are kept in Connect767. Transient verification evidence is keyed to an address fingerprint. Suggestions are used for interactive completion only. Review secrets are stored as hashes, with the opaque reference held by the customer during checkout. Review pages require WooCommerce administration permission and nonce-protected changes.

The plugin uses WordPress posts and protected metadata for reviews, WooCommerce CRUD order metadata for audit records, and non-autoloaded WordPress options for request counters and settings. The daily cleanup removes queue records and detailed counters beyond 30 days. Order audit details follow existing order retention. Review Lob's service terms and the applicable data processing and retention conditions before production activation. [Lob Terms of Service](https://www.lob.com/terms) · [Lob Service-Specific Terms](https://www.lob.com/service-specific-terms)

## Free-plan limits

Lob's Developer plan is **$0 per month for 300 U.S. verification requests** and includes U.S. autocomplete. Confirm both endpoints on the live account during staging. Keep the payment method empty to prevent billed overages. Lob reports an account-level limit, so staging and other integrations using the same account can draw from the same allowance. [Lob Address Verification pricing](https://help.lob.com/address-verification/ready-to-start-av/av-pricing) · [Lob billing](https://help.lob.com/account-management/billing)

Connect767 caps outbound Lob verification requests at **300 per WordPress site per UTC calendar month**. Both autocomplete and verification use the daily lookup allowance. A verification using recent evidence for the exact address uses no additional allowance. Manual review is the fallback when the verification allowance is exhausted.

## Deployment and rollback

Deploy CMS 2.12.24 with enforcement explicitly disabled, deploy the matching frontend, confirm the admin settings, and run the staging checklist before enabling production verification. When migrating from Smarty, replace the previous provider settings with `C767_LOB_API_KEY`. Recheck U.S. addresses on open checkout sessions during cutover. Check Lob activity, shipping rates, and held orders after enabling verification.

If enrolment or shipping needs a rollback, set `C767_US_ADDRESS_VERIFICATION` to `false`. Leave existing audit records intact and review any held orders with fulfillment staff. Revert the frontend change and reinstall the prior CMS package only if the full release must be rolled back. Restore normal verification after the checkout and provider checks pass again.

## Staging acceptance checklist

Use authorized addresses for live Lob checks and mocked responses for error cases and quota exhaustion. Complete payment transitions with sandbox gateways and fulfillment disabled.

| Area | Check |
| --- | --- |
| Residential and commercial | Select a real suggestion, verify the address, check the classification and normalized ZIP+4, and confirm the eligible shipping rate and tax. |
| Corrections | Exercise an incorrect street number, nonexistent street, bad ZIP, and city or state mismatch. Verify that checkout waits for explicit confirmation and that an exact, recently verified correction can be accepted using the original Lob response. |
| Apartments | Exercise a missing unit and an unconfirmed unit. Enter the corrected unit manually, then verify again. |
| Carrier restrictions | Exercise PO Boxes and military formats with both a supported postal method and an incompatible carrier. Test Alaska and Hawaii using the configured zones. |
| Exceptions | Exercise a new building, vacancy, non-delivery, provider outage, authentication failure, and quota exhaustion. Check the retry controls and review queue. Check the monthly reset at the UTC boundary using mock calls. |
| Manual review | Submit a request, document the evidence and carrier checks, approve through WordPress, and recheck from the customer session. Reject approval reuse with a changed address or invalid token. |
| Checkout | Exercise Shop, Pre-Design, Custom Uniform Studio, and applicable vendor products with guests and existing accounts. Reopen a saved address and edit it after verification. Verify that card, PayPal, and hosted checkout wait until the server accepts the final address. |
| Server enforcement | Submit a checkout request with no verification and then with a changed street or unit. Verify that the server rejects the request before a gateway call. Hold an already tracked order after changing its destination. |
| Coverage | Check postcodes from Dominica, Canada, and Mexico and an eligible digital product. Confirm international rates and Dominica pickup in the existing checkout. |
| Responsive layout | Verify keyboard selection, touch selection, manual entry, correction comparison, and error messages at mobile and desktop widths. |

## Files and verification status

| Area | Files |
| --- | --- |
| Provider and administration | `connect767-cms/includes/class-us-shipping-address.php`, `connect767-cms/includes/class-us-address-admin.php`, `connect767-cms/connect767-cms.php`, `connect767-cms/readme.txt` |
| Server checkout and cart | `class-woocommerce.php`, `class-uniform-checkout.php`, `class-stripe-checkout.php`, `class-paypal-checkout.php`, `class-rest-vendor-products.php`, and `class-rest-account-state.php` under `connect767-cms/includes/` |
| Storefront | `src/components/UsShippingAddress.jsx`, `src/components/ListingProducts.jsx`, `src/pages/CheckoutPage.jsx`, `src/pages/UniformStudioPage.jsx`, `src/pages/ProductDetailPage.jsx`, `src/hooks/useCart.jsx`, `src/lib/apiClient.js`, `src/lib/mappers.js`, and `src/lib/uniformAddress.js` |
| Tests | `src/components/UsShippingAddress.test.jsx`, `src/hooks/useCart.test.jsx`, `src/lib/mappers.test.js`, `scripts/test-us-shipping-address.php`, and `scripts/test-us-address-admin.php` |

The storefront build and all 785 frontend tests passed. Local PHP fixtures passed 66 provider and checkout checks and 33 manual review and quota checks, including the UTC month rollover and the 301st verification being stopped before it reaches Lob. Live staging acceptance requires the site's private Lob credentials and access to the configured WooCommerce carrier and gateway accounts. Confirm both Lob endpoints, carrier plugins, native express extensions, and test gateway transitions in the staging checklist. Schedule cutover around unfinished checkout sessions because pre-release payment intents may already exist.
