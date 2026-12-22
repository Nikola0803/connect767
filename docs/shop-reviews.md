# Shop product reviews

This release adds reviews to individual WooCommerce product pages at `/shop/<slug>`. It uses native WooCommerce reviews. Directory listing reviews and vendor storefront reviews remain separate.

## Release and moderation

1. Back up the current WordPress site. Install the **Connect767 CMS 2.17.19** plugin ZIP through **Plugins → Add Plugin → Upload Plugin**. Confirm the version in Installed Plugins. There is no new database table.
2. In **WooCommerce → Settings → Products**, check that product reviews and star ratings are enabled. Check **Product data → Advanced → Enable reviews** on any product that should accept submissions. The form respects WordPress’s comment sign-in requirement.
3. Check the public response of `/wp-json/connect767/v1/shop/products?slug=<slug>` on the CMS host. The first item should contain `review_data`. Check `reviewsOpen` and `loginRequired`. Deploy the matching frontend with a normal production build. Leave `C767_SEO_CONTENT_FIXTURE` unset in production. The previous CMS can still serve the Shop, but it does not supply the new review section.
4. Moderate submissions under **Products → Reviews** in WordPress. Verify the review is about the product and contains no private information before approving it. New reviews from Connect767 always start pending. Submitting a review does not change the order.
5. Refresh the product page to see the current public reviews and JSON-LD. The initial HTML for search crawlers is a snapshot from the last frontend build. Rebuild and refresh cached HTML after moderation changes, particularly if removing content. Check the product URL with [Google’s Rich Results Test](https://search.google.com/test/rich-results) after deployment.

## What shoppers see

- The form requires a paid WooCommerce order containing that product, its numeric order ID, the matching billing email, a public name, a one-to-five-star selection and review text. Variations count toward the parent product. A fully refunded product does not qualify. Custom order numbers that differ from WooCommerce IDs require a separate lookup.
- When WordPress requires sign-in, the authenticated buyer must match the customer on the order or the billing email for a guest purchase. Otherwise, the order ID and billing email verify the purchase. Guests can submit without creating a listing.
- The submission endpoint checks for a previous review by order or billing email for the same product, including pending reviews. Attempts are rate-limited. The public response excludes billing emails and order details.
- The aggregate covers approved top-level ratings on the product. Five reviews load at a time. Contact details and missing review text or author names can prevent individual reviews from displaying. Only reviews flagged as verified carry the badge. Closing submissions on one product leaves its existing public ratings visible.
- Public product markup includes the aggregate and the visible first page of reviews when available. An unrated product keeps its offer and omits the review fields. [Google's product snippet guide](https://developers.google.com/search/docs/appearance/structured-data/product-snippet) explains the optional warnings for offers without reviews.

## Local checks

Run `npm test` and `npx playwright test shop-reviews.pw.js`. Run the normal build with `C767_SEO_CONTENT_FIXTURE=scripts/fixtures/seo-build-content.json` for local sample data only. The schema check validates rated and unrated products.

Run `scripts/test-shop-reviews.php` only in a disposable, offline WordPress instance with WooCommerce and Connect767 CMS active, local environment type and external HTTP blocked. The script creates synthetic purchases, changes review settings and exercises approval, removal, validation, and access checks. Never run it against a live database.
