// Run with C767_PLAYGROUND_DIR as documented for scripts/test-draft-sync.mjs.
// This fixture is created entirely inside an ephemeral WordPress Playground.
// The test-only PHP handler isolates the media helper from the separately
// tested route authentication, revision matching and transaction coordinator.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const lab = resolve(process.env.C767_PLAYGROUND_DIR || join(repo, '../wordpress-recovery-lab'));
const moduleUrl = (name) => pathToFileURL(join(lab, 'node_modules', name, 'index.js')).href;
const { loadNodeRuntime } = await import(moduleUrl('@php-wasm/node'));
const { bootWordPressAndRequestHandler } = await import(moduleUrl('@wp-playground/wordpress'));
const zip = async (path) => new File([await readFile(join(lab, path))], path.split('/').at(-1));
const server = await bootWordPressAndRequestHandler({
  createPhpRuntime: () => loadNodeRuntime('8.3', { emscriptenOptions: { processId: 1 } }),
  maxPhpInstances: 1,
  phpVersion: '8.3',
  siteUrl: 'http://draft-media.test',
  wordPressZip: await zip('wordpress.zip'),
  sqliteIntegrationPluginZip: await zip('node_modules/@wp-playground/cli/sqlite-database-integration.zip'),
  wordpressInstallMode: 'download-and-install',
  constants: {
    FS_METHOD: 'direct', DISABLE_WP_CRON: true, WP_HTTP_BLOCK_EXTERNAL: true,
    WP_ENVIRONMENT_TYPE: 'local', WP_DEBUG: true, WP_DEBUG_DISPLAY: false, WP_DEBUG_LOG: true,
  },
});
const php = await server.getPrimaryPhp();
for (const file of ['class-rest-listings', 'trait-listing-draft-routes', 'class-draft-sync', 'class-listing-draft-media', 'class-classified-terms']) {
  php.writeFile('/tmp/' + file + '.php', await readFile(join(repo, 'connect767-cms/includes', file + '.php')));
}
const mu = '/wordpress/wp-content/mu-plugins';
if (!php.fileExists(mu)) php.mkdir(mu);
php.writeFile(mu + '/testing.php', `<?php
add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
add_filter('pre_http_request', static fn () => new WP_Error('offline', 'offline'), PHP_INT_MIN);
require_once '/tmp/class-rest-listings.php';
add_action('init', static function () {
    register_post_type('listing', ['public' => true, 'show_in_rest' => true, 'supports' => ['thumbnail']]);
});
C767_Listing_Draft_Media::init();
`);
php.writeFile('/wordpress/test.php', `<?php
require_once '/wordpress/wp-load.php';
global $wpdb;
$id = (int) get_option('_test_id');
$request = new WP_REST_Request('POST');
$request->set_file_params($_FILES);
$request->set_body_params(wp_unslash($_POST));
if (isset($_POST['testSizes'])) {
    add_image_size('woocommerce_single', 600, 0);
    add_image_size('woocommerce_thumbnail', 310, 310, true);
    add_image_size('woocommerce_gallery_thumbnail', 110, 110, true);
    add_image_size('site_preview', 450, 0);
}
if (isset($_POST['failSecond'])) {
    add_filter('wp_handle_sideload_prefilter', static function ($file) {
        static $n = 0;
        if (++$n === 2) $file['error'] = 'expected test failure';
        return $file;
    });
}
$standalone = isset($_POST['standalone']);
if (!$standalone) $wpdb->query('START TRANSACTION');
$result = C767_Listing_Draft_Media::save($id, $request, $standalone);
$ok = !is_wp_error($result);
if (!$standalone) {
    $wpdb->query($ok ? 'COMMIT' : 'ROLLBACK');
    C767_Listing_Draft_Media::finish($ok);
}
if ($ok && isset($_POST['testSizes'])) {
    $images = [];
    foreach (get_attached_media('image', $id) as $attachment) {
        $aid = $attachment->ID;
        $slot = explode(':', get_post_meta($aid, '_c767_draft_upload', true))[0];
        $metadata = wp_get_attachment_metadata($aid);
        $images[$slot] = [
            'sizes' => array_keys($metadata['sizes']),
            'width' => $metadata['width'],
            'srcset' => wp_get_attachment_image_srcset($aid, 'large'),
            'after' => array_keys(apply_filters('intermediate_image_sizes_advanced', wp_get_registered_image_subsizes(), $metadata, $aid)),
        ];
    }
    echo json_encode($images);
} else {
    echo json_encode($ok ? 'ok' : $result->get_error_code());
}
`);

async function run(code) {
  const response = await php.run({
    code: "<?php require '/wordpress/wp-load.php';global $wpdb;$id=(int)get_option('_test_id');" + code,
  });
  assert.equal(response.exitCode, 0, response.errors);
  return JSON.parse(response.text);
}

async function post(body) {
  const response = await server.request({ method: 'POST', url: '/test.php', body });
  assert.equal(response.httpStatusCode, 200);
  return JSON.parse(response.text);
}

async function state() {
  return run(`
    echo json_encode([
        'logo' => get_post_meta($id, 'logo', true),
        'gallery' => C767_REST_Listings::listing_media_gallery($id),
        'cover' => get_the_post_thumbnail_url($id, 'large'),
        'fit' => get_post_meta($id, 'cover_fit', true),
        'zoom' => get_post_meta($id, 'cover_zoom', true),
        'position' => get_post_meta($id, 'logo_position', true),
        'attachments' => $wpdb->get_results("SELECT ID,post_status,post_parent FROM {$wpdb->posts}
            WHERE post_parent=$id AND post_type='attachment' ORDER BY ID ASC", ARRAY_A),
        'files' => count(glob(wp_get_upload_dir()['basedir'] . '/c767-listing-media/*/*')),
    ]);
  `);
}

async function image(name) {
  return new File([await readFile(join(repo, 'public', name))], 'example.png', { type: 'image/png' });
}
const photo = await image('connect767-favicon.png');
const second = await image('uploads/finance-focus-logo.png');
const uploaded = {
  media: JSON.stringify({
    logo: 'replace', coverPhoto: 'replace', gallery: [{ upload: 1, alt: 'Forest' }, { upload: 0, alt: 'Lake' }],
  }),
  form: JSON.stringify({ coverFit: 'cover', coverZoom: 2.2, logoPosition: '30% 50%' }),
  logo: photo, coverPhoto: second, 'gallery[0]': photo, 'gallery[1]': second,
};
const newListing = () => run(`
  $id = wp_insert_post(['post_title' => 'QA', 'post_type' => 'listing', 'post_status' => 'draft', 'post_author' => 1]);
  update_option('_test_id', $id);
  echo json_encode($id);
`);
let passed = 0;
async function test(label, fn) {
  await fn();
  ++passed;
  console.log('PASS', label);
}

try {
  await newListing();
  await test('Private upload, cropping, positions, gallery order and alt text', async () => {
    assert.equal(await post(uploaded), 'ok');
    const s = await state();
    assert.equal(s.attachments.length, 4);
    assert.ok(s.attachments.every((a) => a.post_status === 'private'));
    assert.ok(s.logo && s.cover && s.files >= 4);
    assert.equal(s.fit, 'manual-cover');
    assert.equal(s.zoom, '2.2');
    assert.equal(s.position, '30% 50%');
    assert.deepEqual(s.gallery.map((i) => i.alt), ['Forest', 'Lake']);
    assert.equal(s.gallery[0].url, await run(`echo json_encode(wp_get_attachment_url(${s.attachments[3].ID}));`));
  });
  const base = await state();
  await test('Same bytes replayed without new attachments', async () => {
    assert.equal(await post(uploaded), 'ok');
    assert.deepEqual(await state(), base);
  });
  await test('Private upload hidden from WordPress media discovery', async () => {
    const visibility = await run(`
      $r = rest_do_request('/wp/v2/media');
      echo json_encode([rest_do_request('/wp/v2/media/${base.attachments[0].ID}')->get_status(), array_column($r->get_data(), 'id')]);
    `);
    assert.deepEqual(visibility, [404, []]);
  });
  await test('Text-only save preserves all media', async () => {
    assert.equal(await post({ form: '{"businessName":"Example"}' }), 'ok');
    assert.deepEqual(await state(), base);
  });
  await test('Malformed manifests and unauthorized references rejected', async () => {
    for (const payload of [
      { existingGallery: '{}' }, { media: '{"gallery":{}}' }, { media: '{"logo":"replace"}' },
      { media: '{"gallery":[{"url":"https://invalid.test/image.jpg"}]}' },
      { media: '{"gallery":[{"upload":0}]}' }, { removeCover: 'oops' },
    ]) {
      assert.equal(await post(payload), 'c767_invalid_draft_media');
    }
    assert.deepEqual(await state(), base);
  });
  await test('Failure of second upload rolls back files and database', async () => {
    assert.equal(await post({ logo: second, coverPhoto: photo, failSecond: '1' }), 'c767_draft_media_failed');
    assert.deepEqual(await state(), base);
  });
  await test('Staging sweep reclaims abandoned bytes but protects committed files', async () => {
    const swept = await run(`
      $root = wp_get_upload_dir()['basedir'] . '/c767-listing-media';
      $aborted = bin2hex(random_bytes(16));
      $committed = basename(dirname(get_attached_file(${base.attachments[0].ID})));
      mkdir($root . '/' . $aborted);
      touch($root . '/' . $aborted . '/test.png');
      foreach ([$aborted, $committed] as $key) touch($root . '/.pending-' . $key, time() - 2 * DAY_IN_SECONDS);
      C767_Listing_Draft_Media::sweep();
      echo json_encode([is_dir($root . '/' . $aborted), is_dir($root . '/' . $committed), glob($root . '/.pending-*')]);
    `);
    assert.deepEqual(swept, [false, true, []]);
    assert.deepEqual(await state(), base);
  });
  await test('Explicit logo removal and gallery reorder preserve the cover', async () => {
    const gallery = [...base.gallery].reverse();
    assert.equal(await post({ media: JSON.stringify({ logo: 'remove', gallery }) }), 'ok');
    const s = await state();
    assert.equal(s.logo, '');
    assert.deepEqual(s.gallery, gallery);
    assert.equal(s.cover, base.cover);
  });
  await test('Only selected assets change to inherit on publication', async () => {
    await run("echo json_encode(wp_update_post(['ID' => $id, 'post_status' => 'publish']));");
    const s = await state();
    assert.equal(s.attachments[0].post_status, 'private');
    assert.ok(s.attachments.slice(1).every((a) => a.post_status === 'inherit'));
  });

  await newListing();
  await test('Failure of standalone registration upload cleans staged assets', async () => {
    const initial = await state();
    assert.equal(await post({ logo: photo, coverPhoto: second, failSecond: '1', standalone: '1' }), 'c767_draft_media_failed');
    assert.deepEqual(await state(), initial);
  });
  await test('Explicit empty gallery and cover removal', async () => {
    assert.equal(await post(uploaded), 'ok');
    assert.equal(await post({ media: '{"gallery":[],"coverPhoto":"remove"}' }), 'ok');
    const s = await state();
    assert.deepEqual(s.gallery, []);
    assert.equal(s.cover, false);
    assert.ok(s.logo);
  });
  await test('Legacy inherited uploads protected before and after draft deletion', async () => {
    const visibility = await run(`
      $c = wp_insert_attachment(['post_title'=>'Old','post_status'=>'inherit','post_mime_type'=>'image/png'], false, $id);
      $request = new WP_REST_Request('GET', '/wp/v2/media');
      $request->set_param('parent', [$id]);
      $r = rest_do_request($request);
      $before = rest_do_request('/wp/v2/media/' . $c)->get_status();
      wp_delete_post($id, true);
      $after = rest_do_request('/wp/v2/media/' . $c)->get_status();
      echo json_encode([$before, $after, get_post($c)->post_status, $r->get_status(), array_column($r->get_data(), 'id')]);
    `);
    // WordPress denies detached private media with its own 401 after deletion.
    assert.deepEqual(visibility, [404, 401, 'private', 200, []]);
  });
  await newListing();
  await test('Skip unused logo and gallery sizes, preserve cover srcset and restore normal processing', async () => {
    const images = await post({ logo: second, coverPhoto: second, 'gallery[0]': second, testSizes: '1' });
    for (const slot of ['coverPhoto', 'gallery', 'logo']) {
      const { width, sizes, after } = images[slot];
      assert.equal(width, 2400);
      for (const name of ['thumbnail', 'medium', 'medium_large', 'large', 'site_preview']) {
        assert.ok(sizes.includes(name), slot + ' missing ' + name);
      }
      for (const name of ['1536x1536', '2048x2048', 'woocommerce_single', 'woocommerce_thumbnail', 'woocommerce_gallery_thumbnail']) {
        assert.equal(sizes.includes(name), slot === 'coverPhoto', slot + ' / ' + name);
        assert.ok(after.includes(name), 'leaked filter for ' + name);
      }
    }
    assert.match(images.coverPhoto.srcset, /2048w/);
  });
  console.log('Draft media integration passed:', passed);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
if (php.fileExists('/wordpress/wp-content/debug.log')) {
  console.error(php.readFileAsText('/wordpress/wp-content/debug.log').slice(-1700));
}
process.exit(process.exitCode || 0);
