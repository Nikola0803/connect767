# Connect767 performance audit — 2026-12-04

## Executive summary

This audit covered the React/Vite frontend, the Connect767 WordPress plugin, public REST endpoints, the service worker, the Custom Uniform Studio, commerce flows, responsive media, and the current build pipeline. Work was isolated on `codex-performance-audit-20261204` from remote `main` at `c74ec35`. No production deployment, database mutation, payment, hosting change, or paid service was performed.

The most consequential accessible bottlenecks were oversized REST responses, broad service-worker caching, eager payment SDK loading within the studio flow, incomplete responsive-image metadata, and the absence of enforceable performance budgets or real-user Core Web Vitals telemetry. These are corrected in the branch. Authentication, payment confirmation, address verification, private designs, high-resolution originals, and existing user-facing features remain intact.

## Measurement method and baseline

Live HTTP measurements used five sequential samples after discarding one cold request. Values below are medians from 2026-12-04. They are network response measurements, not browser-rendered Core Web Vitals.

| Surface | HTTP | Median TTFB | Median total | Response bytes |
| --- | ---: | ---: | ---: | ---: |
| Home | 200 | 180 ms | 180 ms | 6,624 |
| Directory | 200 | 170 ms | 170 ms | 6,488 |
| Shop | 200 | 170 ms | 170 ms | 6,458 |
| Uniform Studio | 200 | 200 ms | 200 ms | 6,415 |
| Listings API, 100 records with `_embed` | 200 | 1,010 ms | 1,220 ms | 219,671 |
| Community API | 200 | 810 ms | 810 ms | 1,834 |
| Blog API | 200 | 900 ms | 970 ms | 57,665 |
| Products API | 200 | 610 ms | 1,010 ms | 412,794 |

The baseline production build contained 142 files totaling 42,874,634 bytes. Its principal compressed JavaScript costs were approximately 31.15 KB for the app shell, 33.66 KB for the repository layer, 62.65 KB for the Uniform Studio route, and 331.36 KB for the Three.js vendor chunk. CSS was 197,011 bytes raw and 29.56 KB gzip. The 3D vendor chunk remains intentionally isolated and is loaded only by features that need it.

Google PageSpeed Insights returned HTTP 429 without an API key. Lighthouse, GTmetrix, WebPageTest, Search Console field data, authenticated browser profiles, geographic probes, WordPress database profiling, and host CPU/memory telemetry were not available in the supplied environment. No scores or field metrics are inferred or fabricated.

## Implemented corrections

### 1. Product catalog payload — high severity

**Root cause:** Product cards requested the same rich records used by product-detail views, including galleries, variations, and long descriptions.

**Correction:** The shop endpoint now supports `view=catalog`, returns card/search fields plus the first responsive image only, and uses an independent cache key. Slug-based detail responses remain complete. The frontend requests the compact representation.

**Measured projection:** Applying the exact compact projection to the current live response reduces 412,794 bytes to 63,190 bytes (84.7%), and 26,517 gzip bytes to 5,765 (78.3%). The deployed response will be slightly larger because it adds useful `srcset` metadata. This is a projection until the updated plugin is deployed and remeasured.

### 2. Directory listing payload — high severity

**Root cause:** The directory requested WordPress `_embed` graphs for every listing.

**Correction:** The request now uses an explicit `_fields` projection and a compact `featured_image` REST field containing URL, dimensions, `srcset`, and `sizes`.

**Measured projection:** The current live payload without the new compact image field falls from 219,671 to 64,940 bytes (70.4%). The deployed result will add a small responsive-image record per listing and must be remeasured after deployment.

### 3. Safe service-worker caching — high severity

**Root cause:** The old worker could retain arbitrary same-origin images and mixed shell data without strict limits.

**Correction:** Shell, compiled assets, and public media now have separate versioned caches. Documents use network-first navigation; private routes are never written; only compiled assets use cache-first; public uploads/models use stale-while-revalidate. Asset/media caches are bounded to 80/48 entries. Cache cleanup is limited to Connect767-owned cache names.

### 4. Uniform Studio payment loading — medium severity

**Root cause:** Stripe UI code was part of the Studio dependency graph before a customer chose card payment.

**Correction:** The payment form is a dedicated lazy component. It preloads in parallel with payment-intent creation, so it does not slow initial Studio interaction or add an extra post-network wait. Payment authorization, consent, and server confirmation are unchanged.

### 5. Responsive media — medium severity

**Root cause:** Listing/product cards and detail galleries did not consistently receive responsive candidates and intrinsic dimensions.

**Correction:** REST responses, mappers, cards, product galleries, thumbnails, and size charts now propagate `srcset`, `sizes`, width, and height. This reduces oversized downloads and layout movement without modifying or replacing originals. Original uniform artwork and customer files are untouched.

### 6. API resilience — medium severity

**Root cause:** Frontend requests could remain pending indefinitely, while a blanket retry policy would risk duplicate writes.

**Correction:** GET requests have a 15-second timeout and a single controlled retry for transient network/408/425/429/502/503/504 failures. Writes have a 30-second timeout and are never automatically retried. Caller cancellation signals remain supported.

### 7. Core Web Vitals monitoring — medium severity

**Root cause:** There was no first-party, low-overhead field signal for LCP, INP, CLS, FCP, and TTFB.

**Correction:** Production sessions are sampled at 10%, Do Not Track is honored, and one compact aggregate event is sent after the page settles or exits. URLs, query strings, text, user IDs, and contact information are not collected. WordPress stores strict numeric metrics and shows p75 summaries from at most 1,000 recent samples with threshold warnings.

### 8. Performance regression controls — medium severity

**Root cause:** Bundle growth was visible only after deployment.

**Correction:** Build budgets now enforce per-file and aggregate JS/CSS/build/image ceilings, with a 200 KB gzip JavaScript review advisory. CI runs install, tests, and a strict production build for pull requests and pushes to `main`/`master`. `npm run audit:live` provides a repeatable five-sample HTTP audit.

## Post-change build and verification

The optimized production build contains 143 files totaling 42,881,321 bytes. JavaScript totals 669 KB gzip and CSS totals 31 KB gzip, both within the enforced ceilings. The new Stripe form is a 1,412-byte raw lazy chunk; its 21,207-byte Stripe vendor chunk is not needed until card checkout. The Uniform Studio route is 228,357 bytes raw, essentially unchanged while its payment dependency is deferred. The Three.js vendor chunk remains the sole budget advisory at 331 KB gzip and is retained because it powers real 3D functionality.

Regression status at report creation:

- Targeted API, mapper, analytics, shop, and Studio suites: passing.
- Full suite after the final preload adjustment: 110 files and 788 tests passing.
- Production Vite build: passing.
- Performance budgets: passing.
- Oxlint: no errors; pre-existing warnings remain, largely unused legacy Studio controls and React test/refresh warnings.
- PHP lint: not run because no PHP executable is installed in this workstation environment.

## Findings requiring access or approval

| Finding | Impact | Required next action |
| --- | --- | --- |
| WordPress JSON responses did not advertise gzip/Brotli in live probes | High for Caribbean/mobile transfers | Enable and verify nginx gzip or Brotli for JSON, JS, CSS, SVG after staging and host approval. Do not compress already-compressed images. |
| Products/listings exceed the 800 ms TTFB target | High | Deploy compact endpoints first, then profile PHP/MySQL with Query Monitor or APM. Add indexes only from measured slow-query evidence and after backup. |
| No authenticated admin/database/server profile | Medium/high | Provide staging admin, database slow-query log, and host metrics. Audit cron, object-cache hit rate, autoloaded options, connections, CPU, and memory. |
| No verified edge/CDN configuration | Medium | Measure from Caribbean, US, Canada, UK, and Europe; evaluate a CDN only from measured latency and after cost approval. Never edge-cache private/account/cart/checkout/design routes. |
| Large display originals in `public` | Medium | Generate quality-reviewed WebP/AVIF display derivatives when an image tool or media pipeline is available. Preserve originals and printable artwork. |
| Browser lab and field data unavailable | Medium | Run authenticated mobile/desktop Lighthouse and WebPageTest on staging; allow at least 28 days for the new p75 field sample. |

## Files changed

No files were removed. Modified files are:

- WordPress plugin: `connect767-cms/connect767-cms.php`, `connect767-cms/readme.txt`, `connect767-cms/includes/class-marketing-growth.php`, `connect767-cms/includes/class-post-types.php`, and `connect767-cms/includes/class-woocommerce.php`.
- Frontend data and telemetry: `src/data/repository.js`, `src/lib/apiClient.js`, `src/lib/mappers.js`, `src/lib/marketingAnalytics.js`, and `src/main.jsx`.
- Frontend UI: `src/components/DirectoryListingCard.jsx`, `src/components/ProductCard.jsx`, `src/pages/ProductDetailPage.jsx`, and `src/pages/UniformStudioPage.jsx`.
- Caching and build controls: `public/sw.js`, `scripts/check-build-budget.mjs`, and `package.json`.
- Regression coverage: `src/lib/apiClient.test.js`, `src/lib/mappers.test.js`, `src/lib/marketingAnalytics.test.js`, and `src/pages/UniformOrderConsent.test.jsx`.

Created files are `.github/workflows/performance-budget.yml`, `scripts/audit-live-performance.mjs`, `src/lib/webVitals.js`, `src/components/uniform-studio/UniformStripePayment.jsx`, and this report.

## Database, cache, security, and cleanup conclusions

No database records, indexes, plugins, media originals, or dependencies were deleted because actual query/use profiling was unavailable. The existing public shop cache policy (`max-age=60`, `s-maxage=300`, `stale-while-revalidate=600`) is reasonable; private commerce and account responses must remain uncacheable. The revised worker explicitly prevents private document caching. No payment, address, authentication, AI-limit, or download-protection check was weakened.

Four font families are used in the current design system, and the large 3D dependency is an active feature, so neither was removed. Apparent legacy Studio controls should be removed only in a separate, behavior-mapped cleanup change; current lint warnings are evidence for that review, not proof that all related code is safe to delete.

## Deployment and rollback

1. Create a production/database backup and a staging restore point.
2. Deploy the frontend and Connect767 CMS plugin together to staging. The plugin version is `2.13.0`.
3. Purge only Connect767 frontend/CDN caches; the v3 worker retires previous Connect767 worker caches automatically.
4. Run registration/login, directory/search, listing creation, Community Feed, product detail/cart, address verification, sandbox card/PayPal/local checkout, Uniform Studio generation/save/restore/quote, protected download, email, and admin smoke tests.
5. Run `npm run audit:live`, mobile/desktop Lighthouse, and endpoint response-size comparisons against this baseline.
6. Observe errors, checkout completion, API latency, and p75 field metrics before promoting.
7. Roll back both frontend and plugin to the saved release if checkout, authorization, response schemas, or error rates regress. Restore the database only if a future migration changes data; this branch contains no database migration.

Production deployment, host compression/CDN changes, database indexing/cleanup, and any paid monitoring or infrastructure remain approval-gated.
