// No URL, address, phone, cookie or payment details are sent.
(function(){
 const key='hunine_channel_v1'
 const day=()=>new Date(Date.now()+32400000).toISOString().slice(0,10)
 let visit
 function log(digest){
  try{ Promise.resolve(sbRpc('hoonie_channel_log',{p_channel:visit.channel,p_visit:visit.id,p_digest:digest},3000)).catch(()=>{}) }catch{}
 }
 try{
  const tag=new URLSearchParams(location.search).get('utm_source')
  try{visit=JSON.parse(sessionStorage.getItem(key))}catch{}
  if(visit?.day!==day()||!['threads','soso','daangn'].includes(visit?.channel))visit=null
  if(tag!==null){
   if(!['threads','soso','daangn'].includes(tag)){visit=null;try{sessionStorage.removeItem(key)}catch{};return}
   if(visit?.channel!==tag)visit={channel:tag,id:crypto.randomUUID(),day:day()}
   try{sessionStorage.setItem(key,JSON.stringify(visit))}catch{}
  }
  if(!visit)return
  log('')
  window.hoonieTrackAccepted=function(no){
   if(!no||visit.day!==day())return
   try{crypto.subtle.digest('SHA-256',new TextEncoder().encode('hunine-v1:'+no)).then(b=>log(Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join(''))).catch(()=>{})}catch{}
  }
 }catch{}
})()
