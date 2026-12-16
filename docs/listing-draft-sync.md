# Connect767 listing drafts · audit and release 2.17.15

Reviewed December 14, 2026. This is a local release candidate. There were no production writes, deployments, customer record queries or live payment attempts.

## Baseline and scope

I reviewed [f19c473](https://github.com/Nikola0803/connect767/commit/f19c473fccc5b35b1ded8a553d23e884ff10e573) and [1086fbf](https://github.com/Nikola0803/connect767/commit/1086fbf4e32d667b7ed0657f6660c2f634305ce2), then checked the later changes through main `43fa243c504ac9ff5809a8e0775b5b993c9f1da0`. Master `75486c36bc9279b892091c7378b5efaa45280aad` had the same tree `517794f3137e7cddfc4a8b44bda761fe4f009bcd`. The work is based on that tree in an isolated workspace. The first change added CMS persistence. The second retained the account listing ID and improved recovery after a failed exit save. The latter behavior remains in the new recovery record.

Later changes already provided a plan-change lease, reuse of known payment sessions, and checks for stale gallery references in the published-listing quick editor. The existing registration code already serialized account creation by email. Those protections remain in use. The incomplete listing endpoint still had neither a revision nor a unique creation key at the reviewed tips.

## Findings and changes

Line references in the middle column refer to the baseline above. CMS files in this table are under `connect767-cms/includes/`.

| Finding | Original location and cause | Release candidate |
| --- | --- | --- |
| Lost updates and duplicate listings | `class-rest-listings.php:1243–1344` selected one matching post before inserting and accepted any snapshot for a draft. In the isolated baseline race, two updates succeeded and two creates returned different IDs. | `class-draft-sync.php:23–216` and `trait-listing-draft-routes.php:110–405` serialize creation and lock the canonical post, validate the revision, and commit the snapshot, media and revision together. |
| Delayed work could reset the plan and payment or recreate a submitted listing | `class-rest-listings.php:1031–1045, 1316–1334, 1928–2023` cleared identity at completion and wrote setup, tier, payment, categories and sales flags on autosave. A WordPress draft may already be awaiting payment. | `trait-listing-draft-routes.php:37–48, 206–247` and `class-rest-listings.php:1096–1109, 1211–1235, 1536–1677, 1839–1923` enforce editable stage and terminal identities. The draft plan remains a form choice until final submission. |
| Partial or destructive media writes | `class-rest-listings.php:1316–1344, 2042 onward` saved metadata first. The old upload helper tolerated some failed files. `src/data/repository.js:1112–1145` serialized an empty existing gallery even when no selection had been supplied. | `class-listing-draft-media.php:119–432` validates a media plan, stages validated attachments and removes abandoned batches. `src/data/repository.js:1140–1191` separates text updates from explicit media operations. |
| Session changes and hidden conflicts | `src/pages/AddListingPage.jsx:833–878, 937–967, 999–1026, 1326–1369` queued a mutable listing reference, skipped ordinary sync on some resumes and swallowed failures before final submission. `src/lib/apiClient.js:23` and `src/lib/authClient.js:5–23` could clear or replace a newer session with a late response. | `src/pages/AddListingPage.jsx:715–761, 862–1014, 1235–1395, 1642–1666`, `src/hooks/useListingDraftSync.js:33–437` and both auth helpers bind work to an editor, session and operation. Stale work cannot acknowledge newer edits or initiate a second creation. |
| Inaccurate recovery and dashboard state | `src/lib/listingDrafts.js:75–81, 153–241, 285–305` keyed records by ID alone, omitted existing URL previews, and could report a text fallback despite missing files. `src/pages/DashboardPage.jsx:65–105` deduplicated only by numeric ID. | `src/lib/listingDrafts.js:7–86, 251–355, 396 onward` stores scoped metadata, base and pending bytes and merges safely. `src/pages/DashboardPage.jsx:70–105` joins the owner’s canonical entries. `src/components/ListingDraftStatus.jsx:3–127` provides status and keyboard-accessible conflict review. |
| Uncertain payment creation | `class-stripe-listing-checkout.php:80–130` could reuse a stored provider session, but a lost response before saving the provider ID still left a retry window. | `class-stripe-listing-checkout.php:120–231, 281 onward` records the attempt before the provider call. `class-stripe-checkout.php:156–177` accepts an optional request key. Existing callers omit it. |

## Protocol and data model

- The CMS installs `{prefix}c767_draft_sync` lazily and records schema version `1` in `c767_draft_schema`. Its primary key is `(owner_id, client_id)`. A unique nullable `listing_id` binds the post. The other fields are `revision`, `state`, `operation_id` and `digest`. The digest is a hash of the sanitized request and uploaded file content. This table contains no form or credential payload.
- MySQL uses InnoDB transactions at READ COMMITTED, a unique insert with an exclusive duplicate-key update, locking reads and a conditional update against the prior revision and state. DDL runs outside the transaction. Unsupported storage fails closed. The isolated SQLite adapter serializes writers through its transaction implementation and uses the same unique keys and conditional update.
- The authenticated owner comes from WordPress authentication. An editor uses a stable UUID or 32-character hex key. `GET /listings/draft?clientDraftId=…` looks up that owner’s key. `POST /listings/{id}/resume` returns the canonical ID, step, stage, revision, operation ID and safe form. Both routes run under `/connect767/v1`. Private responses, including errors, carry no-store headers.
- `POST /listings/draft` creates with base revision zero. An update supplies the canonical key, listing ID, last acknowledged revision and a fresh operation ID. Identical retries of the last accepted operation return its receipt. A mismatched revision yields HTTP 409 with the owner’s latest snapshot in `data.current`. Authorization, closed stages, malformed data and ambiguous identities are separate failures. No rejected edit gets a newer revision. No client timestamp determines authority.
- `DELETE /listings/{id}/draft` requires ownership, identity and revision, trashes only an open draft and retains a discarded record. Completed keys are retained as submitted, even after trash removal. Existing posts are bound on resume at revision one. A historical draft with no key gets a server-derived stable key. Duplicate legacy records are blocked for review, never automatically combined or deleted.
- Reconciliation compares local and account edits against the last acknowledged form. Independent changes merge. Competing fields, delete-versus-change, location components, related booking settings and incompatible media require explicit choices. Without a trustworthy base, different values require review. Retries use bounded delays of 1.5, 4 and 10 seconds for transient failures. A reconnect reads the account copy first. Neither a conflict nor an ownership error is a reason to resubmit the same form with a newer revision.
- The device writes text synchronously to localStorage before IndexedDB file serialization. It records the owner, stable device and account IDs, progress, revision, common base, attempted operation, sync state, file identities, ordered gallery and alternative text. Legacy unscoped records are read only when the owner matches. The editor warns when bytes are missing and pauses those writes. Guest credentials stay out of drafts. Consent, email and name can recover in sessionStorage. Signing in copies the selected guest draft before removing its guest recovery copy.
- The CMS continues using the existing private draft form, step, setup and client ID metadata. Ordinary saves leave the published category, actual plan, booking and payment metadata alone. Form and rate-rule allowlists omit passwords, tokens, bank and payout information and private meeting details. Users re-enter sensitive fields at completion. Those go through normal final booking validation and payout encryption. Session changes cancel queued requests and invalidate old replies.
- A text save does not upload images. Save & exit and final submission send explicit keep, replace or remove intent and ordered existing references or new upload indices. The CMS validates membership in the current gallery, image content, extension and size. It stages in randomly named subdirectories under `uploads/c767-listing-media`, marks source hashes in `_c767_draft_upload` and reuses matching attachments on the same parent. Private attachments are excluded from public discovery. Only referenced photos are released at publication. WordPress daily cleanup inspects pending markers older than one day and skips referenced files. Existing user media is never bulk-deleted.

## Registration, payments and release compatibility

Guest signup still occurs at final submission. The listing, files and settings validate before user creation. A per-email submission lease and the existing WordPress registration guard protect competing requests. Database changes, the account and the terminal identity commit before Connect767 sends registration events. For an authenticated owner, final submission locks the same key as autosave, verifies the base, writes listing details and booking settings, and closes the draft in one transaction. Existing intermediate contact records can finish booking separately. Publication and marketing hooks run after commit. Existing published profiles retain their regular editing and quick-edit routes.

Free submissions follow the existing publication rules. Classified goes to the existing payment step. Booking, rental, storefront and product fields keep their original final submission paths. Pending Classified provider attempts are stored in `_c767_classified_checkout`. Replays reuse their key and original parameters. The code stops automatic retries of uncertain Stripe attempts after 23 hours 55 minutes and PayPal attempts after 5 hours 55 minutes. Operators should compare the provider record with the stored attempt before resolving an uncertain result. New upgrade and downgrade cycles clear the prior attempt. No real gateway, payout, cashout or customer email was used.

The newer frontend only enters legacy create mode on a confirmed missing draft route (`404 rest_no_route`) with no existing ID or uncertain draft write. A successful legacy create followed by a failed booking call retries booking for that ID alone. An ambiguous creation result requires checking the dashboard. Guest registration remains available against the older CMS. Existing server drafts without a revision need the updated CMS before cross-device editing. Legacy signed-in code cannot save without a base revision or create a second listing through an unkeyed fallback. The latter returns HTTP 428 and requires a refreshed editor. Plan the paired deployment accordingly.

## Verification

All results below are from the local run. Counts refer to individual checks in each suite and are not a count of unique user journeys.

| Check | Passed | Failed | Environment and focus |
| --- | ---: | ---: | --- |
| PHP syntax | 55 | 0 | PHP 8.3 CLI in the local Playground runtime, all plugin PHP files |
| WordPress REST and database | 42 | 0 | Two PHP worker processes, WordPress 7.1.5, PHP 8.3.37, SQLite Integration 1.8.0. Real shared database, native file locks and a barrier before REST callback execution |
| WordPress multipart and cleanup | 12 | 0 | Staging, order, alternative text, private media, retry reuse, rollback and orphan handling |
| WordPress Classified checkout | 11 | 0 | Database-backed leases and provider response doubles, lost response, persistence failure, terminal states and retry expiry |
| Vitest | 1,026 | 0 | 131 test files, including auth, draft storage, reconciliation, requests, dashboard, listing and booking behavior |
| Playwright | 88 | 0 | 19 draft and 3 quick-edit cases on each of desktop Chromium, Android Chromium, iPhone WebKit and iPad WebKit. Isolated production bundle and mocked CMS routes |
| CMS ZIP | 74 | 0 | All member paths, file count and SHA-256 content hashes matched the plugin directory |

Oxlint exited successfully with 119 warnings across the project and zero errors. The production build passed using local content fixtures. It produced 16 indexable and 15 private HTML pages. The schema checker validated 11 breadcrumb pages and one product page. The first build exceeded the existing JavaScript budget. Grouping common controls and account imports in `vite.config.js` brought the final total to 697.51 KiB gzip, with 120.76 KiB initial JavaScript, 32.90 KiB CSS and a 41.1 MiB build. The original limits are unchanged. The large Product3DStage bundle still generates an advisory.

The attempted Firefox run failed at Windows browser startup before any assertions executed. Browser coverage uses device emulation. The restart check closes the editor and restores localStorage and IndexedDB in a new browser context. It does not simulate a device power failure. The WordPress checks are separate from Playwright. SQLite exercises actual REST persistence and races, but cannot certify production MySQL row locking, external object caches, hosting limits or other plugins. Physical devices, real gateways, outbound notifications and production were not tested.

### Regression coverage

| Requested cases | Where to check |
| --- | --- |
| 1–6 | `scripts/test-draft-sync.mjs` checks stale revisions, snapshot equality, simultaneous writers and 409 responses. `src/lib/listingDrafts.test.js` and `tests/browser/listing-drafts.pw.js` cover independent edits, conflicts, reload and late responses. |
| 7–11 | The REST suite races creators, replays receipts, keeps independent keys and tests terminal keys after disposal. The library, dashboard tests and browser suite cover deduplication. |
| 12–17 | Browser cases include offline exit, reload, a restored browser context, newer account edits, quota failure, unavailable file storage and invalid acknowledgements. |
| 18–24 | Both PHP draft suites exercise real multipart uploads, saved media, rollback after a second upload fails, intentional removal and stale rejection. Playwright covers explicit exit, a lost acknowledgement, removal and fresh browser resume. |
| 25–30 | REST tests cover anonymous access, two owners, alternate endpoints, public discovery, malformed inputs and secret exclusion. Auth tests and Playwright cover session churn and late callbacks. |
| 31–40 | REST tests cover competing signups, original-owner editing, legacy drafts, finalization races, publication and protected payment stages. Browser tests cover guest sign-in, products, bookings and checkout entry. The provider-double suite checks payment retries. |

### Reproduce locally

Use the repository lockfile. Set `C767_PLAYGROUND_DIR` to an isolated lab containing `wordpress.zip` and the installed `@wp-playground/cli` 3.1.67 tree with its SQLite integration archive and PHP WASM modules. The harness creates disposable local databases. It does not require a production CMS URL. The tested client environment used Node 24.24.0 and installed Playwright Chromium and WebKit engines.

```powershell
node scripts/test-draft-sync.mjs --lint
node scripts/test-draft-sync.mjs
node scripts/test-listing-draft-media.mjs
node scripts/test-listing-checkout-idempotency.mjs
node node_modules/vitest/vitest.mjs run --maxWorkers=4
node node_modules/oxlint/bin/oxlint
$env:C767_SEO_CONTENT_FIXTURE = 'scripts/fixtures/seo-build-content.json'
npm run build
```

Run browser tests in a separate shell with Playwright browsers installed or `PLAYWRIGHT_BROWSERS_PATH` set. The static fixture option avoids a dependency on listening loopback ports.

```powershell
$env:VITE_WP_BASE_URL = 'http://127.0.0.1:5292'
$env:C767_FIXTURE_URL = 'http://127.0.0.1:5291'
$env:C767_MOCK_CMS_URL = $env:VITE_WP_BASE_URL
$env:C767_MOCK_CMS_STATIC_DIR = 'node_modules/.draft-rc-verification'
$env:C767_TEST_OUTPUT_DIR = 'test-results/draft-release'
node node_modules/vite/bin/vite.js build --outDir $env:C767_MOCK_CMS_STATIC_DIR
node node_modules/@playwright/test/cli.js test tests/browser/listing-drafts.pw.js tests/browser/listing-quick-edit.pw.js --project=desktop-chromium --project=iphone-webkit --project=android-chromium --project=ipad-webkit --workers=3
```

## Migration and operations

1. Back up the database, uploads, plugin and frontend assets together. Rehearse with a private staging copy and disable outgoing mail, live payment credentials and external marketing delivery. Verify InnoDB for the sync, posts, postmeta, terms, term taxonomy, term relationships, users, usermeta and options tables. Confirm the WordPress account can create the table, read engine metadata and set transaction isolation. Check for transaction-breaking plugin hooks and read replicas. Use the same primary connection for the full write.
2. Identify ambiguous records before release. The query below is read-only. Adapt the prefix. Inspect each result privately, verify ownership, stage, photos and payment references, and preserve both copies until the owner confirms the intended version. Never reconcile by title. Previously deleted identity metadata cannot be reconstructed reliably. No live records were examined.
3. Pause signed-in draft writes while replacing the plugin in place, then immediately release the matching frontend. Avoid a mixed fleet of old and new PHP workers. Purge cached HTML and obsolete bundles, bypass CDN caching for private listing routes, and prompt already-open editors to refresh after their local save. Never clear browser recovery data during rollout.
4. Confirm `c767_draft_schema` and the new table after the first authenticated draft action. Existing draft metadata remains in place. Confirm a legacy resume binds once, two simultaneous writers produce a single commit, and a failed batch keeps the previous gallery. Test MySQL on the actual hosting stack. Check payment entry with sandbox credentials only. Verify direct file delivery policy and WP-Cron cleanup. Monitor conflict and error codes without logging draft contents, authentication headers, file names or payment data.
5. For rollback, stop writes first and preserve current data and uploads, including the sync table, submitted and discarded records and any pending payment attempts. Prefer a forward fix or a compatible frontend while retaining the CMS safeguards. An older CMS can accept stale changes. Keep draft endpoints write-disabled if a coordinated downgrade is unavoidable. Reconcile post-backup writes and provider receipts before any database restore. Never drop the table to clear a conflict.

```sql
SELECT p.post_author, m.meta_value AS client_draft_id,
       COUNT(DISTINCT p.ID) AS copies, GROUP_CONCAT(DISTINCT p.ID) AS listing_ids
FROM wp_posts p JOIN wp_postmeta m ON m.post_id = p.ID
WHERE p.post_type = 'listing'
  AND m.meta_key = '_c767_listing_client_draft_id' AND m.meta_value <> ''
GROUP BY p.post_author, m.meta_value
HAVING COUNT(DISTINCT p.ID) > 1
```

## Residual limits

- Drafts are account-scoped in the application. Browser storage itself is not encrypted per account. Anyone with local browser data access can inspect it. Device copies can be evicted or purged. No software can persist offline edits if both available stores fail. The editor warns in this case. Where Web Locks are unavailable, same-browser tabs lack an exclusive device slot. The server still rejects stale writes.
- WordPress discovery restrictions and randomized file paths do not make an already-known static upload URL private. Require private storage or host-level, authenticated delivery for confidential files, including pre-existing URLs and derivatives. Validate this with any CDN or offload plugin in staging.
- Database rollback cannot retract third-party effects triggered directly by WordPress hooks. There is a gap between commit and post-commit publication or notification if a process is killed. Inspect closed records left in the ready stage and reconcile notifications and provider receipts before retrying. Finished drafts cannot be reopened through autosave.
- There was no production duplicate inventory. Historical duplicates with recoverable keys are identified and blocked when encountered. An old completed record whose key had already been erased has no trustworthy mapping to a late create from an earlier application version.

## Release files

The package is `connect767-cms.zip` version 2.17.15. Its SHA-256 is `016e02631cb4350331b600f125e1b0a2d1b588eb72b41804f23d786bba8e703e`. The binary Git patch includes the plugin ZIP and these 28 paths.

```text
connect767-cms.zip
connect767-cms/connect767-cms.php
connect767-cms/readme.txt
connect767-cms/includes/class-draft-sync.php
connect767-cms/includes/trait-listing-draft-routes.php
connect767-cms/includes/class-listing-draft-media.php
connect767-cms/includes/class-rest-listings.php
connect767-cms/includes/class-stripe-checkout.php
connect767-cms/includes/class-stripe-listing-checkout.php
src/data/repository.js
src/data/repository.listing-draft.test.js
src/lib/apiClient.js
src/lib/apiClient.test.js
src/lib/authClient.js
src/lib/authClient.test.js
src/lib/listingDrafts.js
src/lib/listingDrafts.test.js
src/pages/AddListingPage.jsx
src/pages/DashboardPage.jsx
src/hooks/useListingDraftSync.js
src/components/ListingDraftStatus.jsx
tests/browser/fixtures.js
tests/browser/listing-drafts.pw.js
scripts/test-draft-sync.mjs
scripts/test-listing-draft-media.mjs
scripts/test-listing-checkout-idempotency.mjs
vite.config.js
docs/listing-draft-sync.md
```
