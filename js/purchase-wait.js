/* Shared purchase-wait screens. Ordinary orders still go through the existing checkout. */
var PurchaseWait = (function(){
  "use strict";
  var config = {enabled:false}, currentPanel = null, busy = false;
  var checkoutKey = "hoonie_purchase_wait_checkout_v1";
  function checkoutState(){
    try { return JSON.parse(localStorage.getItem(checkoutKey) || "null"); }
    catch(e){ return null; }
  }
  var message = "지금은 내일 판매할 신선한 상품을 준비하고 있어요. 원하시는 상품을 미리 담아두시면 가격과 재고가 확정된 후 알려드릴게요. 확인 후 구매 여부를 결정하시면 됩니다.";
  var terms = "구매 대기는 주문이나 예약이 아니에요. 상품 확보, 판매, 구매 의무 또는 결제가 발생하지 않아요.";
  var modeText = {delivery:"배달",pickup:"매장 픽업"};

  function waitLink(){
    return /^#purchase-wait(?:\/[0-9a-f-]{36})?$/.test(location.hash);
  }
  function key(create){
    var name = "hoonie_purchase_wait_device_v1", value = localStorage.getItem(name);
    if (!value && create){
      value = Array.from(crypto.getRandomValues(new Uint8Array(32)), function(b){ return b.toString(16).padStart(2,"0"); }).join("");
      localStorage.setItem(name,value);
    }
    return value;
  }
  function waiting(){
    return config.enabled && (config[state.mode] || orderPaused() || (state.mode === "delivery" && deliveryPaused()));
  }
  function refresh(){
    return sbRpc("purchase_wait_status",{}).then(function(next){
      if (!next || JSON.stringify(next) === JSON.stringify(config)) return;
      config = next;
      $("#waitHistory").hidden = !config.enabled;
      renderAll();
      if (config.enabled && waitLink() && !$("#waitDialog").open) historyView(true);
    }).catch(function(){});
  }
  function name(line){
    var p = byId(line.pid), opt = p && p.opts && p.opts[line.oi];
    return p ? p.name + (opt ? " · " + opt.label : " · " + p.unit) : line.pid;
  }
  function normalize(lines){
    return lines.map(function(l){return {pid:l.pid,oi:Number(l.oi || 0),qty:l.qty};});
  }
  function panel(title,html){
    var dialog = $("#waitDialog");
    $("#waitTitle").textContent = title;
    $("#waitContent").innerHTML = html;
    if (!dialog.open) dialog.showModal();
    return $("#waitContent");
  }
  function draft(mode,lines,heading,existing,notify){
    if (!config.enabled) return;
    lines = normalize(lines);
    if (!lines.length){ toast("희망 상품을 먼저 담아 주세요"); return; }
    var warning = mode === "delivery" && lines.some(function(l){return isPickupOnly(byId(l.pid),l.oi);});
    var body = panel(heading, '<p>' + esc(waiting() ? message : terms) + '</p>'
      + (waiting() ? '<p class="wait-muted">' + esc(terms) + '</p>' : '')
      + '<p><b>' + modeText[mode] + '</b> · 가격 확정 전</p>'
      + (warning ? '<p role="alert">픽업 전용 상품은 배달 구매 대기를 신청할 수 없어요. 상품을 빼거나 픽업으로 신청해 주세요.</p>' : '')
      + '<form id="waitForm">' + lines.map(function(l,i){
        return '<label class="wait-line">' + esc(name(l)) + '<input aria-label="' + esc(name(l) + " 희망 수량") +
          '" name="quantity-' + i + '" type="number" min="0" max="20" value="' + Math.min(20,l.qty) + '"></label>';
      }).join("") + '<p class="wait-muted">수량 0은 제외입니다. 신청 내역은 이 브라우저에서 확인할 수 있어요.</p>'
      + '<label><input id="waitNotify" type="checkbox"' + (notify ? ' checked' : '') + '> 기존 웹 푸시로 이 신청의 구매 가능 안내 받기</label>'
      + '<p class="wait-muted">이 신청에 대한 안내만 보내요. 푸시를 받지 않아도 신청 내역에서 확인할 수 있어요.</p>'
      + '<p class="wait-error" role="status"></p><button class="morebtn" type="submit">구매 대기 신청 저장</button></form>');
    body.querySelector("form").addEventListener("submit",async function(event){
      event.preventDefault();
      if (busy) return;
      var form = event.currentTarget, status = form.querySelector("[role=status]");
      var chosen = lines.map(function(l,i){ return Object.assign({},l,{qty:Number(form.elements["quantity-"+i].value)}); })
        .filter(function(l){return l.qty>0;});
      if (!chosen.length) { status.textContent = "상품을 한 가지 이상 선택해 주세요."; return; }
      if (mode === "delivery" && chosen.some(function(l){return isPickupOnly(byId(l.pid),l.oi);})){
        status.textContent = "픽업 전용 상품을 제외해 주세요."; return;
      }
      busy = true;
      form.querySelector("[type=submit]").disabled = true;
      try {
        var subscription = null;
        if ($("#waitNotify").checked){
          var registration = navigator.serviceWorker && await navigator.serviceWorker.getRegistration("/");
          var active = registration && await registration.pushManager.getSubscription();
          if (!active) { status.textContent = "이 브라우저에 기존 웹 푸시가 없어요. 알림 선택을 풀면 신청할 수 있어요."; return; }
          var serialized = active.toJSON();
          subscription = {endpoint:serialized.endpoint,auth:serialized.keys.auth};
        }
        var id = await sbRpc("purchase_wait_save",{p_key:key(true),p_mode:mode,p_lines:chosen,p_subscription:subscription,p_id:existing || null});
        if (!id){ status.textContent = "지금 저장할 수 없어요. 잠시 후 신청 내역을 확인해 주세요."; return; }
        await historyView();
        toast("구매 대기를 저장했어요");
      } catch(e){ status.textContent = "저장하지 못했어요. 신청 상품과 주문 방식을 확인한 뒤 다시 시도해 주세요."; }
      finally { busy = false; form.querySelector("[type=submit]").disabled = false; }
    });
  }
  function stockCandidates(request){
    var remaining = new Map(), prices = new Map();
    var result = (request.current || []).flatMap(function(l){
      var p = byId(l.pid);
      if (!l.available || !p || isSold(p) || !orderableOption(p,l.oi)
        || (request.mode === "delivery" && isPickupOnly(p,l.oi))) return [];
      var left = remaining.has(l.pid) ? remaining.get(l.pid) : Math.min(l.stock, stockOf(p) ?? l.stock, maxQtyOf(p) || l.stock);
      var qty = Math.min(left,l.qty);
      if (qty<=0) return [];
      remaining.set(l.pid,left-qty);
      prices.set(l.pid+":"+l.oi,Number(l.price));
      return [{pid:l.pid,oi:l.oi,qty:qty}];
    });
    return {lines:result,prices:prices};
  }
  async function loadCart(request){
    var catalog = await corePullCatalogValue();
    if (!catalog) throw new Error("no catalog");
    writeCatalogDoc(catalog);
    var latest = (await sbRpc("purchase_wait_list",{p_key:key(false)})).find(function(r){return r.id === request.id;});
    if (!latest || !latest.can_load || JSON.stringify(latest.current) !== JSON.stringify(request.current)){
      toast("가격이나 재고가 바뀌었어요. 바뀐 내용을 확인해 주세요.");
      await historyView();
      return;
    }
    var selected = stockCandidates(latest);
    if (!selected.lines.length) { toast("지금 담을 수 있는 상품이 없어요"); return; }
    if (state.cart.length && !confirm("현재 장바구니를 신청 상품으로 바꿀까요?")) return;
    state.mode = latest.mode;
    state.cart = selected.lines;
    localStorage.setItem(checkoutKey,JSON.stringify({id:latest.id,mode:latest.mode,prices:Array.from(selected.prices)}));
    save();
    $("#waitDialog").close();
    showView("cart");
    renderAll();
    if (state.mode === "delivery"){
      var missing = deliveryRequirements().gap;
      if (missing) toast("무료배달까지 " + money(missing) + "원 더 담아 주세요");
    }
  }
  async function historyView(fromLink){
    var body = panel("구매 대기 내역",'<p role="status">신청 내역을 확인하고 있어요.</p>');
    currentPanel = body.firstElementChild;
    var marker = currentPanel;
    var device = key(false);
    try {
      var requests = device ? await sbRpc("purchase_wait_list",{p_key:device}) : [];
      if (marker !== currentPanel || !marker.isConnected) return;
      body.innerHTML = '<p class="wait-muted">' + esc(terms) + '</p>' + (requests.length ? "" : '<p>이 브라우저의 대기 신청이 없어요.</p>')
        + requests.map(function(r){
          var status = {pending:"가격·재고 확정 전",ready:"판매 정보 확인 가능",closed:"입고 미정 · 구매 불가",cancelled:"취소",converted:"주문 접수 완료"}[r.state];
          var offers = new Map((r.current || r.offer || []).map(function(l){return [l.pid+":"+l.oi,l];}));
          return '<article class="wait-card"><h3>' + esc(r.day) + ' · ' + modeText[r.mode] + '</h3><p>' + status + '</p><ul>'
            + r.lines.map(function(l){
              var offer = offers.get(l.pid+":"+l.oi);
              var shown = !offer ? "" : !offer.available ? " · 구매 불가" : " · " + money(offer.price) + "원 · 현재 " + offer.stock + "개";
              var original = r.offer && r.offer.find(function(x){return x.pid===l.pid && x.oi===l.oi;});
              if (offer && offer.available && original && original.price !== offer.price) shown += " (판매 확정 이후 가격 변경)";
              return '<li>' + esc(name(l)) + ' × ' + l.qty + shown + '</li>';
            }).join("") + '</ul>'
            + (r.can_load ? '<button class="morebtn" data-wait-load="' + r.id + '">가격 확인하고 장바구니에 담기</button>' : '')
            + (r.state==="pending" ? '<button class="morebtn" data-wait-edit="' + r.id + '">수량 변경</button>' : '')
            + (["pending","ready","closed"].includes(r.state) ? '<button class="morebtn" data-wait-cancel="' + r.id + '">신청 취소</button>' : '')
            + ((r.current || r.offer || []).some(function(l){return !l.available;}) ? alternatives(r) : '') + '</article>';
        }).join("");
      body.onclick = async function(e){
        var b = e.target.closest("[data-wait-load],[data-wait-edit],[data-wait-cancel]");
        if (!b || busy) return;
        var id = b.dataset.waitLoad || b.dataset.waitEdit || b.dataset.waitCancel;
        var request = requests.find(function(r){return r.id===id;});
        if (b.dataset.waitEdit) { body.onclick=null; draft(request.mode,request.lines,"구매 대기 수량 변경",request.id,request.notify); return; }
        busy = true;
        b.disabled = true;
        try {
          if (b.dataset.waitLoad) await loadCart(request);
          else if (confirm("이 구매 대기 신청을 취소할까요?")){
            await sbRpc("purchase_wait_cancel",{p_key:device,p_id:id});
            await historyView();
          }
        } catch(e){ toast("처리하지 못했어요. 잠시 후 다시 시도해 주세요"); }
        finally { busy=false; b.disabled=false; }
      };
      if (fromLink){
        var linkedId=location.hash.split("/")[1];
        window.history.replaceState(null,"",location.pathname+location.search);
        var available = linkedId && !state.cart.length && requests.find(function(r){return r.id===linkedId && r.can_load;});
        if (available) await loadCart(available);
      }
    }catch(e){ if (marker.isConnected) marker.textContent="신청 내역을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."; }
  }
  function alternatives(request){
    var categories = new Set(request.lines.flatMap(function(l){var p=byId(l.pid); return p ? p.cats.filter(function(c){return c!=="deal";}) : [];}));
    var candidates = PRODUCTS.filter(function(p){
      return !request.lines.some(function(l){return l.pid===p.id;}) && !isSold(p)
        && p.cats.some(function(c){return categories.has(c);})
        && (request.mode==="pickup" || !isPickupOnly(p,0));
    }).slice(0,3);
    return candidates.length ? '<p class="wait-muted">비슷한 상품 · ' + candidates.map(function(p){return esc(p.name);}).join(" · ") + '</p>' : "";
  }
  function banner(){
    return '<div class="banner wait-card"><b>구매 대기 신청</b><small>' + esc(message) + '</small></div>';
  }
  function cartHtml(){
    return modeSegHtml() + banner()
      + (state.cart.length ? '<div class="cartlist">' + state.cart.map(cartRowHtml).join("") + '</div>' : '<p class="wait-card">희망 상품을 담아 주세요.</p>')
      + '<button class="morebtn" id="moreBtn">+ 더 담으러 가기</button>';
  }
  function addDraft(pid,oi,qty){
    if (!waiting()) return false;
    var p=byId(pid), option=Number(oi || 0);
    if (!p || !orderableOption(p,option)) return true;
    var line=state.cart.find(function(l){return l.pid===pid && l.oi===option;});
    if (line) line.qty=Math.min(20,line.qty+(qty || 1));
    else state.cart.push({pid:pid,oi:option,qty:Math.min(20,qty || 1)});
    save();
    renderAll();
    return true;
  }
  function bind(){
    $("#waitHistory").addEventListener("click",function(){historyView();});
    $("#waitDialog").addEventListener("close",function(){currentPanel=null; $("#waitContent").onclick=null;});
    document.addEventListener("click",function(e){
      var b=e.target.closest("[data-wait-restock]");
      if (!b) return;
      var p=byId(b.dataset.waitRestock);
      var options=p.opts ? p.opts.map(function(o,i){return productAvailable(o)?{pid:p.id,oi:i,qty:1}:null;}).filter(Boolean) : [{pid:p.id,oi:0,qty:1}];
      draft(isPickupOnly(p,0) ? "pickup" : state.mode,options.map(function(l,i){l.qty=i===0?1:0;return l;}),"품절 상품 입고 알림 신청");
    });
    refresh();
    setInterval(function(){ if (!document.hidden) refresh(); },20000);
    window.addEventListener("hashchange",function(){if (config.enabled && waitLink()) historyView(true);});
  }
  async function orderFields(){
    var checkout = checkoutState();
    if (!checkout || state.mode!==checkout.mode) return {};
    var prices=new Map(checkout.prices);
    if (!state.cart.some(function(line){return prices.has(line.pid+":"+line.oi);})) return {};
    var device=key(false);
    var r=(await sbRpc("purchase_wait_list",{p_key:device})).find(function(row){return row.id===checkout.id;});
    if (!r || !r.can_load) throw new Error("wait expired");
    var matches=0;
    for (var line of state.cart){
      var price=prices.get(line.pid+":"+line.oi);
      if (price===undefined) continue;
      var offered=r.current.find(function(l){return l.pid===line.pid && l.oi===line.oi;});
      if (!offered || !offered.available || offered.price!==price || linePrice(line)!==price)
        throw new Error("wait offer changed");
      matches++;
    }
    return matches ? {purchaseWaitId:r.id,purchaseWaitKey:device} : {};
  }
  return {waiting:waiting,enabled:function(){return config.enabled;},refresh:refresh,bind:bind,
    cartHtml:cartHtml,banner:banner,draftCart:function(){draft(state.mode,state.cart,"구매 대기 신청");},
    addDraft:addDraft,orderFields:orderFields,linked:function(){var checkout=checkoutState(); return !!checkout && checkout.mode===state.mode;},
    clearOrder:function(){localStorage.removeItem(checkoutKey);}};
})();

var PurchaseWaitAdmin = (function(){
  "use strict";
  var received = {}, requestNumber=0;
  async function open(){
    var pane=$("#waitAdminData"), request=++requestNumber;
    pane.textContent="구매 대기 현황을 불러오고 있어요.";
    try {
      var data=await sbRpc("purchase_wait_admin",{});
      if (request!==requestNumber) return;
      var rate=data.confirmed ? (100*data.converted/data.confirmed).toFixed(1)+"%" : "—";
      var cutoff = function(days){return new Date(Date.now()+9*3600000-(days-1)*86400000).toISOString().slice(0,10);};
      var ids=new Set(data.demand.map(function(d){return d.pid;}).concat(data.trends.map(function(d){return d.pid;})));
      var demands=new Map(data.demand.map(function(d){return [d.pid,d];}));
      var modes=data.modes || {}, total=(modes.delivery || 0)+(modes.pickup || 0);
      pane.innerHTML='<div class="wait-metrics"><p>대기 고객 <b>' + data.active + '</b></p><p>전환율 <b>' + rate + '</b></p>'
        + '<p>전환 접수 금액 <b>' + money(data.sales) + '원</b></p><p>확정 후 미구매 <b>' + data.unconverted + '</b></p></div>'
        + '<p>배달 ' + (modes.delivery || 0) + '건 · 픽업 ' + (modes.pickup || 0) + '건' + (total ? ' · 배달 ' + Math.round(100*(modes.delivery || 0)/total) + '%' : '') + '</p>'
        + '<details><summary>시간대별 신청 · 푸시 처리 현황</summary><p>' + Object.entries(data.hours || {}).map(function(e){return e[0]+'시 '+e[1]+'건';}).join(' · ') + '</p>'
        + '<p>' + Object.entries(data.outbox || {}).map(function(e){return esc({queued:"대기",sending:"전송 중",sent:"완료",failed:"실패",skipped:"건너뜀"}[e[0]])+' '+e[1]+'건';}).join(' · ') + '</p></details>'
        + '<h3>매입 참고 · 입고 요청 순</h3><div class="wait-procure">' + Array.from(ids).map(function(pid){
          var d=demands.get(pid) || {}, p=byId(pid);
          var trend=data.trends.filter(function(t){return t.pid===pid;});
          var qty=function(days){return trend.filter(function(t){return t.demand_day>=cutoff(days);}).reduce(function(s,t){return s+t.qty;},0);};
          return '<article class="wait-card"><b>' + esc(p ? p.name : pid) + '</b><p>대기 ' + (d.wanted || 0) + ' · 입고 요청 ' + (d.restock || 0)
            + ' · 판매 가능 ' + (d.stock ?? "미등록") + '</p><p>최근 7일 ' + qty(7) + ' · 30일 ' + qty(30)
            + ' · 7일 일평균 ' + (qty(7)/7).toFixed(1) + '</p>'
            + (trend.length ? '<details><summary>일별 수요</summary><ul>' + trend.map(function(t){
              return '<li>' + esc(t.demand_day) + ' · ' + t.qty + '</li>';
            }).join('') + '</ul></details>' : '')
            + '<label>실제 입고 수량 <input type="number" min="0" max="999999" data-wait-received="' + esc(pid)
            + '" value="' + esc(received[pid] ?? "") + '"></label>' + (d.received==null?"":'<p>직전 확정 입고 '+d.received+'</p>') + '</article>';
        }).join("") + '</div>';
    }catch(e){ if (request===requestNumber) pane.textContent="구매 대기 현황 조회 실패. 관리자 권한과 연결을 확인해 주세요."; }
  }
  function bind(){
    $("#waitAdminRefresh").addEventListener("click",open);
    $("#waitAdminData").addEventListener("input",function(e){
      var pid=e.target.dataset.waitReceived;
      if (!pid) return;
      if (e.target.value==="") delete received[pid];
      else received[pid]=Number(e.target.value);
    });
    $("#waitPublish").addEventListener("click",async function(e){
      var button=e.currentTarget;
      if (!confirm("현재 저장된 판매 가격과 재고로 구매 대기 결과를 확정할까요?")) return;
      button.disabled=true;
      try {
        if (typeof catSave !== "undefined" && (catSave.busy || catSave.pending.length)){
          toast("상품 변경 저장이 끝난 다음 다시 눌러 주세요"); return;
        }
        var r=await sbRpc("purchase_wait_publish",{p_received:received});
        received={};
        toast(r.already ? "이미 판매 확정한 회차예요" : r.confirmed + "건의 판매 정보를 확정했어요");
        await open();
      }catch(err){ toast("판매 확정 실패 · 가격과 재고는 그대로입니다"); }
      finally {button.disabled=false;}
    });
  }
  return {open:open,bind:bind};
})();
