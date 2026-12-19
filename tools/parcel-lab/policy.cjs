'use strict';
function zone(zip,address,rules){
 const a=String(address??'').replace(/\s/g,'');
 if(!/^\d{5}$/.test(zip)||a.length<5)return 'invalid';
 if(/^(63|402|231)/.test(zip)||/제주|울릉|백령/.test(a)||rules.blocked.includes(zip))return 'blocked';
 // Pilot: require an explicitly checked postal code + matching road prefix.
 const prefix=rules.approved[zip];
 return prefix && a.startsWith(prefix.replace(/\s/g,''))?'ok':'review';
}
function dispatch(date,{cutoff,closed,openDays}){
 const local=new Date(date.getTime()+32400000);
 const minute=local.getUTCHours()*60+local.getUTCMinutes();
 for(let i=minute>=cutoff?1:0;i<30;i++){
  const day=new Date(local.getTime()+i*86400000),iso=day.toISOString().slice(0,10);
  if(openDays.includes(day.getUTCDay())&&!closed.includes(iso))return iso;
 }
 return null;
}
function margin(o,c){
 if(!['packing','sent'].includes(o.status)||!['paid','bank'].includes(o.pay_state))return null;
 const gross=o.price+o.freight,rate=o.pay_state==='paid'?c?.cardBps:0;
 if(![c?.unit,c?.box,c?.carrier,rate].every(v=>Number.isSafeInteger(v)&&v>=0)||rate>10000)return null;
 const contribution=gross-c.unit-c.box-c.carrier-Math.round(gross*rate/10000);
 return {gross,contribution,percent:Math.round(1000*contribution/gross)/10};
}
module.exports={zone,dispatch,margin};
