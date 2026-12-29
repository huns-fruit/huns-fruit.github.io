/* guide.js — 안내 페이지의 '지금 살 수 있는 상품'. 소매몰 상품표를 읽기만 한다.
   못 읽으면 목록을 숨긴 채로 두고, 옛 가격은 보여 주지 않는다. */
(function(){
  "use strict";
  var box = document.getElementById("live"); if (!box) return;
  var KIND = {
    strawberry: function(p){ return /딸기/.test(p.name); },
    apple: function(p){ return /사과|시나노골드|부사/.test(p.name) && !/파인애플/.test(p.name); },
    pear: function(p){ return /(신고|추황|나주)?배$/.test(p.name) && !/양배추|알배/.test(p.name); },
    tangerine: function(p){ return /귤|한라봉|천혜향|레드향|황금향/.test(p.name); },
    all: function(p){ return (p.cats || []).indexOf("fruit") > -1; }
  };
  function price(p){ // 소매몰 deliveryPriceOf 와 같은 순서
    var c = danguNightDeal(p.id) || CLEARANCE[p.id], t = koreanStamp();
    if (c && c.from && !(t >= c.from && t < c.to)) c = null;
    return c ? c.price : singlePrice(p, ov(p.id));
  }
  function rows(kind){
    return PRODUCTS.filter(function(p){
      return KIND[kind](p) && !p.opts && productAvailable(p) && !coreIsSold(p, function(x){ return catalogStock(x, ov(x.id)); });
    }).map(function(p){ return {id:p.id, name:p.name, unit:p.unit, origin:p.origin, price:price(p)}; });
  }
  window.HunineGuide = {rows:rows};
  function draw(){
    return corePullCatalogValue(8000).then(function(doc){
      if (!doc) throw new Error("no catalog");
      state.catalog = doc.items;
      var list = rows(box.dataset.kind), ul = document.getElementById("liveList");
      ul.textContent = "";
      list.forEach(function(r){
        var li = document.createElement("li"), a = document.createElement("span"), b = document.createElement("b");
        a.textContent = r.name + " " + r.unit + " (" + r.origin + ")";
        b.textContent = r.price.toLocaleString("ko-KR") + "원";
        li.append(a, b); ul.append(li);
      });
      document.getElementById("liveAt").textContent = koreanStamp() + " 기준 배달 가격입니다. 주문 화면의 가격이 우선합니다.";
      box.hidden = !list.length;
    }).catch(function(){ box.hidden = true; });
  }
  /* 상품표는 첫 화면이 지금 쓰는 버전을 그대로 따라간다. 가격을 배포할 때 안내 페이지를 고치지 않아도 된다. */
  function load(src){
    return new Promise(function(done, fail){
      var s = document.createElement("script"); s.src = src; s.onload = done; s.onerror = fail; document.head.append(s);
    });
  }
  fetch("/", {cache:"no-store"}).then(function(r){ return r.text(); }).then(function(html){
    var core = /js\/core\.js\?v=[\w-]+/.exec(html), cat = /js\/catalog\.js\?v=[\w-]+/.exec(html);
    if (!core || !cat) throw new Error("no version");
    return load("/" + core[0]).then(function(){ return load("/" + cat[0]); });
  }).then(function(){
    draw();
    setInterval(function(){ if (!document.hidden) draw(); }, 300000);
    document.addEventListener("visibilitychange", function(){ if (!document.hidden) draw(); });
  }).catch(function(){ box.hidden = true; });
})();
