# Listing publication in Connect767 CMS 2.17.16

## What changes

- The editor sends small detail autosaves. Signed-in owners with a revisioned draft can keep editing while the next batch of photos uploads after an idle period. A final click joins any in-flight upload. Only an acknowledgement matching the operation, owner session, listing, revision and media manifest can replace pending files with account URLs.
- Guests still register and submit together. The browser prepares gallery JPEGs of at least 2 MiB with a longest side over 2560 px, one at a time. The original stays in recovery storage subject to device limits. Submission uses the smaller copy only if ready. Other files, including covers and logos, use the original. The CMS skips unused high-resolution and shopping derivatives on new listing logos and gallery photos. Covers retain all responsive sizes.
- Free listings attempt publication after setup. Classified listings wait for verified payment. A failed WordPress write can queue three more attempts after 15, 60 and 300 seconds respectively. A busy plan lock may defer delivery once by 125 seconds. These are minimum delays. Moderation, changes to the owner or submitted content, and invalid payment or setup state prevent a queued retry from publishing. Retries do not charge or create listings.
- The dashboard checks queued status three times, roughly 20, 90 and 410 seconds after loading. Reload for later updates. The directory revalidates after a confirmed publication, including in another open tab when storage is available. Other visitors refresh on a new read or return to the tab after the 15-second freshness window. A proxy or CDN must respect revalidation.
- Listing emails run in a durable queue. WordPress resolves recipients at delivery and skips obsolete notifications. Buyers retain their existing registration flow.

## Rollout

1. Back up the current plugin, database and frontend. Stage with isolated mail and test payment credentials. Preserve the draft sync table and all existing uploads. This update uses post metadata and non-autoloaded options, with no new tables.
2. Confirm WordPress scheduled events run reliably. For a headless CMS or low traffic, run due events every minute using the hosting scheduler, for example `wp cron event run --due-now` as the site user from the WordPress directory. Avoid running two external schedulers.
3. Replace the existing Connect767 CMS plugin with the 2.17.16 ZIP. Check `c767_listing_mail_delivery` in the WordPress schedule. Deploy the matching frontend next. Previous clients can still submit, although their status messages may omit scheduled retries. The frontend also supports CMS 2.17.15 without background email or publication retries.
4. Check staging with a photo-heavy Free listing and a Classified listing in test mode. Verify one submission, the expected email recipients, the payment gate, photo order, dashboard status and visibility in a second directory tab. Compare elapsed time before upload, at final submit, at CMS receipt and at directory refresh separately. No fixed completion time is guaranteed.

## Monitoring and rollback

Inspect the private post metadata `_c767_listing_publication_retry` alongside the scheduled `c767_retry_listing_publication` event. If no event exists for a ready, unpublished listing, verify the current owner, moderation, payment and booking state before manual review. A failed write that exhausts retries is sent for manual review when WordPress can accept that transition.

The outbox uses `c767_listing_mail_job_*` options. Each tick starts at most ten handoffs within a 15-second dispatch budget. Explicit failures retry after 1, 5 and 30 minutes. Delivered receipts expire after 30 days. Check provider history for jobs stuck in `sending:`, `unknown:` or `failed:` before any manual redelivery. A provider accepting mail does not guarantee inbox delivery. If the queue cannot be written the plugin attempts the original synchronous handoff.

For rollback, pause submissions and let pending deliveries and publication retries finish. Record and reconcile unresolved items privately. Restore the previous frontend and 2.17.15 plugin together. The older plugin cannot process these queued jobs. Keep draft identities, receipts and uploads intact. Never replay payments or bulk-resubmit listings. See [draft synchronization](listing-draft-sync.md) for the earlier migration.
