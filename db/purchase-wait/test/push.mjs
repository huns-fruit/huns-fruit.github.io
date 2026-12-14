import assert from 'node:assert/strict';
import { runPurchaseWait } from '../../../supabase/functions/push-send/purchase-wait.js';

const jobs = ['ok','limited','gone','unknown'].map(id=>({id,endpoint:'https://fixture.invalid/'+id,keys:{}}));
const finishes=[];
const rpc=async (fn,args)=>{
  if (fn==='purchase_wait_push_claim') return jobs;
  assert.equal(fn,'purchase_wait_push_finish');
  finishes.push(args);
};
const mock=async (subscription,payload)=>{
  assert.match(JSON.parse(payload).url,/^\/#purchase-wait\//);
  assert.match(JSON.parse(payload).tag,/^hoonie-purchase-wait-/);
  const id=subscription.endpoint.split('/').at(-1);
  if (id==='limited') throw {statusCode:429};
  if (id==='gone') throw {statusCode:410};
  if (id==='unknown') throw new Error('response lost');
};
assert.deepEqual((await runPurchaseWait({rpc,sendNotification:mock},'live')).map(x=>x.result),
  ['sent','retry','rejected','delivery_unknown']);
assert.equal(finishes.length,4);
assert.deepEqual((await runPurchaseWait({rpc,sendNotification:()=>assert.fail('dry-run sent')},'dry-run'))
  .map(x=>x.result),Array(4).fill('dry_run'));
await assert.rejects(runPurchaseWait({rpc,sendNotification:mock},'disabled'));
console.log('PASS worker: dry-run isolation, success, 429 retry, expired endpoint, ambiguous transport failure');
