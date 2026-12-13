(function(){
  const $=x=>document.getElementById(x), entry=$('houParcelEntry');
  const list=()=>sbRpc('retail_parcel_catalog_v2',{},5500);
  if(entry){
    list().then(r=>{if(r?.enabled===true)entry.hidden=false;})
      .catch(()=>sbRpc('retail_parcel_offer_v1',{},5500).then(r=>{if(r?.enabled===true)entry.hidden=false;}).catch(()=>{}));
    return;
  }
  if(!$('order'))return;
  let active=null,busy=false,finished=false,pending=null;
  const won=n=>Number(n).toLocaleString('ko-KR')+'원';
  const make=(tag,s,cls)=>{const e=document.createElement(tag);e.textContent=s;if(cls)e.className=cls;return e;};
  function show(m){$('reply').textContent=m;$('reply').hidden=false;}
  function check(){ $('submit').disabled=busy||finished||!active?.available||!$('order').checkValidity(); }
  const msg={closed:'지금 이 상품의 택배 주문을 받지 않아요.',stock:'선택하신 상품의 택배 재고가 부족해요.',address:'받는 분 정보와 내륙 주소를 다시 확인해 주세요.',already:'이 연락처로 오늘 접수한 주문이 있어요. 매장에 확인해 주세요.',busy:'접수가 많아 잠시 쉬고 있어요. 조금 뒤에 다시 확인해 주세요.',canceled:'이미 취소된 접수예요. 다시 주문하려면 새로고침해 주세요.',duplicate:'접수 내용이 이전과 달라요. 다시 주문하기 전에 매장에 확인해 주세요.',invalid:'금액 또는 입력 정보를 다시 확인해 주세요.'};
  function choose(o){
    if(!o.available||busy||finished||pending)return;
    active=o;
    $('selItem').textContent=o.item+' · 1박스';
    for(const k of ['price','freight','total'])$(k).textContent=won(o[k]);
    $('order').hidden=false;$('reply').hidden=true;check();
    $('order').scrollIntoView({block:'start',behavior:'smooth'});
  }
  function draw(r){
    if(!r?.enabled||!Array.isArray(r.offers)){show('지금은 택배 주문을 받지 않아요.');return;}
    const root=$('offer');root.hidden=false;root.replaceChildren();$('reply').hidden=true;
    for(const o of r.offers){
      const row=make('article','','card parcel-sku'),head=make('div','','headerrow');
      const t=document.createElement('div');t.append(make('strong',o.item+' · 1박스'),make('small','상품 '+won(o.price)+' + 택배비 '+won(o.freight),'p-caption'));
      head.append(t,make('div',won(o.total),'p-total'));row.append(head);
      if(o.available){
        const b=make('button',o.item+' 주문','primary');b.type='button';b.onclick=()=>choose(o);row.append(b);
      }else row.append(make('p',o.enabled?'현재 주문 가능 수량 없음':'택배 접수 준비 중','parcel-off'));
      root.append(row);
    }
  }
  $('order').addEventListener('input',check);
  $('order').addEventListener('submit',async e=>{
    e.preventDefault();
    if(busy||finished||!active?.available||!$('order').reportValidity())return;
    const data={p_sku:active.sku,p_name:$('name').value,p_phone:$('phone').value,p_postal:$('postal').value,p_address:$('addr').value,p_mainland:$('mainland').checked,p_consented:$('agree').checked,p_total:active.total};
    const sig=JSON.stringify(data);
    if(pending?.sig!==sig)pending={sig,id:crypto.randomUUID()};
    busy=true;check();show('서버에서 접수를 확인하고 있어요.');
    for (const i of $('order').querySelectorAll('input'))i.disabled=true;
    try{
      const res=await sbRpc('retail_parcel_request_v2',{...data,p_request:pending.id},9000);
      if(res?.ok&&/^[a-f0-9-]{36}$/i.test(res.id)&&Number(res.total)===active.total){
        finished=true;pending=null;$('order').reset();$('order').hidden=true;
        show('택배 주문 접수 · '+res.id.slice(0,8).toUpperCase()+' · '+won(res.total));
        const bank=$('bankInfo');bank.hidden=false;
        bank.replaceChildren(make('strong','입금 확인 후 포장을 시작해요'),make('p',BANK.bank+' '+BANK.no+' · 예금주 '+BANK.holder),make('p','주문자와 입금자 이름이 다르면 매장으로 알려 주세요.'));
        return;
      }
      if(res?.code){pending=null;}
      if(res?.code==='closed'||res?.code==='stock')active.available=false;
      show(msg[res?.code]||'접수 여부를 확인하지 못했어요. 같은 화면에서 다시 눌러 주세요.');
    }catch{show('접수 여부를 확인하지 못했어요. 같은 화면에서 다시 눌러 주세요.');}
    finally{busy=false;for(const i of $('order').querySelectorAll('input'))i.disabled=false;check();}
  });
  list().then(draw).catch(()=>show('택배 가능 상품을 확인할 수 없어요. 잠시 후 다시 확인해 주세요.'));
})();
