// Homepage only. The checkout lives in parcel-customer.js.
(()=>{
  const entry=document.getElementById('houParcelEntry');
  if(!entry)return;
  let revision=0;
  async function refresh(){
    const current=++revision;
    entry.hidden=true;
    try{
      const r=await sbRpc('retail_parcel_catalog_v4',{},5500);
      if(current===revision && r?.enabled===true && Array.isArray(r.offers)
        && r.offers.some(o=>o?.available===true))entry.hidden=false;
    }catch{/* Keep hidden when status is unknown. */}
  }
  refresh();
  window.addEventListener('pageshow',e=>{if(e.persisted)refresh()});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)return refresh()});
})();
