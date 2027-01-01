import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const src = file=>readFileSync(new URL('../../js/'+file+'.js',import.meta.url),'utf8');
const block = (file,from,to) => {
  const s=src(file), a=s.indexOf(from), b=s.indexOf(to,a+1);
  assert.ok(a>=0&&b>a);
  return s.slice(a,b);
};
test('opt-in is disclosed before selection, business checkouts retain invoice flow',()=>{
  const c={state:{form:{}},businessCheckout:()=>false,esc:()=>''};
  vm.runInNewContext(block('shop','function rcptHtml(){','function curSlot('),c);
  assert.doesNotMatch(c.rcptHtml(),/ckRcptNo/);
  assert.match(c.rcptHtml(),/토스페이먼츠.*자동 발급.*data-rcpt="none" class="on"/);
  for (const type of ['income','expense']){
    c.state.form.receiptType=type;
    assert.match(c.rcptHtml(),/토스페이먼츠/);
    assert.match(c.rcptHtml(),/ckRcptNo/);
    assert.match(c.rcptHtml(),/발급·조회·취소.*신청 번호/);
    assert.doesNotMatch(c.rcptHtml(),/1월 9일/);
  }
  c.businessCheckout=()=>true;
  assert.match(c.rcptHtml(),/계산서 발행 요청/);
  assert.doesNotMatch(c.rcptHtml(),/ckRcptNo/);
});
test('admin only read, no automatic fetch on boot, no HTML from records',async()=>{
  const box={},rows={},refresh={};
  let count=0;
  const c={ROLE:'staff',money:String,$:id=>({'#bankReceiptBox':box,'#bankReceiptRefresh':refresh,'#bankReceiptRows':rows})[id],
    sbRpc:async name=>{count++;assert.equal(name,'bank_receipt_report');return {enabled:false,rows:[{oid:'<test>',state:'REVIEW',reason:'MISSING'}]}}};
  vm.runInNewContext(block('admin','function receiptReportAccess(){','function applyRole(){'),c);
  c.receiptReportAccess();assert.ok(box.hidden);box.open=true;box.ontoggle();assert.equal(count,0);
  c.ROLE='admin';c.receiptReportAccess();assert.ok(!box.hidden);assert.equal(count,0);
  box.open=true;box.ontoggle();await new Promise(setImmediate);
  assert.equal(count,1);assert.match(rows.textContent,/접수 누락/);assert.equal(rows.innerHTML,undefined);
  c.sbRpc=async()=>{throw Error('fail')};refresh.onclick();await new Promise(setImmediate);
  assert.match(rows.textContent,/조회 실패/);
});
test('manual and automatic confirmation use existing server action, rejected payment is reverted',async()=>{
  const order={no:'SAMPLE',paid:false}, calls=[];
  const noop=()=>{};
  let accept=false;
  const c={window:{},isStaff:()=>false,isoAt:()=>new Date().toISOString(),sbOn:()=>true,readOrders:()=>[order],
    writeOrders:noop,applyOrderFields:noop,toast:noop,warnOrderChange:noop,renderOrders:noop,paidInFlight:{},
    sendOrderChange:async(...args)=>{calls.push(args);return {ok:accept}}};
  vm.runInNewContext(block('admin','function isPaid(o)','window.unmarkOrderPaid ='),c);
  assert.equal(await c.setOrderPaid(order.no,true,'manual'),false);assert.equal(order.paid,false);
  accept=true;assert.equal(await c.window.markOrderPaid(order.no),true);assert.equal(order.paid,true);
  await c.window.markOrderPaid(order.no);assert.equal(calls.length,2);
  assert.equal(calls[0][1],'paid');assert.equal(calls[0][4].paidBy,'manual');assert.equal(calls[1][4].paidBy,'auto');
});
test('business number warning does not block checkout',()=>{
  const receipt={value:'000-00-000000',addEventListener:(type,callback)=>{receipt.input=callback}}, hint={};
  vm.runInNewContext(block('shop','  var receiptInput = $("#ckRcptNo")','  var ab = $("#agreeBox")'),{$:id=>id==='#ckRcptNo'?receipt:hint});
  assert.match(hint.textContent,/보류/);
  receipt.value='123-45-67890';receipt.input();assert.doesNotMatch(hint.textContent,/보류/);
});
test('deposit and receipt input without wrapper never query an empty CSS id',()=>{
 const code=block('shop','  function bindInput(id, key, wrapId){','  bindInput("ckName"');
 for (const [id,key] of [['ckDepositor','depositor'],['ckRcptNo','receiptNo']]){
   const f={},el={value:'sample',addEventListener:(type,fn)=>{el.cb=fn}};
   vm.runInNewContext(code+';bindInput(id,key,"")',{f,id,key,$:sel=>{assert.equal(sel,'#'+id);return el}});
   el.cb();assert.equal(f[key],el.value);
 }
});
