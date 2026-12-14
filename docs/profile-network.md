# Connect767 profile network

Open **Dashboard → My Network** to select the identity you want to use. The private account can follow listings without appearing in public follower lists. Only an owned, published directory profile can act as a public identity. An existing published listing starts as a business identity. Set it to **Professional profile** in **My Network → Settings** to offer connections between professional profiles.

Following and connections are independent. Follow a business or professional profile immediately. A connection starts with a request that the recipient can explicitly accept or decline. The sender can cancel a pending request, and either member can remove an accepted connection. My Network shows the selected identity’s requests and relationships with search and pagination.

The Following tab on Community shows public updates from followed, published profiles for the selected identity. The discovery feed remains available. Relationship privacy controls are in My Network settings. An account-wide block clears both directions of follows and requests, removes connections, and prevents further network and community interaction between the accounts. Reports enter the existing WordPress **Connect767 → Community reports** queue. This feature uses the existing in-app notification inbox and sends no email.

## Local and staging setup

Use the local frontend and CMS 2.17.13 together against a test WordPress database. Configure `VITE_WP_BASE_URL` to point to that environment. WordPress runs the versioned network migration during plugin activation or the first request after upgrade.

The migration adds the `c767_social_network_follows`, `c767_social_network_connections`, `c767_social_network_pairs`, and `c767_social_network_limits` tables under the WordPress database prefix. It copies eligible legacy listing follows to the private account identity, preserving the follow timestamp. Existing public directory profiles remain in place, and no buyer is published. The original social tables continue to store existing community notifications, reactions, and reports.

The database enforces a unique directed follow and one connection record per canonical profile pair. The canonical account-pair row serializes network changes so that a block wins over a concurrent follow or request. WordPress publish status and the `_c767_network_suspended` account or listing metadata also determine network eligibility. Deleting an account or unpublishing a listing removes its relationships, so republishing starts a new network for that profile.

Run `scripts/test-profile-network.php` in a disposable, offline WordPress installation with the CMS active. Run `scripts/test-profile-network-migration.php` in both phases of an offline plugin upgrade to check legacy data. The frontend build and targeted browser tests exercise the same REST contract. Use the screenshots supplied with the verification results to review desktop and mobile layout.
