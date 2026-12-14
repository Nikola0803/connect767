import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, devices, expect, webkit } from "@playwright/test";

const lab = resolve(process.env.C767_WORDPRESS_FIXTURE_DIR || "../wordpress-recovery-lab");
const { loadNodeRuntime } = await import(pathToFileURL(join(lab, "node_modules/@php-wasm/node/index.js")));
const { bootWordPressAndRequestHandler } = await import(pathToFileURL(join(lab, "node_modules/@wp-playground/wordpress/index.js")));
const origin = "http://127.0.0.1:5192";
const dist = resolve(process.env.C767_SIGNUP_DIST || "dist");
const profilePath = "/listings/shyguys-dominica-tours";
const profileTitle = "Island Tours Signup Fixture";
const password = "PrivateFixture-2026-Only!";
const phpVersion = "8.3";
const localZip = async (path) => new File([await readFile(join(lab, path))], path.split("/").at(-1));
const handler = await bootWordPressAndRequestHandler({
  createPhpRuntime: () => loadNodeRuntime(phpVersion, { emscriptenOptions: { processId: 1 } }),
  maxPhpInstances: 1,
  phpVersion,
  siteUrl: origin,
  wordPressZip: await localZip("wordpress.zip"),
  sqliteIntegrationPluginZip: await localZip("node_modules/@wp-playground/cli/sqlite-database-integration.zip"),
  wordpressInstallMode: "download-and-install",
  constants: { WP_ENVIRONMENT_TYPE: "local", WP_HTTP_BLOCK_EXTERNAL: true, FS_METHOD: "direct", DISABLE_WP_CRON: true, WP_DEBUG: true, WP_DEBUG_DISPLAY: false, WP_DEBUG_LOG: true },
});
const php = await handler.getPrimaryPhp();
let desktop;
let mobile;

async function mount(source, target) {
  if (!php.fileExists(target)) php.mkdir(target);
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const path = join(source, entry.name);
    if (entry.isDirectory()) await mount(path, `${target}/${entry.name}`);
    else if (entry.isFile()) php.writeFile(`${target}/${entry.name}`, await readFile(path));
  }
}

async function wp(body) {
  const result = await php.run({ code: `<?php require '/wordpress/wp-load.php';\n${body}` });
  assert.equal(result.exitCode, 0, result.errors + "\n" + result.text);
  return result.text;
}

try {
  const pluginSource = process.env.C767_SIGNUP_CMS || "connect767-cms";
  await mount(resolve(pluginSource), "/wordpress/wp-content/plugins/connect767-cms");
  const listingId = Number(await wp(`
    require_once ABSPATH . 'wp-admin/includes/plugin.php';
    add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
    $active = activate_plugin('connect767-cms/connect767-cms.php');
    if (is_wp_error($active)) throw new RuntimeException($active->get_error_message() . ' ' . wp_strip_all_tags((string) $active->get_error_data()));
    if (!is_dir(WPMU_PLUGIN_DIR)) mkdir(WPMU_PLUGIN_DIR, 0755, true);
    file_put_contents(WPMU_PLUGIN_DIR . '/fixture-safety.php', "<?php add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN); add_filter('pre_http_request', static fn() => new WP_Error('fixture_offline'), PHP_INT_MAX);");
    $editor = wp_insert_user(['user_login' => 'fixture_tours', 'user_email' => 'fixture-tours@example.test', 'user_pass' => wp_generate_password(), 'role' => 'subscriber']);
    $member = wp_insert_user(['user_login' => 'fixture_existing', 'user_email' => 'fixture-existing@example.test', 'user_pass' => '${password}', 'role' => 'subscriber', 'meta_input' => ['c767_account_type' => 'customer']]);
    if (is_wp_error($editor) || is_wp_error($member)) throw new RuntimeException('Synthetic signup accounts could not be created.');
    $listing = wp_insert_post(['post_type' => 'listing', 'post_status' => 'publish', 'post_name' => 'shyguys-dominica-tours', 'post_title' => '${profileTitle}', 'post_author' => $editor]);
    update_post_meta($listing, 'tier', 'Free');
    echo $listing;
  `));
  assert.ok(listingId > 0);

  async function cms(request, address) {
    const params = new URLSearchParams(address.search);
    params.set("rest_route", address.pathname.replace(/^\/wp-json/, ""));
    return handler.request({
      url: `/?${params.toString()}`,
      method: request.method(),
      headers: await request.allHeaders(),
      body: request.postDataBuffer() || undefined,
    });
  }

  async function memberFacts(email) {
    return JSON.parse(await wp(`
      global $wpdb;
      $member = get_user_by('email', '${email}');
      if (!$member) throw new RuntimeException('Synthetic member missing.');
      $follows = C767_Network_Storage::table('follows');
      echo wp_json_encode([
        'accountType' => get_user_meta($member->ID, 'c767_account_type', true),
        'listingCount' => (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $wpdb->posts WHERE post_type = 'listing' AND post_author = %d", $member->ID)),
        'followCount' => (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $follows WHERE follower_user_id = %d AND follower_listing_id = 0 AND subject_id = %d", $member->ID, ${listingId})),
      ]);
    `));
  }

  async function shopper(engine, contextOptions = {}, verificationEmail = "") {
    const context = await engine.newContext({ ...contextOptions, serviceWorkers: "block" });
    const requests = [];
    await context.route("**/*", async (route) => {
      const request = route.request();
      const address = new URL(request.url());
      if (address.origin !== origin) return route.abort("blockedbyclient");
      if (address.pathname.startsWith("/wp-json/")) {
        const payload = request.method() === "POST" ? request.postDataJSON() : null;
        if (payload) requests.push({ path: address.pathname, action: payload.action, accountType: payload.accountType });
        const response = await cms(request, address);
        if (verificationEmail && address.pathname.endsWith("/auth/register") && payload?.email === verificationEmail && [200, 201].includes(response.httpStatusCode)) {
          return route.fulfill({ status: response.httpStatusCode, json: { verificationRequired: true } });
        }
        return route.fulfill({ status: response.httpStatusCode, contentType: "application/json", body: response.text });
      }
      const path = resolve(dist, extname(address.pathname) ? `.${address.pathname}` : "index.html");
      if (!path.startsWith(dist + sep) || !await stat(path).then((entry) => entry.isFile()).catch(() => false)) {
        return route.fulfill({ status: 404 });
      }
      return route.fulfill({ path });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => console.error("Browser error:", error.message));
    return { page, context, requests };
  }

  async function openFollow(page) {
    await page.goto(origin + profilePath, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: profileTitle })).toBeVisible({ timeout: 20000 });
    await page.getByRole("link", { name: /Sign in to follow/i }).click();
    await expect(page).toHaveURL(/\/auth\/login\?/);
    assert.equal(new URL(page.url()).searchParams.get("redirect"), profilePath);
  }

  async function login(page, email) {
    const form = page.locator("main form").first();
    await form.getByLabel("Email", { exact: true }).fill(email);
    await form.getByLabel("Password", { exact: true }).fill(password);
    await form.getByRole("button", { name: /Sign in/i }).click();
    await expect(page).toHaveURL(origin + profilePath, { timeout: 20000 });
  }

  async function followExplicitly(page, requests, email, touch) {
    const follow = page.getByRole("region", { name: "Profile network" }).getByRole("button", { name: "Follow", exact: true });
    await expect(follow).toBeVisible({ timeout: 20000 });
    assert.deepEqual(await memberFacts(email), { accountType: "customer", listingCount: 0, followCount: 0 });
    assert.equal(requests.filter(({ action }) => action === "follow").length, 0);
    if (touch) await follow.tap();
    else await follow.click();
    await expect(page.getByRole("button", { name: "Following", exact: true })).toBeVisible();
    assert.deepEqual(await memberFacts(email), { accountType: "customer", listingCount: 0, followCount: 1 });
    assert.equal(requests.filter(({ action }) => action === "follow").length, 1);
    assert.equal(requests.filter(({ path }) => /\/listings(?:\/register|\/submit)?$/.test(path)).length, 0);
  }

  async function signup(engine, device, label, verification = false) {
    const email = `fixture-${label}@example.test`;
    const { page, context, requests } = await shopper(engine, device, verification ? email : "");
    try {
      await openFollow(page);
      await page.getByRole("link", { name: "Create an account", exact: true }).click();
      await expect(page).toHaveURL(/\/auth\/register\/member\?/);
      assert.equal(new URL(page.url()).searchParams.get("redirect"), profilePath);
      await expect(page.getByRole("heading", { name: /Create your member account/i })).toBeVisible();
      await expect(page.getByText(/Choose your listing tier/i)).toHaveCount(0);
      const form = page.locator("main form").first();
      await form.getByLabel("Full name", { exact: true }).fill(`Member ${label}`);
      await form.getByLabel("Email", { exact: true }).fill(email);
      await form.getByLabel("Password", { exact: true }).fill(password);
      await form.getByLabel("Confirm password", { exact: true }).fill(password);
      await form.getByRole("checkbox").check();
      await form.getByRole("button", { name: /Create account/i }).click();
      if (verification) {
        await expect(page.getByText("Check your email", { exact: true })).toBeVisible();
        assert.equal(await page.evaluate(() => localStorage.getItem("c767_auth_token")), null);
        await page.getByRole("link", { name: "Return to sign in", exact: true }).click();
        assert.equal(new URL(page.url()).searchParams.get("redirect"), profilePath);
        await login(page, email);
      } else {
        await expect(page).toHaveURL(origin + profilePath, { timeout: 20000 });
      }
      assert.deepEqual(requests.filter(({ path }) => path.endsWith("/auth/register")).map(({ accountType }) => accountType), ["customer"]);
      await followExplicitly(page, requests, email, Boolean(device.hasTouch));
      console.log(`PASS ${label}: member registration, original profile return, and exactly one explicit private follow without a listing`);
    } finally {
      await context.close();
    }
  }

  desktop = await chromium.launch();
  if (process.env.C767_REPRO_BASELINE === "1") {
    const { page, context } = await shopper(desktop);
    await openFollow(page);
    await page.getByRole("link", { name: "Create an account", exact: true }).click();
    await expect(page).toHaveURL(/\/listings\/submit/);
    console.log("REPRO confirmed: the released Follow signup opened the business listing wizard");
    await context.close();
  } else {
    mobile = await webkit.launch();
    await signup(desktop, { viewport: { width: 1366, height: 900 } }, "desktop");
    await signup(mobile, devices["iPhone 13"], "mobile");
    await signup(desktop, { viewport: { width: 1366, height: 900 } }, "verification", true);
    const { page, context, requests } = await shopper(desktop);
    await openFollow(page);
    await login(page, "fixture-existing@example.test");
    await followExplicitly(page, requests, "fixture-existing@example.test", false);
    assert.equal(requests.filter(({ path }) => path.endsWith("/auth/register")).length, 0);
    console.log("PASS existing member: sign-in returned to the same profile and required an explicit Follow");
    await context.close();
  }
} finally {
  if (mobile) await mobile.close();
  if (desktop) await desktop.close();
  await php.exit();
}
