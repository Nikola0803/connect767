// Run with the same local Playground directory as test-listing-mail.mjs plus WooCommerce.
import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { pathToFileURL } from 'node:url';
const lab=resolve(process.env.C767_PLAYGROUND_DIR || '../wordpress-recovery-lab');
const mod=name=>import(pathToFileURL(join(lab,'node_modules',name,'index.js')).href);
const {loadNodeRuntime}=await mod('@php-wasm/node');
const {bootWordPressAndRequestHandler}=await mod('@wp-playground/wordpress');
const zip=async path=>new File([await readFile(join(lab,path))],path.split('/').pop());
const site=await bootWordPressAndRequestHandler({
  createPhpRuntime:()=>loadNodeRuntime('8.3',{emscriptenOptions:{processId:1}}),
  maxPhpInstances:1,phpVersion:'8.3',siteUrl:'http://payments.test',
  wordPressZip:await zip('wordpress.zip'),
  sqliteIntegrationPluginZip:await zip('node_modules/@wp-playground/cli/sqlite-database-integration.zip'),
  wordpressInstallMode:'download-and-install',
  constants:{FS_METHOD:'direct',DISABLE_WP_CRON:true,WP_HTTP_BLOCK_EXTERNAL:true,WP_ENVIRONMENT_TYPE:'local',WP_DEBUG:true,WP_DEBUG_DISPLAY:false,WP_DEBUG_LOG:true}
});
const php=await site.getPrimaryPhp();
async function run(body) {
  const result=await php.run({code:"<?php require '/wordpress/wp-load.php';add_filter('pre_wp_mail','__return_true');wp_set_current_user(1);"+body});
  if(result.exitCode || result.text.includes('critical error')){
    if(php.fileExists('/wordpress/wp-content/debug.log'))console.log(php.readFileAsText('/wordpress/wp-content/debug.log').slice(-1100));
    throw Error(result.errors+result.text.slice(-350));
  }
  return result.text;
}
for(const [file,path] of [[join(lab,'woocommerce-release-test.zip'),'woocommerce/woocommerce.php'],['connect767-cms.zip','connect767-cms/connect767-cms.php']]){
  php.writeFile('/tmp/plugin.zip',await readFile(file));
  await run(`
    require_once ABSPATH.'wp-admin/includes/admin.php';
    require_once ABSPATH.'wp-admin/includes/class-wp-upgrader.php';
    $upgrader=new Plugin_Upgrader(new Automatic_Upgrader_Skin());
    $result=$upgrader->install('/tmp/plugin.zip');
    if($result!==true)throw new Exception($result->get_error_message());
    $e=activate_plugin('${path}');
    if(is_wp_error($e))throw new Exception($e->get_error_message());
  `);
}
await run(`
wp_get_current_user()->add_cap('manage_woocommerce');
function fixture($type,$title,$meta) {
    return wp_insert_post(['post_type'=>$type,'post_title'=>$title,'post_status'=>'publish','meta_input'=>$meta],true);
}
$year=wp_date('Y');
function when_paid($day){return strtotime(wp_date('Y').'-12-'.$day.' UTC');}
fixture('listing','Roseau Clay Studio',['tier'=>'Classified','payment_status'=>'paid','_c767_classified_terms'=>[
    'payments'=>['a'=>['confirmed'=>when_paid('29 16:42'),'amount_usd_cents'=>4000,'transaction_id'=>'8A27EXAMPLE033','provider'=>'paypal'],
    'b'=>['confirmed'=>when_paid('29 16:42')-YEAR_IN_SECONDS,'amount_usd_cents'=>4000,'transaction_id'=>'previous','provider'=>'paypal']]]]);
fixture('listing','Manual grant',['tier'=>'Classified','payment_status'=>'paid']);
fixture('listing','Island Design Co.',['tier'=>'Classified','payment_status'=>'paid','_c767_classified_terms'=>[
    'payments'=>['c'=>['confirmed'=>when_paid('24 12:30'),'amount_usd_cents'=>4000,'transaction_id'=>'pi_sample_042','provider'=>'stripe']]]]);
fixture('booking','Private name',['payment_status'=>'paid','amount_cents'=>18000,'platform_fee_amount_cents'=>1800,
    'payment_reference'=>'pi_sample_287','stripe_payment_intent'=>'pi_sample_287','_c767_booking_paid_at'=>when_paid('28 09:35')]);
fixture('vendor_order','Private order',['status'=>'paid','amount_cents'=>24000,'platform_fee_amount_cents'=>2400,
    'paypal_order_id'=>'9C54EXAMPLE100','paid_at'=>$year.'-12-27 14:02:00']);
function purchase($day,$cost,$uniform,$ref,$refund=0,$pending=false) {
    $o=wc_create_order();
    $o->set_currency('USD');
    $o->set_date_created(when_paid($day));
    if ($uniform) $o->update_meta_data('_c767_uniform_order','1');
    if (!$pending) {
        $o->set_transaction_id($ref);
        $o->set_status('processing');
        $o->set_date_paid(when_paid($day));
    }
    $o->update_meta_data(str_starts_with($ref,'pi_')?'_c767_stripe_payment_intent':'_c767_paypal_order_id',$ref);
    $o->set_total($cost);
    $o->save();
    if($refund){
        $r=wc_create_refund(['amount'=>$refund,'order_id'=>$o->get_id(),'refund_payment'=>false]);
        if(is_wp_error($r)) throw new Exception($r->get_error_message());
        $o=wc_get_order($o->get_id());$o->set_total($cost);$o->save();
    }
}
purchase('29 13:18',1260,true,'pi_sample_391');
purchase('28 15:20',89.50,false,'5M71EXAMPLE092');
purchase('26 17:40',95,false,'pi_sample_125',15);
purchase('25 12:00',375,true,'pi_sample_093',0,true);
purchase('20 12:00',120,false,'pi_sample_014');
purchase('01 12:00',220,true,'pi_sample_011');
`);
const render=async params=>run(`
require_once ABSPATH.'wp-admin/includes/admin.php';
$_GET=json_decode('${JSON.stringify(params)}',true);
C767_Payments_Dashboard::render();
`);
const html=await render({mo:'12'});
if(process.env.PAYMENT_PREVIEW)await writeFile(join(process.env.PAYMENT_PREVIEW,'report.html'),html);
if(process.env.PAYMENT_PREVIEW) {
 for(const path of ['wp-includes/css/dashicons.min.css','wp-admin/css/common.min.css','wp-admin/css/forms.min.css','wp-admin/css/buttons.min.css','wp-admin/css/admin-menu.min.css']){
  if(php.fileExists('/wordpress/'+path))await writeFile(join(process.env.PAYMENT_PREVIEW,path.split('/').pop()),php.readFileAsText('/wordpress/'+path));
 }
}
console.log(html.replace(/<form[^]*?<\/form>/,'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,170));
assert.ok(html.includes('$1,891.50') && html.includes('$2,284.50') && html.includes('$15.00'));
assert.ok(!/Manual grant|Private name|previous|Private order/.test(html));
assert.match(html,/pi_sample_391/);
assert.match(html,/Partial refund/);
assert.match(html,/Pending payment/);
assert.match(await render({mo:'1'}),/No transactions/);
const directory=await render({mo:'0',source:'directory'});
assert.ok(directory.includes('$80.00')&&!directory.includes('pi_sample_391'));
const csv=await run(`
$_GET=['source'=>'shop','mo'=>'12'];
$_REQUEST['_wpnonce']=wp_create_nonce('c767_payments_csv');
C767_Payments_Dashboard::export();
`);
assert.ok(csv.includes('pi_sample_125')&&!csv.includes('pi_sample_391')&&csv.trim().split('\n').length===4);
await run(`
$id=wp_insert_post(['post_type'=>'listing','post_title'=>'=SUM(1+1)','post_status'=>'publish']);
update_post_meta($id,'_c767_classified_terms',['payments'=>[hash('sha256','stripe:pi_historical')=>[
    'provider'=>'stripe','confirmed'=>strtotime(wp_date('Y').'-12-20 UTC')]]]);
update_post_meta($id,'_c767_stripe_payment_intent','pi_historical');
`);
const old=await render({mo:'12',source:'directory'});
assert.ok(old.includes('missing amounts') && old.includes('pi_historical') && old.includes('$80.00'));
const csvOld=await run(`
$_GET=['source'=>'directory','mo'=>'12'];
$_REQUEST['_wpnonce']=wp_create_nonce('c767_payments_csv');
C767_Payments_Dashboard::export();
`);
assert.ok(csvOld.includes("'=SUM(1+1)"));
const checks=await run(`
require_once ABSPATH.'wp-admin/includes/admin.php';
add_filter('wp_die_handler',static fn()=>static function($m){throw new Exception((string)$m);});
try { C767_Payments_Dashboard::export(); } catch(Throwable $e) { echo 'nonce rejected '; }
wp_set_current_user(0);
foreach(['render','export'] as $fn){
 try { C767_Payments_Dashboard::$fn(); } catch(Throwable $e) { echo $e->getMessage(); }
}
`);
assert.ok(checks.includes('nonce rejected Access denied.Access denied.'),checks.slice(-120));
const booking=await run(`
$id=wp_insert_post(['post_type'=>'booking','post_title'=>'Booking fixture','post_status'=>'publish','meta_input'=>['payment_status'=>'unpaid','status'=>'pending','amount_cents'=>1500]]);
$mark=new ReflectionMethod('C767_Rest_Bookings','mark_paid');
$mark->setAccessible(true);
$mark->invoke(null,$id,'pi_sample');
if(!get_post_meta($id,'_c767_booking_paid_at',true))throw new Exception('No booking time');
update_post_meta($id,'_c767_booking_paid_at',123);
$mark->invoke(null,$id,'');
echo get_post_meta($id,'_c767_booking_paid_at',true);
`);
assert.equal(booking.trim(),'123');
console.log('PASS historical record, CSV formula protection, nonce, permissions and booking replay');
console.log('PASS payment totals, refunds, pending, private fields, dates, channels and filtered CSV');
process.exit(0);
