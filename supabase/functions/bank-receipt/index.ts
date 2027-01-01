import {dispatch} from './core.mjs';
// The only invoker is a server-side scheduled task. Single-use signals expire in 50s.
// No customer payload, exception text or private key is ever returned or logged.
const url=Deno.env.get('SUPABASE_URL')!;
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
async function rpc(name:string,args:unknown) {
  const res=await fetch(url+'/rest/v1/rpc/bank_receipt_'+name,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(7500),
    headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},
    body:JSON.stringify(args)
  });
  if(!res.ok)throw Error('db');
  return res.status===204 ? null : await res.json();
}
Deno.serve(async (req:Request)=>{
  try{
    const key=Deno.env.get('BANK_RECEIPT_TOSS_SECRET_KEY')||Deno.env.get('TOSS_SECRET_KEY')||'';
    const status=await dispatch(req,rpc,key);
    return new Response(null,{status});
  }catch{return new Response(null,{status:503});}
});
