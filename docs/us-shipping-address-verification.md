# Connect767 U.S. shipping address verification

## Provider selection

The checkout audit found country, region, and ZIP format checks and WooCommerce shipping-rate integrations. The application did not have a shared address lookup or postal delivery-point confirmation service.

Connect767 uses [Smarty US Autocomplete v2](https://www.smarty.com/docs/apis/us-autocomplete/reference) for interactive suggestions and the [US Street Address API](https://www.smarty.com/docs/apis/us-street-api/reference) for USPS Delivery Point Verification (DPV). One provider supplies both services, including structured secondary-unit data and postal indicators for vacancy and no-stat. The current Autocomplete v2 endpoint is available to new customers.

[USPS Addresses v3](https://developers.usps.com/addressesv3) supplies standardization and postal indicators after receiving a street and state. Interactive lookup would require a separate integration. [Google Address Validation](https://developers.google.com/maps/documentation/javascript/address-validation/handle-us-address) supports USPS CASS data, with Places Autocomplete as a separate service. Smarty provides both parts of this checkout workflow using a single account.

## Checkout behavior

- Street suggestions come from the provider as the shopper types. Selecting a suggestion fills the shipping form. The separate verification step evaluates the complete address.
- DPV Y can pass when required components and postal indicators are compatible. DPV D asks for the missing apartment, suite, or unit. DPV S asks the shopper to correct an unconfirmed unit. DPV N, ambiguous results, missing confirmation, vacancy, or a non-delivery indicator lead to correction or manual review.
- Shoppers review any proposed change before accepting it. The final address is rechecked and used for shipping and tax calculations. Address edits clear the browser's verification state.
- WooCommerce checks the exact shipping address again at checkout entry. Stripe, PayPal, and hosted checkout use the server-calculated order. Order storage retains the verified address identity and evidence for fulfillment checks.
- The Connect767 checkout serves physical Shop products, Pre-Design uniforms, Custom Uniform Studio, and applicable vendor products. Digital purchases and directory listings do not require postal verification. Dominica pickup and non-U.S. checkouts use their existing flows.
- The server starts with U.S. states and DC. Limit coverage to the destinations configured for the business. Alaska and Hawaii require available WooCommerce rates or an explicit uniform service policy. APO, FPO, DPO, and territorial service require explicit support for the destination and provider address format. A compatible USPS or carrier service is still required for a postal-only destination.

Postal confirmation establishes that an address is recognized in postal data. A carrier rate or configured service rule determines eligibility for that carrier. Actual physical delivery depends on the shipment and service.

## WordPress configuration

1. On staging, use a Smarty trial or existing account with licenses for US Address Autocomplete and US Address Verification. Create server credentials scoped to this integration.
2. Put the authentication ID and token in the WordPress host's secret configuration. Keep them out of frontend environment variables, Git, screenshots, and support messages.
3. Set the following in `wp-config.php` before WordPress is loaded. The environment variable names are examples. Keep verification disabled until both staging and the corresponding frontend deployment are ready.

   ```php
   define('C767_SMARTY_AUTH_ID', getenv('C767_SMARTY_AUTH_ID') ?: '');
   define('C767_SMARTY_AUTH_TOKEN', getenv('C767_SMARTY_AUTH_TOKEN') ?: '');
   define('C767_US_ADDRESS_VERIFICATION', false);
   ```

4. Open **WordPress → Connect767 → Shipping Addresses**. Set allowed states, an optional daily lookup limit, and the contract's unit rates. A daily spending cap uses the more expensive of the two lookup rates to bound calls conservatively. WordPress records estimates. Smarty remains the source of billing and balance information.
5. Configure matching WooCommerce zones and carrier methods for the eligible locations. For fixed-rate uniform shipping, enable `C767_US_ADDRESS_USPS_ONLY` only when the configured uniform fulfillment service supports postal-only addresses. Confirm postal-only compatibility for any explicitly allowed military region.
6. Complete a staging scenario for each checkout and payment entry point, using WooCommerce test gateway settings and the provider's approved test lookups. Once both code deployments and staging checks are ready, set `C767_US_ADDRESS_VERIFICATION` to `true`.

The optional `C767_US_ADDRESS_REGIONS` constant takes a list of allowed state codes. Use it to opt in to military regions `AA`, `AE`, and `AP` only after checking their shipping setup. The dashboard can narrow the server list. The optional `C767_US_ADDRESS_DAILY_LOOKUP_LIMIT` constant caps provider calls in each UTC day. It defaults to 1,000 calls before dashboard limits. For account coverage and plan caps, confirm both Smarty subscriptions.

## Review and operational records

Authorized staff use **Connect767 → Shipping Addresses** to review customer requests. Verify the actual delivery point and check the intended carrier before deciding. Record a reason and supporting evidence. Customers use the same checkout tab to recheck their request. Approval belongs to the exact reviewed address and expires after seven days.

WooCommerce shows the original and verified address, provider, UTC time, DPV result, classification when available, carrier information, and historical verification records on the order. Changes to the shipping address require fresh evidence. Staff can review orders held for a changed or unverified address on the dashboard. After approval, staff release fulfillment through the normal WooCommerce order controls.

The dashboard shows today's requests and categorized failures, including provider authentication, quota, timeout, and response issues. [Smarty's status page](https://status.smarty.com/) separates upstream incidents from local errors. Verification failures preserve shopper input and allow a retry or review. Manual review is the configured recovery path for this release.

PayPal approval for a verified U.S. order uses the exact supplied shipping address. WooCommerce's Verify Address interface is on Connect767's headless checkout. Native WooCommerce order-pay, classic checkout, and Store API hooks enforce the verification gate if those entry points are enabled. Native checkout has no separate autocomplete form in this release. [PayPal supplied shipping addresses](https://developer.paypal.com/v5/checkout/add-shipping/)

## Data handling

Autocomplete and verification run through fixed HTTPS provider endpoints. The provider receives postal address fields and the autocomplete request metadata required for the lookup. Payment details, order contents, and shopper email are kept in Connect767. Transient verification evidence is keyed to an address fingerprint. Suggestions are used for interactive completion only. Review secrets are stored as hashes, with the opaque reference held by the customer during checkout. Review pages require WooCommerce administration permission and nonce-protected changes.

The plugin uses WordPress posts and protected metadata for reviews, WooCommerce CRUD order metadata for audit records, and non-autoloaded WordPress options for request counters and settings. It creates no new database tables. The daily cleanup removes queue records and detailed counters beyond 30 days. Order audit details follow existing order retention. Settlement and refund records are outside the address review lifecycle. Review the account's [Smarty product terms](https://www.smarty.com/legal/product-terms) and [data processing terms](https://www.smarty.com/legal/data-processing-addendum) before production activation, including any account-specific retention conditions.

## Operating cost example

Smarty published an example plan at **$21/month** for 5,000 autocomplete lookups and a monthly verification example at **$17/month** for 1,000 verifications. That is **about $38/month** at those example tiers. Each suggestion request consumes a lookup and a corrected address may need a second verification. Use account terms to estimate real spending and reserve headroom for guest checkouts that never reach payment.

[Autocomplete pricing](https://www.smarty.com/products/us-address-autocomplete) · [Verification pricing examples](https://www.smarty.com/blog/monthly-vs-annual-plans-how-to-choose) · [Lookup counting](https://www.smarty.com/docs/account/lookup-calculations)

## Deployment and rollback

Deploy CMS 2.12.23 with enforcement explicitly disabled, deploy the matching frontend, confirm the admin settings, and run the staging checklist before enabling production verification. Check provider activity, shipping rates, and held orders after cutover.

If enrolment or shipping needs a rollback, set `C767_US_ADDRESS_VERIFICATION` to `false`. Leave existing audit records intact and review any held orders with fulfillment staff. Revert the frontend change and reinstall the prior CMS package only if the full release must be rolled back. Restore normal verification after the checkout and provider checks pass again.

## Staging acceptance checklist

Use provider-approved test inputs for live provider checks. Use mocked responses for cases the trial does not support. Complete payment transitions with sandbox gateways and fulfillment disabled.

| Area | Check |
| --- | --- |
| Residential and commercial | Select a real suggestion, verify the address, check the classification and normalized ZIP+4, and confirm the eligible shipping rate and tax. |
| Corrections | Exercise an incorrect street number, nonexistent street, bad ZIP, and city or state mismatch. Verify that only a customer-confirmed correction can continue. |
| Apartments | Exercise a missing unit and an unconfirmed unit. Confirm unit selection or manual correction, then verify again. |
| Carrier restrictions | Exercise PO Boxes and military formats with both a supported postal method and an incompatible carrier. Test Alaska and Hawaii using the configured zones. |
| Exceptions | Exercise a new building, vacancy, non-delivery, provider outage, authentication failure, and quota exhaustion. Check the retry controls and review queue. |
| Manual review | Submit a request, document the evidence and carrier checks, approve through WordPress, and recheck from the customer session. Reject approval reuse with a changed address or invalid token. |
| Checkout | Exercise Shop, Pre-Design, Custom Uniform Studio, and applicable vendor products with guests and existing accounts. Reopen a saved address and edit it after verification. Verify that card, PayPal, and hosted checkout wait until the server accepts the final address. |
| Server enforcement | Submit a checkout request with no verification and then with a changed street or unit. Verify that the server rejects the request before a gateway call. Hold an already tracked order after changing its destination. |
| Coverage | Check postcodes from Dominica, Canada, and Mexico and an eligible digital product. Confirm international rates and Dominica pickup in the existing checkout. |
| Responsive layout | Verify keyboard selection, touch selection, manual entry, correction comparison, and error messages at mobile and desktop widths. |

## Files and local test results

| Area | Files |
| --- | --- |
| Provider and administration | `connect767-cms/includes/class-us-shipping-address.php`, `connect767-cms/includes/class-us-address-admin.php`, `connect767-cms/connect767-cms.php`, `connect767-cms/readme.txt` |
| Server checkout and cart | `class-woocommerce.php`, `class-uniform-checkout.php`, `class-stripe-checkout.php`, `class-paypal-checkout.php`, `class-rest-vendor-products.php`, and `class-rest-account-state.php` under `connect767-cms/includes/` |
| Storefront | `src/components/UsShippingAddress.jsx`, `src/components/ListingProducts.jsx`, `src/pages/CheckoutPage.jsx`, `src/pages/UniformStudioPage.jsx`, `src/pages/ProductDetailPage.jsx`, `src/hooks/useCart.jsx`, `src/lib/apiClient.js`, `src/lib/mappers.js`, and `src/lib/uniformAddress.js` |
| Tests | `src/components/UsShippingAddress.test.jsx`, `src/hooks/useCart.test.jsx`, `src/lib/mappers.test.js`, `scripts/test-us-shipping-address.php`, and `scripts/test-us-address-admin.php` |

- The frontend test suite passed 785 tests. It includes the autocomplete keyboard flow, explicit correction approval, payment gating, proof invalidation after an edit, manual review recheck, cart shipping flags, and regression coverage for existing checkout flows.
- Local PHP checks passed 39 postal-provider and checkout scenarios and 25 manual-review and administration scenarios. Additional mock checks covered vendor fulfillment and the immutable PayPal shipping payload.
- A mobile Chromium run with a mocked provider passed touch selection, address population, payment gating, and layout at 390 pixels.

Production acceptance requires both active Smarty products, the site's private credentials, and staging access to the configured WooCommerce carrier and gateway accounts. The local runs used provider fixtures and temporary test pages. Carrier plugins, native express extensions, and test gateway transitions still need the staging checklist. No live address lookups, payments, shipments, or production configuration changes were made. Schedule cutover around unfinished checkout sessions because pre-release payment intents may already exist.
