# Classified listing terms

New Stripe and PayPal payments for Classified start a single twelve-month term when the CMS first verifies the full payment for the listing. The UTC anniversary is the end of the term. A February 29 payment ends on February 28 the next year. Owners see the end date in their local time on the dashboard. No automatic charge, grace period or early renewal is added.

At expiry the listing returns to Free. Existing listings, including any above the Free count, keep their visibility, followers, connections and content. Moderated listings remain moderated. Separately granted promotions and verification are unchanged. The owner can purchase another term after expiry through **Dashboard → Your listings → Manage Plan → Classified**.

## Data and rollout

- Private listing metadata `_c767_classified_terms` stores the current receipt reference and a history keyed by the hash of the provider and verified payment intent or order ID. The owner API returns an ISO 8601 `classifiedExpiresAt` value for a current dated plan. Receipt details stay private.
- Existing undated paid listings and manual or complimentary grants have no inferred expiry. Before rollout, reconcile older transactions, manual grants, existing scheduler ownership and any external renewal process. Do not derive purchase dates from post dates or bulk-change earlier listings.
- Each payment schedules `c767_expire_classified_term`. Check that the host runs due WordPress events. If delivery is delayed, the owner dashboard and public REST responses show Free at the boundary, and plan changes reconcile the stored tier under the checkout lock. Repeated confirmation, retries after a tier-write failure and stale jobs cannot extend the same term.
- Back up the plugin and database before rollout. Retain private receipt history on rollback and reconcile any purchases made while running an older plugin. Older releases do not enforce term dates.

## Verification

Use a disposable local WordPress installation with external HTTP disabled. Run `scripts/test-classified-network-upgrade.php` with the matching CMS loaded. It exercises both provider fixtures, receipt replays, partial writes, expiry, renewal, audience retention and complimentary grants. Before production, separately verify the matching frontend and CMS against sandbox providers and the intended host scheduler.
