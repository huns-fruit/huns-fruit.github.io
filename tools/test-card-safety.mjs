// 카드 결제 안전 시험 — 토스·DB·알림은 모두 가짜. 실행: node tools/test-card-safety.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict'; import { stripTypeScriptTypes } from 'node:module';
const src = stripTypeScriptTypes(fs.readFileSync('supabase/functions/toss-confirm/index.ts', 'utf8').replace(/^import .*$/m, ''));
const NO = 'HN20261224-000001', order = { no: NO, total: 30000, items: [{ pid: 'a', qty: 1, price: 30000, sum: 30000 }], mode: 'pickup', phone: '010-0000-0000' };
async function server({ confirm = [200, { method: '카드' }], cancel = [200, {}], place = { data: { ok: true } }, saved = null }) {
  const log = { confirm: 0, cancel: 0, place: 0, alerts: [] }; let handler;
  const rows = () => ({ data: saved && log.place ? { id: NO, data: { pg: { paymentKey: saved } } } : null });
  const client = { from: () => { const q = { select: () => q, eq: () => q, update: () => q, maybeSingle: async () => rows(), then: f => f({}) }; return q; },
    rpc: async (n, a) => { if (n === 'retail_payment_alert') { log.alerts.push(a.p_reason); return { data: true }; } log.place++; log.fn = n; return place; } };
  const answer = async ([status, body]) => { if (!status) throw new Error('net'); return new Response(JSON.stringify(body), { status }); };
  vm.runInNewContext(src, { Response, JSON, Number, String, Math, Date, btoa, encodeURIComponent, setTimeout: f => setTimeout(f, 0), createClient: () => client,
    Deno: { env: { get: () => 'fake' }, serve: f => { handler = f; } }, fetch: u => u.endsWith('/confirm') ? (log.confirm++, answer(confirm)) : (log.cancel++, answer(cancel)) });
  const r = await handler({ method: 'POST', json: async () => ({ paymentKey: 'pk', orderId: NO, amount: 30000, order }) });
  return { ...await r.json(), log };
}
const shop = fs.readFileSync('js/shop.js', 'utf8').replace(/\r\n/g, '\n'), i = shop.indexOf('async function tossReturn(){'), helpers = shop.slice(shop.indexOf('var TOSS_CHECK_KEY'), shop.indexOf('function tossInitWidgets(){')), fn = helpers + shop.slice(i, shop.indexOf('\n}\n', i) + 2);
async function screen(reply, statusRows = [], { search = `?payment=success&amount=30000&orderId=${NO}&paymentKey=pk`, session = {} } = {}) {
  let text = '', done = false, polls = 0;
  const box = { sessionStorage: { getItem: k => session[k] ?? null, setItem: (k, v) => { session[k] = v; }, removeItem: k => { delete session[k]; } }, URLSearchParams, Number, Date, JSON, location: { search, pathname: '/', hash: '' }, history: { replaceState() {} }, state: { orders: [] },
    tossPendingTake: () => ({ ...order }), tossPendingDrop() {}, tossDoneHead: (a, b, c, d) => { text = [b, c, d].join(' ').replace(/<[^>]*>/g, ' ') + (/data-tossgo="cart"/.test(d + '') ? '[장바구니]' : ''); }, esc: String, money: String, TOSS_GO_BTNS: '<button data-tossgo="cart">', TOSS_CONFIRM_URL: 'x',
    setTimeout: f => setTimeout(f, 0), sbRpc: async () => { polls++; if (statusRows === 'err') throw new Error('net'); return statusRows; }, fetch: async () => { if (!reply) throw new Error('net'); return { json: async () => reply }; }, rememberMyOrder() {}, saveOrders() {}, saveRecent() {}, decStock() {}, showDone: () => { done = true; } };
  vm.createContext(box); await vm.runInContext(fn + ';tossReturn()', box); return { text, done, polls, session, orders: box.state.orders };
}
const warn = r => { assert.match(r.text, /다시 결제하지 마세요/); assert.doesNotMatch(r.text, /청구는 없|장바구니/); };
order.member = true; let r = await server({}); assert.deepEqual([r.ok, r.log.fn], [true, 'place_member_card_order']); delete order.member;
r = await server({}); assert.equal(r.log.fn, 'place_order'); assert.equal(r.ok, true); assert.deepEqual([r.log.cancel, r.log.alerts.length], [0, 0]); assert.equal((await screen(r)).done, true);
r = await server({ confirm: [400, { code: 'REJECT_CARD_PAYMENT' }] }); assert.deepEqual([r.ok, r.uncertain, r.log.place, r.log.alerts.length], [false, undefined, 0, 0]); assert.match((await screen(r)).text, /청구는 없습니다/);
for (const c of [[0], [500, {}], [400, { code: 'ALREADY_PROCESSED_PAYMENT' }]]) { r = await server({ confirm: c }); assert.equal(r.uncertain, true); assert.deepEqual([r.log.place, r.log.cancel, r.log.alerts], [0, 0, ['uncertain']]); warn(await screen(r)); }
r = await server({ place: { data: { ok: false, code: 'stock_short', msg: '품절' } } }); assert.deepEqual([r.refunded, r.log.cancel, r.log.alerts.length], [true, 1, 0]); assert.match((await screen(r)).text, /자동으로 취소/);
r = await server({ place: { data: { ok: false } }, cancel: [500, {}] }); assert.deepEqual([r.refunded, r.approved, r.log.cancel, r.log.alerts], [false, true, 3, ['refund_failed']]); warn(await screen(r));
r = await server({ place: { error: { message: 'x' } }, saved: 'pk' }); assert.deepEqual([r.ok, r.log.cancel], [true, 0]);
r = await server({ place: { error: { message: 'x' } }, saved: 'other' }); assert.deepEqual([r.ok, r.log.cancel], [false, 1]);
warn(await screen(null)); warn(await screen(null, 'err')); warn(await screen({ message: 'gateway' }));
r = await screen(null, [{ id: NO }]); assert.deepEqual([r.done, r.polls], [true, 1]);
/* 승인 확인 중 새로고침 — 승인을 다시 부르지 않고 읽기만 해서 이어 간다 */
const checking = age => ({ search: '', session: { hoonie_toss_checking_v1: JSON.stringify({ ord: order, amount: 30000, at: Date.now() - age }) } });
r = await screen({ ok: false }, [{ id: NO }], checking(5000)); assert.deepEqual([r.done, r.polls, r.orders.length, Object.keys(r.session).length], [true, 1, 1, 0]);
r = await screen({ ok: true }, [], checking(5000)); warn(r); assert.deepEqual([r.done, r.polls, Object.keys(r.session).length], [false, 10, 0]);
r = await screen(null, [{ id: NO }], checking(11 * 60000)); assert.deepEqual([r.done, r.polls, r.text], [false, 0, '']);
r = await screen({ ok: true }, [], { search: '' }); assert.deepEqual([r.done, r.polls, r.text], [false, 0, '']);
r = await screen({ ok: true }); assert.deepEqual([r.done, Object.keys(r.session).length], [true, 0]);
console.log('카드 결제 안전 시험 통과');
