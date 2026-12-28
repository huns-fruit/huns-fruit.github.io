// node tools/test-private-blocks.mjs — 파일 읽기와 격리된 JS만 사용한다. PostgreSQL 실행은 별도.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const read = file => fs.readFileSync(file,'utf8').replaceAll('\r','');
const core = read('js/core.js'), shop = read('js/shop.js'), admin = read('js/admin.js');
const schema = read('supabase/schema-20261213.sql');
const sqlA = read('supabase/migrations/20261225140000_retail_private_blocks_a.sql');
const sqlB = read('supabase/migrations/20261225150000_retail_private_blocks_b.sql');
const parcel = read('supabase/migrations/20261220012628_parcel_multi_box.sql');
function segment(code,start,end){
  const i=code.indexOf(start), j=code.indexOf(end,i+start.length);
  assert.ok(i>=0 && j>i,'시험 대상 구간 누락');
  return code.slice(i,j);
}
const pay = segment(shop,'async function pay(){','\n}\n')+'\n}';
const manager = segment(admin,'var customerBlocks =','function renderOrders(){');
const seed='00000000001', old='00000000002', security='00000000003', normal='00000000004';
const fresh='00000000005', late='00000000006';
const fakeKey = value => createHash('sha256').update('fixture-only/'+value).digest('hex');
const fakeRow = phone => ({h:fakeKey(phone),label:'가상손님',at:Date.now()});
const legacy = list => ({items:{fruit:{stock:2},_blocked_phones:{list}},updatedAt:1});
const noop=()=>{}, off=()=>false;

for(const f of fs.readdirSync('js').filter(f=>/\.(m?js)$/.test(f))){
  const s=read('js/'+f);
  assert.ok(!/BLOCKED_PHONES|BLOCK_SALT|BLOCK_ITEM_KEY|phoneHash|blockedEntry|blockedList|maintCheck|showBlockedNotice|huns-retail-block-v1/.test(s), f);
  if(f!=='admin.js') assert.ok(!/retail_customer_blocks|sec_phone_blocked|sec_phone_hash/.test(s), f);
}
// 같은 JS 파일은 화면마다 동일한 버전을 불러야 한다. 배포 날짜를 시험에 고정하지 않는다.
const versions=new Map();
for(const f of ['index.html','admin.html','claim-account.html','parcel-admin.html','parcel.html']){
  const html=read(f);
  const expected=['core'];
  if(f==='index.html')expected.push('shop');
  if(f==='admin.html')expected.push('admin');
  if(['index.html','admin.html','parcel.html'].includes(f))expected.push('order-source');
  for(const script of expected){
    const refs=[...html.matchAll(new RegExp('src=["\\x27]/?js/'+script+'\\.js([^"\\x27]*)["\\x27]','g'))];
    assert.equal(refs.length,1,f+' · '+script);
    const version=refs[0][1];
    assert.match(version,/^\?v=\d{8}-[\w.-]+$/,f+' · '+script);
    if(versions.has(script))assert.equal(version,versions.get(script),f+' · '+script+' 버전 불일치');
    versions.set(script,version);
  }
}
for(const sql of [schema,read('db/security/001_order_security.sql'),sqlA,sqlB]){
  assert.ok(!/if\s+h\s*=\s*'[0-9a-f]{64}'/i.test(sql),'기본값 직접 기재');
}
for(const entry of ['place_order','place_business_order','sec_orders_legacy_insert']){
  const fn=segment(schema,'CREATE OR REPLACE FUNCTION "public"."'+entry+'"','ALTER FUNCTION');
  assert.match(fn,/sec_phone_blocked\(v_phone\)/);
}
for(const sql of [sqlA,sqlB]){
  assert.match(sql,/begin;[\s\S]+lock table public\.app_state[\s\S]+commit;/i);
  assert.match(sql,/revoke all on function public\.sec_phone_blocked\(text\)[\s\S]+?from public, anon, authenticated;/);
  assert.match(sql,/before insert or update on public\.app_state/i);
}
assert.match(sqlA,/customer_phone_blocks enable row level security/);
assert.match(sqlA,/revoke all on retail_private\.customer_phone_blocks from public, anon, authenticated/);
assert.match(sqlA,/select prosrc into strict src[\s\S]*n <> 1 or seed is null/);
const changes=segment(sqlA,'create function public.retail_customer_blocks','-- 카드 준비');
assert.match(changes,/public\.sec_require_admin\(\)[\s\S]+where id=p_id and not fixed/);
assert.ok(!changes.includes("'h',"));
const prepare=segment(sqlA,'create function public.retail_card_prepare','end $$;');
const limits=segment(prepare,'if amount <>','if public.sec_phone_blocked(digits)');
assert.match(prepare,/retail_private\.line_price[\s\S]+if amount <>/);
assert.doesNotMatch(prepare,/'shared'|>=\s*120\b/);
assert.match(limits,/v_phone_key := public\.sec_phone_hash\(digits\)/);
assert.deepEqual(limits.match(/pg_advisory_xact_lock[^;]+/g),[
  "pg_advisory_xact_lock(hashtext('retail-card-prepare:phone'), hashtext(v_phone_key))",
  "pg_advisory_xact_lock(hashtext('retail-card-prepare:ip'), hashtext(client_ip))"
]);
assert.match(limits,/if client_ip is not null then\s+v_ip_key := hashtextextended\(client_ip,0\);\s+perform pg_advisory_xact_lock[^;]+;\s+end if;/);
assert.match(limits,/cutoff := clock_timestamp\(\) - interval '10 minutes'/);
assert.match(limits,/where phone_key = v_phone_key and at_time > cutoff\) >= 10\b/);
assert.match(limits,/v_ip_key is not null and [\s\S]+where ip_key = v_ip_key and at_time > cutoff\) >= 30\b/);
assert.match(limits,/return '\{"ready":false,"retry":true\}'::jsonb/);
assert.match(limits,/card_prepare_attempts\(phone_key, ip_key\) values\(v_phone_key, v_ip_key\)/);
assert.match(sqlB,/matched_count <> source_count[\s\S]+raise exception[\s\S]+doc #-/);
assert.doesNotMatch(segment(sqlB,'create or replace function public.sec_phone_blocked','end $$;'),/app_state|\b_blocked_phones/);
assert.match(sqlB,/accept_legacy_block[\s\S]+new\.value := new\.value #-[\s\S]+constraint retail_catalog_no_block_list/);
console.log('통과 · 파일, 캐시 버전, 주문 함수 연결과 SQL 보호 조건 정적 검사');

// 아래 모형은 SQL 실행이나 DB 권한 검증을 대신하지 않는다.
function fixture(){
  let phase=0, catalog=legacy([fakeRow(old)]), next=1;
  const rows=new Map();
  function put(row,fixed=false){
    if(!rows.has(row.h)) rows.set(row.h,{...row,id:String(next++),fixed});
  }
  function blocked(phone){
    const h=fakeKey(phone);
    return phone===security || rows.has(h) || (!phase && phone===seed)
      || (phase<2 && catalog.items._blocked_phones.list.some(r=>r.h===h));
  }
  return {
    blocked,
    catalog:()=>structuredClone(catalog),
    A(){
      put({h:fakeKey(seed)},true);
      catalog.items._blocked_phones.list.forEach(row=>put(row));
      phase=1;
    },
    B(source=catalog.items._blocked_phones.list){
      if(source.length!==catalog.items._blocked_phones.list.length ||
         !source.every(r=>rows.has(r.h))) throw Error('누락');
      delete catalog.items._blocked_phones;
      phase=2;
    },
    legacyWrite(role,entry){
      if(role!=='admin'||Math.abs(entry.at-Date.now())>300000) throw Error('거절');
      put(entry);
    },
    rpc(role,p){
      if(role!=='admin') throw Error('권한 없음');
      if(p.p_action==='block') put({...fakeRow(p.p_phone),label:p.p_label});
      if(p.p_action==='release'){
        const entry=[...rows.values()].find(r=>r.id===p.p_id&&!r.fixed);
        if(!entry) throw Error('해제 불가');
        rows.delete(entry.h);
        const list=catalog.items._blocked_phones;
        if(list) list.list=list.list.filter(r=>r.h!==entry.h);
      }
      return [...rows.values()].map(({h,...r})=>({...r,phone:p.p_phones?.find(v=>fakeKey(v)===h)}));
    }
  };
}
function page(db){
  const store=new Map([['hoonie_retail_catalog_v1',JSON.stringify(legacy([fakeRow(old)]))],['hoonie_retail_view_v1','obsolete']]);
  const box=vm.createContext({
    setTimeout,clearTimeout,AbortController,location:{protocol:'https:'},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    store,confirm:()=>true,
    fetch:async(url,opt)=>{
      if(!url.includes('/app_state?')||opt.method) throw Error('예상 밖 요청');
      return Response.json([{value:db.catalog()}]);
    }
  });
  vm.runInContext('var window=globalThis;\n'+core,box);
  return box;
}
const db=fixture();
function assertOrders(){
  for(const phone of [old,seed,security]) assert.equal(db.blocked(phone),true);
  assert.equal(db.blocked(normal),false);
}
assertOrders();
db.A();
assertOrders();
const cache=page(db);
assert.ok(!cache.store.has('hoonie_retail_view_v1'));
assert.equal(cache.coreCachedCatalog().items.fruit.stock,2);
assert.ok(!cache.store.get(cache.CATALOG_KEY).includes('_blocked_phones'));
assert.ok(!('_blocked_phones' in (await cache.corePullCatalogValue()).items));
for(const role of ['anon','staff','customer']){
  for(const p of [{},{p_action:'block',p_phone:normal},{p_action:'release',p_id:'1'}]){
    assert.throws(()=>db.rpc(role,p),/권한 없음/);
  }
}
db.legacyWrite('admin',fakeRow(fresh));
assert.throws(()=>db.B([]),/누락/);
assert.throws(()=>db.B([fakeRow(normal)]),/누락/);
assertOrders();
db.B();
assertOrders();
assert.ok(db.blocked(fresh));
db.legacyWrite('admin',fakeRow(late));
assert.ok(db.blocked(late));
assert.throws(()=>db.legacyWrite('staff',fakeRow(normal)));
assert.throws(()=>db.legacyWrite('admin',{...fakeRow(normal),at:1}));
assert.ok(!('_blocked_phones' in db.catalog().items));
console.log('통과 · 모형으로 A 전·후와 B 후, 권한 거절, 구버전 추가, 실제 JS 캐시 정리');

const ui=page(db), box={};
let writes=0;
Object.assign(ui,{ROLE:'staff',state:{tab:'orders',claims:[]},todayOrders:()=>[{phone:normal},{phone:old}],
  $:()=>box,dayTag:()=>'',renderOrders:()=>ui.renderBlockedBox(),toast:noop,
  sbRpc:async(name,p)=>{
    writes++;
    assert.equal(name,'retail_customer_blocks');
    return db.rpc(ui.ROLE,p);
  }});
vm.runInContext(manager,ui);
await ui.loadCustomerBlocks();
assert.equal(writes,0);
assert.equal(ui.custBlockHtml('가상손님',normal),'');
ui.ROLE='admin';
await ui.loadCustomerBlocks();
assert.match(ui.custBlockHtml('가상손님',old),/해제/);
assert.ok(!JSON.stringify(ui.customerBlocks.rows).includes(fakeKey(old)));
await ui.toggleCustBlock('가상손님',normal);
assert.ok(db.blocked(normal));
assert.match(ui.custBlockHtml('가상손님',normal),/해제/);
await ui.toggleCustBlock('가상손님',normal);
assert.ok(!db.blocked(normal));
await ui.releaseCustomerBlock(ui.customerBlocks.rows.find(x=>x.fixed).id);
assert.ok(db.blocked(seed));
ui.ROLE='staff';
ui.renderBlockedBox();
assert.equal(box.hidden,true);
assert.equal(box.innerHTML,'');
assert.equal(ui.custBlockHtml('가상손님',old),'');
ui.ROLE='admin';
ui.sbRpc=async()=>{throw Error('미확인');};
await ui.toggleCustBlock('가상손님',normal);
assert.match(box.innerHTML,/다시 확인/);
assert.ok(!db.blocked(normal));
console.log('통과 · 관리자 JS와 가짜 RPC로 차단·해제, 기본 건 보호, 직원 비표시와 통신 오류');


// 실제 pay → pushOrder/카드 준비 호출을 가짜 응답만으로 검사한다.
async function checkout(phone,method,scenario='ok'){
  const v=page(db), log=[], alerts=[], biz=method==='biz';
  const form={phone,name:'가상손님',addr:'가상주소',agree:true,pay:method==='card'?'card':'bank'};
  const button={};
  const price=()=>30000;
  Object.assign(v,{
    state:{cart:[{pid:'fruit',oi:0,qty:1}],mode:biz?'delivery':'pickup',zone:'test',form,orders:[],view:'checkout'},
    $:id=>id==='#ckAddr'?null:button,toast:m=>alerts.push(m),alert:m=>alerts.push(m),
    STORE:{addr:'가상점',tel:'테스트'},PAY_ONLY:'bank',STRAWBERRY_BOX:'dummy',checkingStock:false,sendingOrder:false,
    failedOrder:null,CARD_PAYMENT_ENABLED:true,tossWindow:null,tossFailMsg:noop,tossOrderName:()=>'시험상품',
    PurchaseWait:{waiting:off,linked:off,orderFields:async()=>({}),clearOrder:noop},
    Business:{token:()=>biz?'fake':null,refresh:async()=>{}},businessCheckout:()=>biz,
    deliveryPaused:off,weekendDeliveryOff:off,orderPaused:off,syncHeungeopZone:off,cartHasSameDayItem:off,
    cartStockIssue:off,pickupOnlyIssue:off,meetMin:()=>true,qtyOf:()=>0,curSlot:()=>({date:'2099-12-25',key:'fake'}),
    catalogDoc:v.coreCachedCatalog,writeCatalogDoc:noop,updatePayBtn:noop,selectedDeliveryFreshness:off,blockReason:off,
    linePrice:price,subtotal:price,payable:price,optOf:off,byId:id=>({id}),pickupDealOf:()=>null,
    receiptLabel:()=>'',stockOf:()=>null,rememberMyOrder:noop,saveOrders:noop,saveRecent:noop,decStock:noop,
    showDone:()=>log.push('done'),tossPay:async()=>log.push('window')
  });
  const get=v.fetch;
  v.fetch=async(url,opt)=>{
    if(!opt.method) return get(url,opt);
    const rpc=url.split('/').at(-1);
    log.push(rpc);
    const {p_order:o}=JSON.parse(opt.body);
    assert.equal(o.phone,phone);
    assert.equal(o.items.length,1);
    if(rpc==='retail_card_prepare'){
      assert.ok(!('gate' in o));
      assert.equal(o.pay,'카드(토스페이먼츠)');
      if(scenario==='offline') throw Error('offline');
      if(scenario==='changed') form.phone=old;
      if(scenario==='wrong') return Response.json({ready:true,no:'different'});
      if(scenario==='invalid') return Response.json({});
      if(scenario==='retry') return Response.json({ready:false,retry:true});
      return Response.json(db.blocked(phone)?{ready:false}:{ready:true,no:o.no});
    }
    assert.equal(rpc,biz?'place_business_order':'place_order');
    if(biz) assert.equal(opt.headers.Authorization,'Bearer fake');
    return Response.json(db.blocked(phone)?{ok:false,code:'blocked_phone',msg:'접수 불가'}:
      {ok:true,code:'ok',no:o.no,notified:true});
  };
  vm.runInContext(pay,v);
  await v.pay();
  assert.equal(v.checkingStock,false);
  if(scenario==='retry') assert.deepEqual(alerts,['잠시 뒤 다시 시도하거나 무통장입금을 이용해 주세요.']);
  if(method==='card' && (db.blocked(phone)||scenario==='invalid'||scenario==='wrong'))
    assert.deepEqual(alerts,['카드 주문을 진행할 수 없어요. 주문 내용을 확인하거나 가게로 문의해 주세요.']);
  if(method!=='card' && db.blocked(phone)) assert.deepEqual(alerts,['접수 불가']);
  if(!log.includes('window')&&!log.includes('done')) assert.ok(alerts.length);
  return log;
}
for(const [path,rpc] of [['bank','place_order'],['biz','place_business_order']]){
  assert.deepEqual(await checkout(old,path),[rpc]);
  assert.deepEqual(await checkout(normal,path),[rpc,'done']);
}
for(const p of [old,seed,security,late]) assert.deepEqual(await checkout(p,'card'),['retail_card_prepare']);
for(const s of ['retry','offline','changed','wrong','invalid']) assert.deepEqual(await checkout(normal,'card',s),['retail_card_prepare']);
assert.deepEqual(await checkout(normal,'card'),['retail_card_prepare','window']);
console.log('통과 · 실제 주문 JS와 가짜 서버로 무통장·사업자·카드, 횟수 초과 안내와 일반 거절 구분, 결제창 전 응답 오류');

assert.match(parcel,/retail_parcel_checkout_v6[\s\S]+hoonie_parcel_private\.pay_boxes7/);
assert.match(parcel,/pay_boxes7[\s\S]+hoonie_parcel_private\.order_boxes7/);
assert.ok(!/sec_phone_blocked|_blocked_phones/.test(parcel));
const boxes=[];
const parcelPage=vm.createContext({window:{},location:{search:''},URLSearchParams,clearTimeout,
  document:{getElementById:()=>({}),addEventListener:noop},MutationObserver:class{observe(){}},
  sbRpc:async(name,{op,x})=>{
    assert.equal(name,'retail_parcel_checkout_v6');
    if(op==='visit') return {sid:'test'};
    assert.equal(op,'submit');
    boxes.push(x.p.p_card);
    return {ok:true,card:x.p.p_card};
  }});
vm.runInContext(read('js/parcel-checkout.js'),parcelPage);
for(const card of [false,true]){
  const res=await parcelPage.window.ParcelCheckout.submit({p_phone:normal,p_card:card});
  assert.equal(res.card,card);
}
assert.deepEqual(boxes,[false,true]);
console.log('통과 · 택배 별도 접수 JS와 가짜 서버로 무통장·카드 분기 확인');
console.log('PostgreSQL과 실제 결제·주문은 실행하지 않음');
