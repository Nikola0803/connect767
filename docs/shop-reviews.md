# Shop product reviews

This release adds reviews to individual WooCommerce product pages at `/shop/<slug>`. It uses native WooCommerce reviews. Directory listing reviews and vendor storefront reviews remain separate.

## Release and moderation

1. Confirm **Connect767 CMS 2.17.19 or later** in Installed Plugins. The request-time review update uses the existing endpoints. No new plugin or database change is needed on a compatible site.
2. In **WooCommerce → Settings → Products**, check that product reviews and star ratings are enabled. Check **Product data → Advanced → Enable reviews** on any product that should accept submissions. The form respects WordPress’s comment sign-in requirement.
3. Check the public response of `/wp-json/connect767/v1/shop/products?slug=<slug>` on the CMS host. The first item should contain `review_data`. Check `reviewsOpen` and `loginRequired`. Deploy the matching frontend with a normal production build. Leave `C767_SEO_CONTENT_FIXTURE` unset in production. The previous CMS can still serve the Shop, but it does not supply the new review section.
4. Moderate submissions under **Products → Reviews** in WordPress. Verify the review is about the product and contains no private information before approving it. New reviews from Connect767 always start pending. Submitting a review does not change the order.
5. Once the public review endpoint reflects a moderation change, the next product request shows it in both the initial HTML and Product JSON-LD. No rebuild or manual purge is needed for moderation. Search engines may still display older information until they recrawl.

## Hosting and verification

The Vite build writes public product IDs and review-free HTML to `src/generated/shop-products.json`. Vercel bundles this file with `api/shop-product.js`. Product pages must not also exist as static files in `dist/shop/<slug>`, since those files would bypass the function. A static-only mirror of `dist` cannot serve product routes. New products, renamed slugs, and changes to base offer data still require a normal build.

For each product GET or HEAD the function requests public page one from `/wp-json/connect767/v1/shop/products/<id>/reviews?page=1` on the CMS host. It sends no customer credentials. A missing or invalid service response, a body over 128 KiB, or a timeout after 1.8 seconds leaves the base product, Offer and application intact without reviews. An explicit `c767_shop_product_missing` response produces a 404 with noindex. Monitor `Server-Timing` for review latency and `shop_reviews_unavailable` for failures. The client still refreshes from the product endpoint after loading.

1. Release the matching function, templates and routing together via the normal Vercel build on main. Retire any previous static product HTML in external proxy caches once at cutover. Ensure the public product and review endpoints bypass caching.
2. On staging, approve, edit, hold, restore and delete a synthetic review. Compare the public endpoint above with the raw source of the same product URL after every change. Verify no-store on GET and HEAD, no sticky CDN hits, no stale conditional 304, and canonical redirects for index and trailing slash aliases.
3. Compare the visible reviews with the single Product node in `#connect767-route-schema` before and after JavaScript loads. Confirm the last removal clears both review keys. Check the Offer, shipping and returns with [Google’s Rich Results Test](https://search.google.com/test/rich-results). Simulate a review outage locally and verify cart and guest checkout with synthetic orders.
4. For emergency rollback, keep the request-time routing and serve only the generated review-free base for known public products, retaining the missing-product guard. Restore the matching tested handler once healthy. Never promote a previous build containing withdrawn review text.

## What shoppers see

- The form requires a paid WooCommerce order containing that product, its numeric order ID, the matching billing email, a public name, a one-to-five-star selection and review text. Variations count toward the parent product. A fully refunded product does not qualify. Custom order numbers that differ from WooCommerce IDs require a separate lookup.
- When WordPress requires sign-in, the authenticated buyer must match the customer on the order or the billing email for a guest purchase. Otherwise, the order ID and billing email verify the purchase. Guests can submit without creating a listing.
- The submission endpoint checks for a previous review by order or billing email for the same product, including pending reviews. Attempts are rate-limited. The public response excludes billing emails and order details.
- The aggregate covers approved top-level ratings on the product. Five reviews load at a time. Contact details and missing review text or author names can prevent individual reviews from displaying. Only reviews flagged as verified carry the badge. Closing submissions on one product leaves its existing public ratings visible.
- Public product markup includes the aggregate and the visible first page of reviews when available. An unrated product keeps its offer and omits the review fields. [Google's product snippet guide](https://developers.google.com/search/docs/appearance/structured-data/product-snippet) explains the optional warnings for offers without reviews.

## Local checks

Run `npm test`. Run `npm run build` with `C767_SEO_CONTENT_FIXTURE=scripts/fixtures/seo-build-content.json` and `CI_BUDGET_STRICT=1` for local sample data only. Then run `node --test scripts/test-shop-review-html.mjs` against that single build and `npx playwright test shop-reviews.pw.js commerce.pw.js hosted-checkout.pw.js checkout-and-message-privacy.pw.js` using the built-in loopback servers.

Run `scripts/test-shop-reviews.php`, `scripts/test-shop-product-purchase.php` and `scripts/test-hosted-shop-checkout.php` only in a disposable, offline WordPress instance with WooCommerce and Connect767 CMS active, local environment type, mail suppressed and external HTTP blocked. These scripts create synthetic purchases and change settings. Never run them against a live database.
