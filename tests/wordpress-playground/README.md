# Isolated WordPress listing-draft integration lab

The `WordPress listing draft integration` GitHub Actions workflow installs this
locked, test-only dependency tree outside the application checkout. It downloads
WordPress 7.1.5 from wordpress.org and verifies its SHA-256 before starting PHP.
No production credentials or WordPress database are required.

For an equivalent local Linux run (Node 24.24.0, native file locks):

```bash
lab="$(mktemp -d)"
cp tests/wordpress-playground/package{,-lock}.json "$lab/"
npm ci --prefix "$lab" --ignore-scripts --no-audit --no-fund
curl --fail --location --retry 3 https://wordpress.org/wordpress-7.1.5.zip -o "$lab/wordpress.zip"
echo "cd44160a3fcce179fe170331132fcfc05e84e2f9284e2aad38df2aea6edaeab1  $lab/wordpress.zip" | sha256sum --check --strict
export C767_PLAYGROUND_DIR="$lab"
node scripts/test-draft-sync.mjs --lint
node scripts/test-draft-sync.mjs
node scripts/test-listing-draft-media.mjs
node scripts/test-listing-checkout-idempotency.mjs
```

The REST suite defaults to a ten-minute watchdog. Set
`C767_DRAFT_TEST_TIMEOUT_MS` (1,000–1,800,000 milliseconds) if a slower test
machine requires it. The tests use real isolated WordPress/SQLite state,
disposable accounts and intercepted emails/payment requests; they do not
certify production MySQL, external caches or live payment providers.
