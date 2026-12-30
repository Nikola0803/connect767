# Classified listing terms

New Stripe and PayPal payments for Classified start a single twelve-month term when the CMS first verifies the full payment for the listing. The UTC anniversary is the end of the term. A February 29 payment ends on February 28 the next year. Owners see the end date in their local time on the dashboard. No automatic charge, grace period or early renewal is added.

At expiry the listing returns to Free. Existing listings, including any above the Free count, keep their visibility, followers, connections and content. Moderated listings remain moderated. Separately granted promotions and verification are unchanged. The owner can purchase another term after expiry through **Dashboard → Your listings → Manage Plan → Classified**.

## Data and rollout

- Private listing metadata `_c767_classified_terms` stores the current receipt reference and a history keyed by the hash of the provider and verified payment intent or order ID. The owner API returns an ISO 8601 `classifiedExpiresAt` value for a current dated plan. Receipt details stay private.
- Existing undated paid listings and manual or complimentary grants have no inferred expiry. Before rollout, reconcile older transactions, manual grants, existing scheduler ownership and any external renewal process. Do not derive purchase dates from post dates or bulk-change earlier listings.
- Each payment schedules `c767_expire_classified_term`. Check that the host runs due WordPress events. If delivery is delayed, the owner dashboard and public REST responses show Free at the boundary, and plan changes reconcile the stored tier under the checkout lock. Repeated confirmation, retries after a tier-write failure and stale jobs cannot extend the same term.
- Back up the plugin and database before rollout. Retain private receipt history on rollback and reconcile any purchases made while running an older plugin. Older releases do not enforce term dates.

## Administrator payment receipts

Starting in CMS 2.17.21, the first verified term record queues a separate branded receipt for **info@connect767.com**. This applies to new Classified listings, upgrades and renewals. It is independent of publication, owner confirmations and provider emails. Other listing notification recipients continue to receive their existing notices without transaction IDs. A receipt confirms the gross customer payment. It does not confirm publication or bank settlement.

The private term entry also stores the verified amount in USD cents and the PayPal capture ID or Stripe charge ID (PaymentIntent ID if the charge ID is unavailable). The mail queue uses only the hashed receipt key to look up that transaction, its CMS confirmation time and its expiration in UTC. Existing terms are unchanged. No historical emails are generated.

Update the existing plugin in place. Check that the WordPress scheduler runs `c767_listing_mail_delivery` and the directory mail sender can reach the payment inbox. Failed mail handoffs retry after 1, 5 and 30 minutes. For an uncertain handoff check the mail provider logs before resending. Drain the queue before rolling back to a version that does not recognize the new receipt jobs.

## Owner follow-up (2.17.22)

The first verified payment on a new Classified listing queues the benefits and blog invitation for the owner, due at the recorded confirmation time plus five minutes. Upgrades, renewals, grants and historical payments are excluded. The worker checks ownership, payment and active term again. Replies go to info@connect767.com.

Replace the plugin in place. Run WordPress due events every minute using the host scheduler for predictable timing. Traffic-only WP-Cron or a backlog can delay delivery. Check the existing mail queue and mail provider logs after installation. Drain delayed jobs before rolling back to 2.17.21.

## Verification

Use a disposable local WordPress installation with external HTTP disabled. Run `scripts/test-classified-network-upgrade.php` with the matching CMS loaded. It exercises both provider fixtures, receipt replays, partial writes, expiry, renewal, audience retention and complimentary grants. Run `node scripts/test-listing-publication.mjs` and `node scripts/test-listing-mail.mjs` in the local Playground setup for payment alerts and delivery retries. Before production, separately verify the matching frontend and CMS against sandbox providers and the intended host scheduler.
