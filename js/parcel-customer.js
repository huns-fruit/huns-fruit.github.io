(function(){
  const $=x=>document.getElementById(x);
  const list=()=>window.ParcelCheckout.list();
  if(!$('order'))return;
  const {displayName}=window.ParcelCheckout;
  let active=null,busy=false,finished=false,pending=null;
  const won=n=>Number(n).toLocaleString('ko-KR')+'원';
  const make=(tag,s,cls)=>{const e=document.createElement(tag);e.textContent=s;if(cls)e.className=cls;return e;};
  function show(m){$('reply').textContent=m;$('reply').hidden=false;}
  const qty=$('boxQty');
  function boxLimit(o){
    // 포장표가 지원하는 수량과 서버 정수 금액 범위 안에서 현재 잔여 수량까지 선택한다.
    return Math.min(Number.isInteger(o.remaining)?o.remaining:1,999,Math.floor(2147483647/o.total));
  }
  function check(){
    const n=qty.valueAsNumber,limit=active?boxLimit(active):0;
    const valid=Number.isInteger(n)&&n>=1&&n<=limit;
    const locked=busy||finished||!!pending;
    $('boxLess').disabled=locked||!valid||n===1;
    $('boxMore').disabled=locked||!valid||n===limit;
    $('submit').disabled=busy||finished||!active?.available||!valid||!$('order').checkValidity();
    if(!active||finished)return;
    qty.max=String(limit);
    $('stockLimit').textContent='최대 '+limit+'박스';
    $('qtyNote').classList.toggle('invalid',!valid);
    $('qtyNote').textContent=valid?'1박스 '+won(active.price)+' · '+(active.freight?'박스당 배송비 '+won(active.freight):'무료배송'):'1~'+limit+'박스 사이의 정수를 입력해 주세요.';
    for(const k of ['price','freight','total']){
      $(k).textContent=!valid?'—':k==='freight'&&active[k]===0?'무료배송':won(active[k]*n);
    }
    if(!pending)$('submit').textContent=valid?n+'박스 · '+won(active.total*n)+' 주문 접수':'수량을 확인해 주세요';
  }
  $('boxLess').onclick=()=>{qty.stepDown();check();};
  $('boxMore').onclick=()=>{qty.stepUp();check();};
  const msg={expired:'대기 시간이 지났어요. 다시 접수해 주세요.',waiting:'순서가 되면 주문 버튼을 다시 눌러 주세요.',review:'이미 결제 처리 중인 주문입니다. 재주문하지 말고 배송조회에서 확인해 주세요.',changed:'상품이나 금액이 변경됐어요. 새로고침 후 다시 확인해 주세요.',closed:'지금 이 상품의 택배 주문을 받지 않아요.',stock:'선택하신 상품의 택배 재고가 부족해요.',address:'주소가 정확한지 확인해 주세요. 우편번호와 시·도부터 건물번호까지 입력해 주세요. 제주·도서산간은 배송이 어려워요.',busy:'접수가 많아 잠시 쉬고 있어요. 조금 뒤에 다시 확인해 주세요.',canceled:'이미 취소된 접수예요. 다시 주문하려면 새로고침해 주세요.',duplicate:'접수 내용이 이전과 달라요. 다시 주문하기 전에 매장에 확인해 주세요.',invalid:'금액 또는 입력 정보를 다시 확인해 주세요.'};
  function choose(o){
    if(!o.available||busy||finished||pending)return;
    if(active?.sku!==o.sku)qty.value='1';
    active=o;
    $('selItem').textContent=displayName(o)+' · '+o.spec;
    $('order').hidden=false;$('reply').hidden=true;check();
    $('order').scrollIntoView({block:'start',behavior:'smooth'});
  }
  function draw(r){
    $("cardChoice").hidden=!r?.card;
    if(!r?.enabled||!Array.isArray(r.offers)||!r.offers.length){$('offer').hidden=true;show('지금은 택배 주문을 받지 않아요.');return;}
    const root=$('offer');root.hidden=false;root.replaceChildren();$('reply').hidden=true;
    for(const o of r.offers){
      const row=make('article','','card parcel-sku'),head=make('div','','headerrow');
      if(o.sku==='7c1ba280-6048-4a13-a797-f2d9314dc13f'){
        row.classList.add('fuji');
        const photo=make('img','');
        photo.src='/assets/img/gyeongsan-fuji-1219.jpg';
        photo.alt='상자에 담긴 '+displayName(o);
        row.append(photo);
        if(o.freight===0 && Date.now()<Date.parse('2026-12-23T00:00:00+09:00')){
          const banner=make('div','','fuji-deal');
          banner.append(make('b','무료배송 행사'),make('span','12월 22일(화) 23:59까지'));
          row.append(banner);
        }
        head.append(make('h2',displayName(o)),make('span',Number.isInteger(o.remaining)?'남은 수량 '+o.remaining+'박스':'','fuji-stock'));
        row.append(head,make('p',o.spec+' · 1박스','fuji-spec'),
          make('div','박스당 상품 '+won(o.price)+' + 배송비 '+(o.freight?won(o.freight):'0원'),'fuji-cost'),
          make('strong',won(o.total),'fuji-total'));
      }else{
      const t=document.createElement('div');t.append(make('strong',o.item+' · '+o.spec+' · 1박스'),make('small','상품 '+won(o.price)+' · '+(o.freight===0?'무료배송':'택배비 '+won(o.freight)),'p-caption'));
      head.append(t,make('div',won(o.total),'p-total'));row.append(head);
      }
      if(row.classList.contains('fuji')){
        row.append(make('p','집에서 드시는 가정용 사과예요. 크기와 개수는 사진과 다를 수 있어요.'));
        const d=make('details','');d.append(make('summary','보관법과 파손 안내'),make('p','한 알씩 감싸 냉장 보관해 주세요. 파손 시 상자와 상품을 보관하고 배송조회에서 사진과 함께 검토를 요청해 주세요.'));row.append(d);
      }
      if(o.available){
        const b=make('button','수량 선택하고 주문하기','primary');b.setAttribute('aria-label',displayName(o)+' '+o.spec+' 수량 선택하고 주문하기');b.type='button';b.dataset.sku=o.sku;b.onclick=()=>choose(o);row.append(b);
      }else row.append(make('p',o.enabled?'현재 주문 가능 수량 없음':'택배 접수 준비 중','parcel-off'));
      root.append(row);
    }
  }
  $('order').addEventListener('input',check);
  $('order').addEventListener('submit',async e=>{
    e.preventDefault();
    if(busy||finished||!active?.available||!$('order').reportValidity())return;
    const n=qty.valueAsNumber;
    if(!Number.isInteger(n)||n<1||n>boxLimit(active))return;
    const data={p_qty:n,p_card:!$("cardChoice").hidden&&$("byCard").checked,p_sku:active.sku,p_version:active.version,p_name:$('name').value,p_phone:$('phone').value,p_postal:$('postal').value,p_address:$('addr').value,p_mainland:$('mainland').checked,p_consented:$('agree').checked,p_total:active.total*n};
    const sig=JSON.stringify(data);
    if(pending?.sig!==sig)pending={sig,id:crypto.randomUUID()};
    busy=true;check();$('offer').hidden=true;show('서버에서 접수를 확인하고 있어요.');
    for (const i of $('order').querySelectorAll('input'))i.disabled=true;
    try{
      const res=await window.ParcelCheckout.submit({...data,p_request:pending.id});
      if(res?.ok&&/^[a-f0-9-]{36}$/i.test(res.id)&&Number(res.total)===data.p_total&&(res.qty??1)===n){
        const request=pending.id;
        finished=true;pending=null;$('offer').hidden=true;$('offer').replaceChildren();$('order').reset();$('order').hidden=true;
        receipt(res.id);
        if(res.card){show('카드 결제를 15분 안에 진행해 주세요.');await startCard({id:res.id,request,total:res.total,qty:n,item:displayName({...active,item:res.item})});return;}
        $('another').hidden=false;
        show('택배 '+n+'박스 주문 접수 · '+res.id.slice(0,8).toUpperCase()+' · '+won(res.total));
        const bank=$('bankInfo');bank.hidden=false;
        bank.replaceChildren(make('strong','입금 확인 후 포장을 시작해요'),make('p',BANK.bank+' '+BANK.no+' · 예금주 '+BANK.holder),make('p','주문자와 입금자 이름이 다르면 매장으로 알려 주세요.'));
        return;
      }
      if(res?.code){pending=null;}
      if(['closed','stock','changed'].includes(res?.code)){stale=true;}
      if(['review','duplicate','expired'].includes(res?.code)){active.available=false;$('order').hidden=true;$('another').hidden=false;}
      if(res?.code==='waiting')$('queue6').scrollIntoView({block:'center'});
      show(msg[res?.code]||'접수 여부를 확인하지 못했어요. 같은 화면에서 다시 눌러 주세요.');
    }catch{show('접수 여부를 확인하지 못했어요. 같은 화면에서 다시 눌러 주세요.');}
    finally{busy=false;$('offer').hidden=finished||!!pending;for(const i of $('order').querySelectorAll('input'))i.disabled=!!pending;$('submit').textContent=pending?'같은 주문 접수 여부 재확인':'택배 주문 접수';check();if(stale&&!finished&&!pending)refresh();}
  });
  const {tracking,status,payment}=window.ParcelTools;
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  $('track').onsubmit=async e=>{
    e.preventDefault();
    const id=$('findId').value.trim(),out=$('tracking');
    if(!uuid.test(id)){out.textContent='주문번호 전체를 입력해 주세요.';return;}
    out.textContent='확인 중…';
    try{
      const r=await sbRpc('retail_parcel_track_v4',{p_id:id,p_phone:$('findPhone').value},7000);
      if(!r?.ok){out.textContent='주문번호와 받는 분 연락처를 확인해 주세요.';return;}
      out.replaceChildren(make('strong',r.item+' · '+r.spec+' · '+(r.qty??1)+'박스'),make('p',status(r)),tracking(r));
    }catch{out.textContent='잠시 후 다시 조회해 주세요.';}
  };
  function receipt(id){
    $('findId').value=id;
    $('receipt').hidden=false;
    $('receiptId').textContent=id;
    $('copyId').onclick=async()=>{try{await navigator.clipboard.writeText(id);$('copyId').textContent='복사 완료';}catch{$('copyId').textContent='번호를 길게 눌러 복사하세요';}};
  }
  async function abandon(d){
    try{const r=await payment({...d,action:'abandon'});if(r.ok){sessionStorage.removeItem('parcel:'+d.id);$('another').hidden=false;show('결제가 취소됐어요. 다시 주문할 수 있어요.');return;}}catch{}
    show('결제 상태를 확인해 주세요. 중복 주문하지 마세요.');
  }
  async function startCard(d){
    try{
      sessionStorage.setItem('parcel:'+d.id,JSON.stringify(d));
      if(!window.TossPayments)await new Promise((resolve,reject)=>{
        const s=document.createElement('script');s.src='https://js.tosspayments.com/v2/standard';s.onload=resolve;s.onerror=reject;document.head.append(s);
      });
      const sdk=window.TossPayments,w=sdk('live_gck_c19ASrZj1LrtiOA9uvZ3gQ16yn06nn5sEj').widgets({customerKey:sdk.ANONYMOUS||'ANONYMOUS'});
      await w.setAmount({currency:'KRW',value:d.total});
      const orderName=('택배 '+d.item+' '+d.qty+'박스').slice(0,90);
      const popup=await w.renderPaymentWindow({orderName});
      const base=location.origin+'/parcel.html?parcelPay=';
      let started=false;
      popup.on('cancel',()=>{if(!started)abandon(d);});
      popup.on('paymentRequest',async()=>{
        if(started)return;started=true;
        try{await w.requestPayment({orderId:'parcel_'+d.id,orderName,successUrl:base+'success',failUrl:base+'fail&id='+d.id,taxFreeAmount:d.total});}
        catch{await abandon(d);}
      });
    }catch{await abandon(d);}
  }
  async function returned(q){
    history.replaceState(null,'',location.pathname);
    if(!['success','fail'].includes(q.get('parcelPay'))){show('결제 결과를 확인해 주세요.');return;}
    const success=q.get('parcelPay')==='success';
    const id=success?(q.get('orderId')||'').replace(/^parcel_/,''):q.get('id');
    let d;
    try{d=JSON.parse(sessionStorage.getItem('parcel:'+id));}catch{}
    if(!uuid.test(id)||!d||d.id!==id){show('주문 정보를 찾지 못했습니다. 결제 내역 확인 후 매장에 문의해 주세요.');return;}
    receipt(id);
    if(!success)return abandon(d);
    if(q.get('orderId')!=='parcel_'+id||Number(q.get('amount'))!==d.total||!q.get('paymentKey')){show('결제 정보가 일치하지 않습니다. 주문 상태를 확인해 주세요.');return;}
    const confirm=async()=>{
      $('retryCard').hidden=true;show('카드 승인 확인 중입니다.');
      try{
        const r=await payment({...d,action:'confirm',key:q.get('paymentKey')});
        if(r.ok&&['paid','canceled'].includes(r.state)){
          $('another').hidden=false;
          show(r.state==='paid'?'카드 결제 완료 · '+(d.qty??1)+'박스 · '+won(d.total):'결제가 취소됐습니다.');
          sessionStorage.removeItem('parcel:'+id);return;
        }
      }catch{}
      show('승인이 확인되지 않았습니다. 다시 주문하지 말고 승인 상태를 확인해 주세요.');
      $('retryCard').hidden=false;
    };
    $('retryCard').onclick=confirm;await confirm();
  }
  const params=new URLSearchParams(location.search);
  if(!params.has('parcelPay'))$('another').href=location.pathname+location.search;
  if(params.has('parcelPay')){returned(params);return;}
  let fetching=false,previous='',stale=false;
  async function refresh(){
    if(document.hidden||busy||finished||pending||fetching)return;
    fetching=true;
    try{
      const r=await list();
      if(busy||finished||pending)return;
      const snapshot=JSON.stringify(r);
      if(snapshot===previous&&!stale)return;
      stale=false;
      const latest=r?.enabled&&r.offers?.find(o=>o.available&&o.sku===active?.sku);
      const changed=active&&(!latest||latest.version!==active.version||latest.total!==active.total);
      if(active&&!changed){active=latest;qty.max=String(boxLimit(active));check();}
      if(changed){active=null;$('order').hidden=true;check();}
      const notice=$('reply').hidden?'':$('reply').textContent;
      draw(r);
      if(!$('offer').hidden){
        if(changed)show('가격이나 재고가 바뀌었어요. 상품을 다시 확인해 주세요.');
        else if(notice&&previous)show(notice);
      }
      previous=snapshot;
    }catch{
      if(!previous)show('택배 가능 상품을 확인할 수 없어요. 잠시 후 다시 확인해 주세요.');
      else if(!busy&&!pending&&!finished){stale=true;document.querySelectorAll('.fuji-stock').forEach(el=>el.textContent='수량 확인 중');}
    }finally{fetching=false;}
  }
  refresh();
  setInterval(()=>{if(!$('offer').hidden)refresh();},30000);
  document.addEventListener('visibilitychange',refresh);
})();
