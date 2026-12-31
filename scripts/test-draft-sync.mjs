// Offline integration tests. C767_PLAYGROUND_DIR must point at a directory
// with wordpress.zip and node_modules from @wp-playground/cli 3.1.67.
// node scripts/test-draft-sync.mjs         boots two temporary WordPress workers
// node scripts/test-draft-sync.mjs --lint  lints the plugin using php -l
// Only a disposable SQLite database is mounted. HTTP and mail are intercepted.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
const repo = fileURLToPath(new URL('../', import.meta.url));
const lab = resolve(process.env.C767_PLAYGROUND_DIR || join(repo,'../wordpress-recovery-lab'));
const modulePath = (name) => pathToFileURL(join(lab, 'node_modules', name, 'index.js')).href;
const { PHP } = await import(modulePath('@php-wasm/universal'));
const { loadNodeRuntime, createNodeFsMountHandler, FileLockManagerForPosix, FileLockManagerForWindows } = await import(modulePath('@php-wasm/node'));
const { bootWordPressAndRequestHandler } = await import(modulePath('@wp-playground/wordpress'));
const phpVersion = '8.3';
const source = join(repo, 'connect767-cms');
async function copy(php, src, dest, paths = []) {
  if (!php.fileExists(dest)) php.mkdir(dest);
  for (const file of await readdir(src, { withFileTypes: true })) {
    const path = dest + '/' + file.name;
    if (file.isDirectory()) await copy(php,join(src,file.name),path,paths);
    else if (file.isFile()) {
      php.writeFile(path, await readFile(join(src,file.name)));
      if (file.name.endsWith('.php')) paths.push(path);
    }
  }
  return paths;
}
if (process.argv.includes('--lint')) {
  const php = new PHP(await loadNodeRuntime(phpVersion, { emscriptenOptions: {processId:1} }));
  const files = await copy(php,source,'/cms');
  const result = await php.cli(['php','-l',...files]);
  const text = await result.stdoutText;
  const code = await result.exitCode;
  if (code !== 0 || text.match(/No syntax errors detected/g)?.length !== files.length) {
    console.error(text, await result.stderrText);
    process.exit(1);
  }
  console.log('PHP', phpVersion, 'php -l passed for', files.length, 'CMS files.');
  process.exit(code);
}
const child = process.argv.includes('--peer');
const temp = child ? process.env.TEST_ROOT : await mkdtemp(join(tmpdir(), 'c767-draft-'));
const zip = async (path) => new File([await readFile(join(lab,path))], path.split('/').at(-1));
const secret = child ? process.env.TEST_SECRET : randomUUID();
async function boot(processId) {
  const server = await bootWordPressAndRequestHandler({
    createPhpRuntime: () => loadNodeRuntime(phpVersion, { emscriptenOptions: { processId } }),
    maxPhpInstances: 1, phpVersion, cookieStore:false,siteUrl: 'http://draft.test',
    wordPressZip: await zip('wordpress.zip'),
    sqliteIntegrationPluginZip: await zip('node_modules/@wp-playground/cli/sqlite-database-integration.zip'),
    wordpressInstallMode: 'download-and-install',
    hooks: {beforeDatabaseSetup: async php => { php.mkdir('/shared'); await php.mount('/shared', createNodeFsMountHandler(temp)); }},
    constants: { DB_DIR:'/shared/', C767_JWT_SECRET:secret, AUTH_KEY:secret, AUTH_SALT:secret+"-salt", FS_METHOD: 'direct', DISABLE_WP_CRON: true, WP_HTTP_BLOCK_EXTERNAL: true, WP_ENVIRONMENT_TYPE: 'local', WP_DEBUG: true, WP_DEBUG_DISPLAY: false, WP_DEBUG_LOG: true },
  });
  const php = await server.getPrimaryPhp();
  return {php,server};
}
const run = async (php,code) => {
  const result = await php.run({code:"<?php require '/wordpress/wp-load.php';\n"+code});
  assert.equal(result.exitCode,0,result.errors);
  return result.text;
};

// The two PHP/SQLite connections run in separate Node processes. Require
// native fcntl locking. In-memory file locks cannot coordinate forked peers.
if (process.platform === 'win32') new FileLockManagerForWindows();
else new FileLockManagerForPosix();

const entry = fileURLToPath(import.meta.url);
const cmsDir = '/wordpress/wp-content/plugins/connect767-cms';
let php, server, peer;
let release;
async function start() {
  ({php, server} = await boot(child ? 2 : 1));
  await copy(php,source,cmsDir);
  if (!php.fileExists('/wordpress/wp-content/mu-plugins')) php.mkdir('/wordpress/wp-content/mu-plugins');
  php.writeFile('/wordpress/wp-content/mu-plugins/draft-test.php', `<?php
    add_filter('pre_wp_mail', '__return_true', PHP_INT_MIN);
    add_filter('pre_http_request', static fn() => new WP_Error('isolated','No external requests'), PHP_INT_MIN);
    // Exercise rollback after the first upload has already reached disk.
    add_filter('wp_handle_sideload_prefilter', static function ($file) {
      static $n = 0;
      if (isset($_SERVER['HTTP_X_DRAFT_TEST_FAIL']) && ++$n === 2) {
        $file['error']='Forced test failure';
      }
      return $file;
    });
    // Wait until both requests have passed authentication and routing.
    add_filter('rest_request_before_callbacks', static function($response,$handler,$request) {
      if ($request->get_header('X-Draft-Test-Separate-Registration')) {
        $_SERVER['REMOTE_ADDR']='127.0.0.2';
      }
      if ($request->get_header('X-Draft-Test-Barrier')) {
        post_message_to_js('at-barrier');
      }
      return $response;
    }, PHP_INT_MAX, 3);
  `);
  if (!child) {
    await run(php,`require_once ABSPATH.'wp-admin/includes/plugin.php';
      $r=activate_plugin('connect767-cms/connect767-cms.php');
      if(is_wp_error($r)) throw new Exception($r->get_error_message());`);
  }
  assert.equal(await run(php,"echo (int) class_exists('C767_REST_Listings');"),"1");
  php.onMessage((msg) => {
    if (msg === 'at-barrier') return new Promise(resolve => {
      release = () => resolve('go');
      if (child) process.send('ready');
      else atBarrier();
    });
  });
}
function endpoint(path) { return path.startsWith('/wp/') || path.startsWith('/connect767/') ? path : '/connect767/v1/listings'+path; }
async function call({token,path = '/draft',method='POST',data={},files,barrier=false,failUpload=false,guestCover=false,separateRegistration=false}) {
  // Construct File in each process. Node IPC serializes request descriptors only.
  if (guestCover) {
    const bytes = await readFile(join(repo,'public','connect767-favicon.png'));
    files = {coverPhoto:new File([bytes],'guest.png',{type:'image/png'})};
  }
  const headers = {};
  if (token) headers.authorization = 'Bearer '+token;
  if (failUpload) headers['x-draft-test-fail']='yes';
  if (barrier) headers['x-draft-test-barrier']='wait';
  if (separateRegistration) headers['x-draft-test-separate-registration']='yes';
  const request = {headers, method,url:'/?rest_route='+endpoint(path)};
  if (method==='GET') request.url += '&'+new URLSearchParams(data);
  else if (files) {
    request.body = Object.fromEntries(Object.entries(data).map(([k,v])=>[k,typeof v==='object'?JSON.stringify(v):String(v)]));
    Object.assign(request.body,files);
  } else {
    headers['content-type']='application/json';
    request.body = new TextEncoder().encode(JSON.stringify(data));
  }
  const response=await server.request(request);
  let json;
  try { json=response.json; }
  catch { throw new Error('Invalid REST response '+response.httpStatusCode+' '+response.text.slice(0,250)); }
  return {status:response.httpStatusCode,json,cache:response.headers['cache-control']?.join(' ')};
}
async function peerLoop() {
  await start();
  process.send('started');
  process.on('message',async msg=>{
    if(msg==='go') return release();
    if(msg==='close') return process.exit(0);
    try { process.send(await call(msg)); }
    catch (e) { process.send({error:e.message}); }
  });
}
let atBarrier;
async function race(one,two) {
  if(!peer) {
    peer = fork(entry,['--peer'], {env:{...process.env,TEST_ROOT:temp,TEST_SECRET:secret}});
    assert.equal((await once(peer,'message'))[0],'started');
  }
  const reached = new Promise(resolve => {atBarrier=resolve;});
  const waiting = once(peer,'message');
  peer.send({...two,barrier:true});
  const local = call({...one,barrier:true});
  const remoteReady = await waiting;
  assert.equal(remoteReady[0],'ready');
  await Promise.race([reached,local.then(r=>{throw Error('Unexpected pre-barrier response '+r.status);})]);
  const result = once(peer,'message');
  peer.send('go');
  release();
  const remote=(await result)[0];
  assert(!remote.error,remote.error);
  return [await local,remote];
}
const query = async code=>JSON.parse(await run(php,'global $wpdb;echo wp_json_encode('+code+');'));
const uuid = () => randomUUID();
const shortDescription = 'We provide listing services in Dominica.';
const form = (title, tier='free') => ({
  businessName:title, tier, category:'services', priceTier:'$', description:'We provide listing services in Dominica. We help local businesses reach new customers.',
  location:'Roseau, Dominica', yearsExperience:'8', email:'fixture@draft.test',
});
const draft = (title, tier) => ({clientDraftId:uuid(),baseRevision:0,operationId:uuid(),step:2,form:form(title,tier)});
const update = (d, snapshot, changes={}) => ({...d,operationId:uuid(),listingId:snapshot.id,baseRevision:snapshot.revision,form:{...d.form,...changes}});
// The real two-worker database suite can exceed five minutes on slower CI hosts.
// Keep a bounded watchdog, not per-assertion skips, and report progress on timeout.
const suiteTimeoutMs = Number(process.env.C767_DRAFT_TEST_TIMEOUT_MS ?? 600_000);
if (!Number.isSafeInteger(suiteTimeoutMs) || suiteTimeoutMs < 1_000 || suiteTimeoutMs > 1_800_000) {
  throw new Error('C767_DRAFT_TEST_TIMEOUT_MS must be an integer between 1000 and 1800000');
}
const timed = setTimeout(()=>{
  peer?.kill();
  console.error('Test timeout after '+suiteTimeoutMs+' ms; '+count+' checks passed');
  process.exit(1);
},suiteTimeoutMs);
let count=0;
function check(r,expected=200) {
  const code = r.json?.code || '';
  assert.ok([expected].flat().includes(r.status),'Expected '+expected+', got '+r.status+' '+code+' '+(r.json?.message??''));
  return r.json;
}
function passed(name) {console.log('PASS',++count,name);}
if(child) {
  await peerLoop();
} else {
  let exitCode = 0;
  try {
    await start();
    const users = JSON.parse(await run(php,`
      $users=[];
      foreach(['a','b'] as $name){
        $id=wp_create_user('member_'.$name,wp_generate_password(32),$name.'@draft.test');
        if (is_wp_error($id)) throw new Exception($id->get_error_message());
        $users[]=['id'=>$id,'token'=>C767_JWT::issue(['user_id'=>$id])];
      }
      echo wp_json_encode($users);
    `));
    const [{id:owner,token},{id:second,token:other}]=users;
    console.log(await run(php,"global $wp_version;echo 'Isolated WordPress '.$wp_version.', PHP '.PHP_VERSION.', SQLite Integration '.SQLITE_DB_DROPIN_VERSION;"));

    // Read independent SQL snapshots. Rejections must leave even protected
    // fields, taxonomy assignments and attachments intact, not just the title.
    const state = id => query(`[
      $wpdb->get_results("SELECT * FROM {$wpdb->posts} WHERE ID=${id} OR post_parent=${id} ORDER BY ID"),
      $wpdb->get_results("SELECT * FROM {$wpdb->postmeta} WHERE post_id=${id} ORDER BY meta_id"),
      $wpdb->get_results("SELECT * FROM {$wpdb->term_relationships} WHERE object_id=${id} ORDER BY term_taxonomy_id"),
      $wpdb->get_results("SELECT * FROM {$wpdb->prefix}c767_draft_sync WHERE listing_id=${id}")
    ]`);
    const listingCount = () => query(`(int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type='listing'")`);
    const meta = (id,key) => query(`get_post_meta(${id},'${key}',true)`);
    const status = id => query(`get_post_status(${id})`);
    const attachments = id => query(`$wpdb->get_col("SELECT ID FROM {$wpdb->posts} WHERE post_type='attachment' AND post_parent=${id} ORDER BY ID")`);
    const create = async data => check(await call({token,data}),[200,201]);
    const lookup = (clientDraftId,access=token) => call({token:access,method:'GET',data:{clientDraftId}});
    const resume = (id,access=token) => call({token:access,path:'/'+id+'/resume'});
    const noStore = r => assert.match(r.cache??'',/no-store/i);
    const current = async id => {
      const r=await resume(id);
      noStore(r);
      return check(r);
    };
    const deleteDraft = (id, data,access=token) => call({token:access,path:'/'+id+'/draft',method:'DELETE',data});
    const legacy = (key,title='Legacy') => query(`wp_insert_post([
      'post_type'=>'listing','post_title'=>'${title}','post_status'=>'draft','post_author'=>${owner},
      'meta_input'=>['_c767_listing_client_draft_id'=>'${key}','_c767_listing_submission_setup'=>'awaiting_listing_details',
        '_c767_listing_draft_form'=>wp_json_encode(['businessName'=>'${title}', 'phone'=>'1234'])]])`);
    const final = (d,rev,settings={enabled:false,bookingType:'appointment'}) => ({
      path:'/'+rev.id, token, data:{...d.form,completeDraft:'1',clientDraftId:d.clientDraftId,operationId:uuid(),baseRevision:rev.revision,bookingSettings:JSON.stringify(settings)},
    });
    const noCurrent = r => assert(!r.json.data?.current && !r.json.form && !r.json.draft);
    const png = await readFile(join(repo,'public','connect767-favicon.png'));
    const file = name => new File([png],name+'.png',{type:'image/png'});
    let failed=0;
    async function group(name,action) {
      try { await action(); }
      catch (error) {
        failed++;
        console.error('FAIL',name,error.message?.slice(0,220),error.stack?.split('\n').filter(line=>line.includes('test-draft-sync.mjs')).slice(0,3));
      }
    }

    await group('authenticated snapshot, conflicts and identity', async () => {
      const d=draft('West coast tours');
      const initial=await call({token,data:d});
      const first=check(initial,[200,201]);
      noStore(initial);
      assert.equal(first.revision,1);
      assert.equal(first.clientDraftId,d.clientDraftId);
      const a=await current(first.id);
      const b=await current(first.id);
      assert.equal(a.revision,b.revision);
      const reply=await call({token,data:update(d,b,{businessName:'Saved on B'})});
      const latest=check(reply);
      assert.equal(latest.revision,2);
      const stable=await state(first.id);
      const stale=await call({token,data:update(d,a,{businessName:'Old A',category:'rentals',tier:'classified',sellProducts:true})});
      const conflict=check(stale,409);
      noStore(stale);
      assert.equal(conflict.data.current.revision,2);
      assert.equal(conflict.data.current.form.businessName,'Saved on B');
      assert.deepEqual(await state(first.id),stable);
      passed('A stale device receives the current authorized revision and cannot change any fields or metadata');
      const fetch=await lookup(d.clientDraftId);
      noStore(fetch);
      assert.equal(check(fetch).draft.id,first.id);
      const pending=update(d,latest);
      check(await call({token,data:{...pending,baseRevision:undefined}}),[400,409,428]);
      check(await call({token,data:{...pending,clientDraftId:uuid()}}),[400,404,409]);
      check(await call({token,data:{...d,operationId:uuid(),form:form('Changed create')}}),409);
      assert.deepEqual(await state(first.id),stable);
      passed('Unversioned writes, identifier reassignment and stale create payloads leave the original draft intact');
      for(const invalid of [null,'{','not JSON',[],{},false,{businessName:['incorrect']},{sellProducts:{yes:true}},{bookingRateRules:'invalid'},{logoZoom:'oops'},{coverFit:'invalid'}]) {
        const r=await call({token,data:{...pending,form:invalid}});
        check(r,[400,422]);
      }
      assert.deepEqual(await state(first.id),stable);
      passed('Missing, malformed and wrongly typed snapshots cannot erase any saved fields');
      const clean=update(d,latest,{password:'private-marker',token:'private-marker',bankDetails:'private-marker',
        bookingPayoutMethod:'private-marker',bookingMeetingUrl:'https://private-marker.test',bookingMeetingInstructions:'private-marker'});
      const filtered=await call({token,data:clean});
      check(filtered,[200,400,422]);
      assert(!JSON.stringify([await state(first.id),await current(first.id),filtered.json]).includes('private-marker'));
      passed('Passwords, payout, tokens and private meeting information are never stored or echoed');
      const another=await create(draft('West coast tours'));
      assert.notEqual(another.id,first.id);
      passed('Genuinely separate drafts can reuse the same title');
    });

    await group('concurrency and retries', async () => {
      const initialCount=await listingCount();
      const data=draft('Twin tabs');
      const pair=await race({token,data},{token,data});
      const [a,b]=pair.map(r=>check(r,[200,201]));
      assert.equal(a.id,b.id);
      assert.equal(a.revision,1);
      assert.equal(b.revision,1);
      assert.equal(await listingCount(),initialCount+1);
      passed('Concurrent creation in separate PHP processes produces exactly one canonical listing');
      assert.equal((await create(data)).id,a.id);
      assert.equal(await listingCount(),initialCount+1);
      passed('Retry after lost create response returns the same listing');
      const one=update(data,a,{description:'Alpha'});
      const two=update(data,b,{description:'Beta'});
      const saves=await race({token,data:one},{token,data:two});
      assert.deepEqual(saves.map(s=>s.status).sort(),[200,409]);
      const winner=saves.find(s=>s.status===200).json;
      const conflict=saves.find(s=>s.status===409).json.data.current;
      const after=await current(a.id);
      assert.equal(after.revision,2);
      assert.equal(winner.revision,after.revision);
      assert.equal(conflict.form.description,after.form.description);
      assert.equal(after.form.description,saves[0].status===200?'Alpha':'Beta');
      passed('Two concurrent updates at the same base revision commit once and return one 409');
      const retry=saves[0].status===200?one:two;
      const acknowledged=check(await call({token,data:retry}));
      assert.equal(acknowledged.revision,2);
      assert.equal((await current(a.id)).revision,2);
      passed('Retry of an acknowledged operation cannot increment revision twice');
    });

    await group('owner isolation', async () => {
      const data=draft('Owner A only');
      const own=await create(data);
      const stable=await state(own.id);
      for (const request of [
        {data}, {method:'GET',data:{clientDraftId:data.clientDraftId}},
        {path:'/'+own.id+'/resume'}, {path:'/'+own.id+'/draft',method:'DELETE',data},
      ]) check(await call(request),[401,403]);
      passed('Anonymous clients cannot create, look up, resume or discard drafts');
      const wrong=update(data,own);
      wrong.ownerId=owner;
      for(const r of [
        await resume(own.id,other), await call({token:other,data:wrong}), await deleteDraft(own.id,wrong,other),
        await call({...final(data,own),token:other}),await call({token:other,path:'/'+own.id+'/media',method:'GET'}),
      ]) {
        check(r,[403,404]);
        noCurrent(r);
      }
      assert.equal(check(await lookup(data.clientDraftId,other)).draft,null);
      assert.deepEqual(await state(own.id),stable);
      passed('Another account cannot read, overwrite, finish or delete an owner draft');
      const alternate=check(await call({token:other,data:{...data,ownerId:owner,form:form('Owner B')}}),[200,201]);
      assert.notEqual(alternate.id,own.id);
      assert.equal(await query("(int)get_post_field('post_author',"+alternate.id+")"),second);
      assert.equal((await current(own.id)).form.businessName,'Owner A only');
      assert.equal(check(await lookup(data.clientDraftId,other)).draft.form.businessName,'Owner B');
      passed('The same client identifier has independent owner scopes');
    });

    await group('private multipart recovery and rollback', async()=>{
      const d=draft('Photo suite');
      const initial=await create(d);
      const id=initial.id;
      const crop={logoZoom:1.2,logoPosition:'bottom-left',coverPosition:'33% 44%',coverFit:'contain',coverZoom:1.8};
      const data={...update(d,initial,crop),media:{
        logo:'replace',coverPhoto:'replace',gallery:[{upload:0,alt:'View A'},{upload:1,alt:'View B'}],
      }};
      const files={logo:file('logo'),coverPhoto:file('cover'),'gallery[0]':file('one'),'gallery[1]':file('two')};
      const uploaded=check(await call({token,data,files}));
      assert.equal(uploaded.revision,initial.revision+1);
      const ids=await attachments(id);
      assert.equal(ids.length,4);
      const saved=uploaded.form;
      assert(saved.photoPreview && saved.logoPreview && saved.photoPreview!==saved.logoPreview);
      const [a,b]=saved.galleryPreviews;
      assert(a&&b&&a!==b);
      assert.deepEqual(saved.galleryAltByUrl,{[a]:'View A',[b]:'View B'});
      assert.equal(check(await call({token,data,files})).revision,uploaded.revision);
      assert.deepEqual(await attachments(id),ids);
      passed('Save & exit uploads four private attachments, and a lost-response retry creates none');
      const text=await create(update(d,uploaded,{description:'Changed text only'}));
      const fresh=await current(id);
      assert.equal(fresh.revision,text.revision);
      for(const key of ['galleryPreviews','galleryAltByUrl','logoPreview','photoPreview']) assert.deepEqual(fresh.form[key],saved[key]);
      for(const [key,value] of Object.entries(crop)) assert.equal(String(fresh.form[key]),String(value));
      assert.deepEqual(await attachments(id),ids);
      passed('Text-only save preserves logos, covers, gallery, alternative text, crop and zoom on a fresh request');
      for(const attachment of ids){
        assert.equal(await status(attachment),'private');
        check(await call({method:'GET',path:'/wp/v2/media/'+attachment}),[401,403,404]);
      }
      const publicMedia=check(await call({method:'GET',path:'/wp/v2/media',data:{parent:id}}));
      assert.deepEqual(publicMedia,[]);
      check(await call({method:'GET',path:'/wp/v2/listing/'+id}),[401,403,404]);
      passed('Anonymous WordPress listing and media discovery cannot reveal unpublished data');
      const reordered=await create({...update(d,fresh),media:{gallery:[{url:b,alt:'New B'},{url:a}]}});
      const restored=await current(id);
      assert.deepEqual(restored.form.galleryPreviews,[b,a]);
      assert.deepEqual(restored.form.galleryAltByUrl,{[b]:'New B',[a]:'View A'});
      assert.equal(restored.revision,reordered.revision);
      passed('Authorized media can be reordered and edited without duplicate uploads');
      const stable=await state(id);
      const removal={logo:'remove',coverPhoto:'remove',gallery:[]};
      check(await call({token,data:{...update(d,fresh),media:removal}}),409);
      check(await call({token,data:{...update(d,fresh),media:{logo:'replace'}},files:{logo:file('stale')}}),409);
      assert.deepEqual(await state(id),stable);
      assert.deepEqual(await attachments(id),ids);
      passed('Stale multipart and deletion requests preserve the latest stored media');
      const otherData=draft('Different owner');
      const otherDraft=check(await call({token:other,data:otherData}),[200,201]);
      check(await call({token:other,data:{...update(otherData,otherDraft),media:{gallery:[{url:a}]}}}),[400,403,409,422]);
      assert.deepEqual(await attachments(otherDraft.id),[]);
      assert.deepEqual(await state(id),stable);
      passed('A second owner cannot import a URL from another private listing');
      const bad=update(d,restored,{businessName:'Invalid upload'});
      const invalid=new File(['invalid'], 'invalid.png',{type:'image/png'});
      check(await call({token,data:{...bad,media:{logo:'replace'}},files:{logo:invalid}}),[400,422]);
      assert.deepEqual(await state(id),stable);
      passed('Invalid image content leaves the full previous SQL snapshot unchanged');
      const folder="/wordpress/wp-content/uploads/c767-listing-media";
      const before=php.listFiles(folder).sort();
      const tiny = () => new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')],'tiny.png',{type:'image/png'});
      const replacement = {token,data:{...bad,media:{logo:'replace',coverPhoto:'replace'}},files:{logo:tiny(),coverPhoto:tiny()}};
      check(await call({...replacement,failUpload:true}),500);
      assert.deepEqual(await state(id),stable);
      assert.deepEqual(await attachments(id),ids);
      assert.deepEqual(php.listFiles(folder).sort(),before);
      passed('Injected failure after a staged attachment rolls back listing, revision, media and files');
      const replaced=check(await call(replacement));
      assert.equal(replaced.revision,restored.revision+1);
      assert.notEqual(replaced.form.logoPreview,saved.logoPreview);
      assert.notEqual(replaced.form.photoPreview,saved.photoPreview);
      const removed=await create({...update(d,replaced),media:removal});
      assert.equal(removed.form.photoPreview,'');
      assert.equal(removed.form.logoPreview,'');
      assert.deepEqual(removed.form.galleryPreviews,[]);
      passed('Retry after rollback succeeds and explicit removals persist');
    });

    await group('lifecycle and legacy migration', async()=>{
      const d=draft('Discard');
      const a=await create(d);
      check(await deleteDraft(a.id,{clientDraftId:d.clientDraftId,baseRevision:0}),409);
      assert.equal((await current(a.id)).revision,a.revision);
      const discard=check(await deleteDraft(a.id,{clientDraftId:d.clientDraftId,baseRevision:a.revision}));
      assert(discard.discarded);
      assert.equal(await status(a.id),'trash');
      const countAfter=await listingCount();
      check(await call({token,data:d}),409);
      check(await call({token,data:update(d,a)}),409);
      check(await resume(a.id),[404,409]);
      assert.equal(await listingCount(),countAfter);
      await run(php,'wp_delete_post('+a.id+',true);');
      check(await call({token,data:d}),409);
      assert.equal(await listingCount(),countAfter-1);
      passed('Stale delete is rejected, and committed discard survives even trash removal');
      const key=uuid();
      const old=await legacy(key);
      const unversioned={listingId:old,clientDraftId:key,form:form('Do not overwrite')};
      check(await call({token,data:unversioned}),[400,409,428]);
      const migrated=await current(old);
      assert.equal(migrated.form.businessName,'Legacy');
      assert.equal(migrated.form.phone,'1234');
      assert.equal(migrated.clientDraftId,key);
      assert.equal(migrated.revision,1);
      assert.equal((await current(old)).revision,1);
      const updated=await create({...unversioned,operationId:uuid(),baseRevision:1,form:form('Recovered')});
      assert.equal(updated.revision,2);
      passed('Unversioned clients cannot overwrite legacy drafts and owners can resume and save after migration');
      const noKey=await legacy('');
      const autoKey=await current(noKey);
      assert(autoKey.clientDraftId);
      assert.equal((await current(noKey)).clientDraftId,autoKey.clientDraftId);
      passed('Historical drafts without a client identifier receive one stable identity');
      const duplicate=uuid();
      const first=await legacy(duplicate,'First copy');
      const secondId=await legacy(duplicate,'Second copy');
      const before=[await state(first),await state(secondId)];
      assert.equal(check(await lookup(duplicate),409).code,'c767_duplicate_draft');
      check(await call({token,data:{...draft('Duplicate'),clientDraftId:duplicate}}),409);
      check(await resume(first),409);
      assert.deepEqual([await state(first),await state(secondId)],before);
      passed('Ambiguous legacy duplicates remain intact and require explicit review');
    });
    await group('dashboard, unpublished listing and media privacy',async()=>{
      const slug='private-listing-canary';
      const d=draft(slug);
      const item=await create(d);
      const id=item.id;
      const read=(path,data={},access)=>call({token:access,path,method:'GET',data});
      // Older installs may have already created a slug and an inherited
      // attachment. Exercise collection and single-item paths, including embed.
      await run(php,"wp_update_post(['ID'=>"+id+",'post_name'=>'"+slug+"']);");
      const attachment=await query(`wp_insert_attachment([
        'post_title'=>'private-photo-canary','post_status'=>'inherit',
        'post_mime_type'=>'image/png','post_parent'=>${id}
      ],false,${id})`);
      assert.ok(attachment>0);
      const mine=await read('/mine',{},token);
      noStore(mine);
      const entries=check(mine).filter(x=>x.clientDraftId===d.clientDraftId);
      assert.equal(entries.length,1);
      assert.equal(entries[0].id,id);
      assert.equal(entries[0].draftStage,'details');
      assert.equal(entries[0].draftStep,2);
      assert.equal(entries[0].viewUrl,null);
      const theirs=await read('/mine',{author:owner},other);
      noStore(theirs);
      assert(!check(theirs).some(x=>x.id===id || x.clientDraftId===d.clientDraftId));
      check(await read('/mine'),[401,403]);
      passed('The owner dashboard shows one private entry with step and identity, and other accounts cannot list it');
      const stable=await state(id);
      for(const path of ['/'+id+'/media','/'+id+'/booking']){
        for(const access of [undefined,other]){
          const denied=await read(path,{},access);
          check(denied,[401,403,404]);
          noStore(denied);
          noCurrent(denied);
        }
        const ownerReply=await read(path,{},token);
        check(ownerReply);
        noStore(ownerReply);
        check(await call({token,path,data:{removeCover:true,enabled:false}}),409);
      }
      check(await call({token,path:'/'+id+'/tier',data:{tier:'classified'}}),409);
      assert.deepEqual(await state(id),stable);
      passed('Alternate media, booking and tier routes cannot expose private state or bypass draft synchronization');
      for(const context of ['view','embed']){
        check(await read('/wp/v2/listing/'+id,{context}),[401,403,404]);
        check(await read('/wp/v2/media/'+attachment,{context}),[401,403,404]);
      }
      const empty=async(path,params)=>assert.deepEqual(check(await read(path,params)),[]);
      await empty('/wp/v2/listing',{include:id,_embed:1});
      await empty('/wp/v2/listing',{slug});
      await empty('/wp/v2/search',{search:slug,subtype:'listing'});
      await empty('/wp/v2/media',{include:attachment});
      await empty('/wp/v2/media',{parent:id});
      await empty('/wp/v2/media',{search:'private-photo-canary'});
      await empty('/wp/v2/search',{search:'private-photo-canary'});
      passed('WordPress collections, searches, individual and embed endpoints hide unpublished content and legacy attachments');
      const status=check(await read('/connect767/v1/network/status',{ids:id}));
      assert(!Object.hasOwn(status.profiles,String(id)));
      check(await read('/connect767/v1/network/list',{profileId:id,kind:'followers'}),[403,404]);
      check(await read('/connect767/v1/storefronts/'+slug+'/reviews'),404);
      check(await call({path:'/'+slug+'/bookings'}),404);
      check(await call({path:'/'+slug+'/reviews'}),404);
      passed('Network, storefront, review and booking discovery cannot resolve an unpublished listing by slug or ID');
    });
    const session={enabled:true,bookingType:'consultation',bookingPriceUnit:'free',bookingDurationMinutes:30,bookingMaxDurationMinutes:60};
    const baseParams=(d,rev)=>({clientDraftId:d.clientDraftId,baseRevision:rev.revision});
    const booking=(id,data)=>call({token,path:'/'+id+'/booking',data});
    await group('finalization, booking and published edit',async()=>{
      const d=draft('Consultation');
      d.form.sellProducts=true;
      const a=await create({...d,form:{...d.form,description:shortDescription}});
      assert.equal(a.form.description,shortDescription);
      const before=await state(a.id);
      const short=final(d,a,session);
      short.data.description=shortDescription;
      assert.equal(check(await call(short),400).code,'c767_description_requires_sentences');
      assert.deepEqual(await state(a.id),before);
      passed('An incomplete description can be autosaved but cannot finalize a listing');
      check(await call({token,path:'/'+a.id,data:form('Ordinary edit')}),409);
      check(await booking(a.id,{...session,completeDraft:'1'}),409);
      check(await call(final(d,a,{...session,bookingDurationMinutes:1})),400);
      assert.deepEqual(await state(a.id),before);
      passed('Invalid final booking settings roll back the transaction and ordinary edits cannot bypass the revision');
      const request=final(d,a,session);
      const result=check(await call(request));
      assert.equal(result.id,a.id);
      assert.equal(result.revision,a.revision+1);
      assert.equal(result.status,'publish');
      assert.equal(await status(a.id),'publish');
      assert.equal(await meta(a.id,'sell_products'),'1');
      assert.equal(await meta(a.id,'booking_enabled'),'1');
      assert.equal(await meta(a.id,'booking_type'),'consultation');
      assert.equal(await meta(a.id,'booking_duration_minutes'),'30');
      assert.equal(await meta(a.id,'_c767_listing_draft_form'),'');
      passed('Free submission publishes the original record once with consultation and storefront enabled');
      const completed=await state(a.id);
      const count=await listingCount();
      check(await call(request),409);
      check(await call({token,data:d}),409);
      check(await call({token,data:update(d,result,{tier:'classified'})}),409);
      check(await deleteDraft(a.id,baseParams(d,result)),409);
      check(await booking(a.id,{...session,...baseParams(d,result),completeDraft:'1'}),409);
      assert.deepEqual(await state(a.id),completed);
      assert.equal(await listingCount(),count);
      passed('Completed listings cannot be reopened, discarded, submitted twice, or recreated by a delayed request');
      check(await call({token,path:'/'+a.id,data:{...form('Revised name'),description:shortDescription,tier:'classified',sellProducts:true}}));
      assert.equal(await query("get_the_title("+a.id+")"),'Revised name');
      assert.equal(await query("get_post_field('post_content',"+a.id+")"),shortDescription);
      assert.equal(await meta(a.id,'tier'),'Free');
      assert.equal(await status(a.id),'publish');
      passed('Ordinary editing still works on published listings without changing tier or status');
    });
    await group('classified payment stage',async()=>{
      const d=draft('Paid plan','classified');
      const a=await create(d);
      const finish=check(await call(final(d,a)));
      assert.equal(await status(a.id),'draft');
      assert.equal(await meta(a.id,'payment_status'),'unpaid');
      assert.equal(await meta(a.id,'tier'),'Classified');
      const resumed=await current(a.id);
      assert.equal(resumed.stage,'payment');
      const before=await state(a.id);
      check(await call({token,data:update(d,finish,{tier:'free'})}),409);
      check(await call(final(d,finish)),409);
      check(await deleteDraft(a.id,baseParams(d,finish)),409);
      check(await call({token,path:'/'+a.id,data:form('Edit')}),409);
      check(await booking(a.id,{...session,completeDraft:'1',...baseParams(d,finish)}),409);
      assert.deepEqual(await state(a.id),before);
      passed('Classified payment remains resumable and protected from stale save, deletion, booking, edit or resubmission');
    });
    await group('protected metadata', async()=>{
      const d=draft('Protected');
      const a=await create(d);
      await run(php,"update_post_meta("+a.id+",'payment_status','paid');update_post_meta("+a.id+",'tier','Classified');");
      const before=await state(a.id);
      check(await call({token,data:update(d,a)}),409);
      check(await call(final(d,a)),409);
      assert.deepEqual(await state(a.id),before);
      passed('Paid metadata blocks a late autosave even if the WordPress status is draft');
    });
    await group('two-stage contact and booking',async()=>{
      const d=draft('Contact');
      const a=await create(d);
      const request=final(d,a);
      delete request.data.bookingSettings;
      const committed=check(await call(request));
      const resumed=await current(a.id);
      assert.equal(resumed.stage,'contact');
      assert.equal(committed.revision,resumed.revision);
      const before=await state(a.id);
      check(await call({token,data:update(d,resumed)}),409);
      check(await call(final(d,resumed)),409);
      check(await booking(a.id,{...session,completeDraft:'1',...baseParams(d,a)}),409);
      assert.deepEqual(await state(a.id),before);
      check(await booking(a.id,{...session,completeDraft:'1',...baseParams(d,resumed)}));
      assert.equal(await status(a.id),'publish');
      passed('Booking can resume a committed details step without allowing details to be modified again');
    });
    await group('registration',async()=>{
      const start=await listingCount();
      const userCount=()=>query(`(int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->users}")`);
      const usersBefore=await userCount();
      const d=draft('Guest registration');
      const data={...d.form,clientDraftId:d.clientDraftId,baseRevision:0,media:{logo:'keep',coverPhoto:'replace'},
        registrationName:'Morgan Example',registrationEmail:'guest@draft.test',
        registrationPassword:uuid(),registrationAgreed:'1',bookingSettings:JSON.stringify({enabled:false,bookingType:'appointment'})};
      const request={path:'/register',data,guestCover:true};
      check(await call({...request,data:{...data,registrationAgreed:'0'}}),400);
      check(await call({...request,data:{...data,clientDraftId:[]}}),400);
      assert.equal(await query("email_exists('guest@draft.test')"),false);
      assert.equal(await listingCount(),start);
      passed('Guest registration rejects unchecked terms and malformed identity before creating an account');
      // Keep this validation check out of the duplicate-registration client's five-attempt limit.
      const short=check(await call({...request,separateRegistration:true,data:{...data,description:shortDescription}}),400);
      assert.equal(short.code,'c767_description_requires_sentences');
      assert.equal(await userCount(),usersBefore);
      assert.equal(await listingCount(),start);
      passed('Guest registration rejects one sentence before creating a user or listing');

      const attempts=await race(request,request);
      assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
      const accepted=attempts.find(r=>r.status===200);
      const rejected=attempts.find(r=>r.status===409);
      noStore(accepted);
      noStore(rejected);
      assert(!rejected.json.token && !rejected.json.user);
      const result=check(accepted);
      assert.ok(result.token);
      const guest=await query("email_exists('guest@draft.test')");
      assert.ok(guest);
      assert.equal(await query(`(int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->users} WHERE user_email='guest@draft.test'")`),1);
      assert.equal(await status(result.id),'publish');
      assert.equal(Number(await query("get_post_field('post_author',"+result.id+")")),guest);
      assert.equal((await attachments(result.id)).length,1);
      assert.equal(await listingCount(),start+1);
      passed('Concurrent guest submissions create one account, one accepted listing and one cover attachment');

      assert.equal(await meta(result.id,'_c767_listing_client_draft_id'),d.clientDraftId);
      const row=await query(`$wpdb->get_row("SELECT * FROM {$wpdb->prefix}c767_draft_sync WHERE listing_id=${result.id}")`);
      assert.equal(row.client_id,d.clientDraftId);
      assert.equal(Number(row.owner_id),guest);
      assert.equal(row.state,'submitted');
      assert.equal(Number(row.revision),1);
      const committed=await state(result.id);
      const duplicate=check(await call(request),409);
      assert.equal(duplicate.code,'c767_email_exists');
      assert(!duplicate.token && !duplicate.user);
      check(await call({token:result.token,data:d}),409);
      check(await call({...final(d,{id:result.id,revision:1}),token:result.token}),409);
      check(await call({...final(d,{id:0,revision:0}),token:result.token,path:''}),409);
      assert.deepEqual(await state(result.id),committed);
      assert.equal(await listingCount(),start+1);
      passed('Guest retries and delayed signed-in autosaves cannot duplicate or reopen the completed listing');
    });
    await group('direct submit fallback',async()=>{
      const start=await listingCount();
      check(await call({token,path:'',data:form('Unkeyed legacy create')}),428);
      assert.equal(await listingCount(),start);
      passed('A legacy fallback without a draft identity cannot duplicate an existing submission');
      const d=draft('Fallback');
      const request={...final(d,{id:0,revision:0}),path:''};
      const result=check(await call(request),[200,201]);
      assert.equal(await status(result.id),'publish');
      check(await call(request),409);
      check(await call({token,data:d}),409);
      assert.equal(await listingCount(),start+1);
      passed('A keyed fallback submission cannot duplicate a delayed creation or its own retry');
    });
    await group('finalization race',async()=>{
      const start=await listingCount();
      const d=draft('Race');
      const a=await create(d);
      const auto=update(d,a,{businessName:'Newer details'});
      const [result,save]=await race(final(d,a),{token,data:auto});
      assert.deepEqual([result.status,save.status].sort(),[200,409]);
      if(save.status===200){
        assert.equal(result.json.data.current.form.businessName,auto.form.businessName);
        const refreshed=await current(a.id);
        assert.equal(refreshed.form.businessName,auto.form.businessName);
        check(await call(final(auto,refreshed)));
      }
      assert.equal(await status(a.id),'publish');
      assert.equal(await listingCount(),start+1);
      assert.equal(await query('get_the_title('+a.id+')'),save.status===200 ? auto.form.businessName:d.form.businessName);
      passed('Racing final submit and autosave have one winner and one correct published record after review');
    });

    if(failed) throw new Error(failed+' group(s) failed, '+count+' checks passed');
    console.log(count+' integration checks passed.');
  } catch(e) {
    console.error(e);
    exitCode=1;
  } finally {
    clearTimeout(timed);
    if(peer && peer.connected) {
      const exited=once(peer,'exit');
      peer.send('close');
      await exited;
    }
    php?.exit();
    await rm(temp,{recursive:true,force:true});
  }
  process.exit(exitCode);
}
