/* catalog.js — 상품 목록 · 사진 경로 · 카테고리 (손님·사장님 공용)
   사진은 assets/img/*.webp 파일. HTML 안에 base64 로 넣지 않습니다. */
/* 상품 사진 — 단일 HTML 안 base64(471KB)였던 35장을 파일로 분리 (lazy loading 실제 동작) */
var IMG = {
  tomatoBag1226: "assets/img/tomato-bag-1226.jpg",
  daebongTen1226: "assets/img/daebong-10-1226.jpg",
  gyeongsanFuji: "assets/img/gyeongsan-fuji-1219.jpg",
  namhaecho: "assets/img/namhaecho-1219.jpg",
  cherryTomato1208: "assets/photos/cherry-tomato-2kg-1208.webp",
  strawberry: "assets/photos/strawberry.webp?v=20261125-sale1",
  tangerine: "assets/photos/tangerine.webp?v=20261125-sale1",
  goldenhwang: "assets/photos/goldenhwang.webp?v=20261125-sale1",
  apple: "assets/photos/apple.webp?v=20261125-sale1",
  banana: "assets/photos/banana.webp?v=20261125-sale1",
  cabbage: "assets/photos/cabbage.webp?v=20261125-sale1",
  fig: "assets/photos/fig.webp?v=20261125-sale1",
  persimmon: "assets/photos/persimmon.webp?v=20261125-sale1",
  daebong: "assets/photos/daebong.webp?v=20261125-sale1",
  watermelon: "assets/photos/watermelon.webp?v=20261201-wm1",
  kiwi: "assets/photos/kiwi.webp?v=20261125-sale1",
  mango: "assets/photos/mango.webp?v=20261125-sale1",
  shine: "assets/photos/shine.webp?v=20261125-sale1",
  pineapple: "assets/photos/pineapple.webp?v=20261125-sale1",
  jujube: "assets/photos/jujube.webp?v=20261125-sale1",
  chestnut: "assets/photos/chestnut.webp?v=20261125-sale1",
  blueberry: "assets/photos/blueberry.webp?v=20261125-sale1",
  campbell: "assets/photos/campbell.webp?v=20261125-sale1",
  pomegranate: "assets/photos/pomegranate.webp?v=20261125-sale1",
  orange: "assets/photos/orange.webp?v=20261125-sale1",
  tomato: "assets/photos/tomato.webp?v=20261125-sale1",
  cheonggat: "assets/photos/cheonggat.webp?v=20261125-sale1",
  altari: "assets/photos/altari.webp?v=20261125-sale1",
  daepa: "assets/photos/daepa.webp?v=20261125-sale1",
  aehobak: "assets/photos/aehobak.webp?v=20261125-sale1",
  buchu: "assets/photos/buchu.webp?v=20261125-sale1",
  cheongyang: "assets/photos/cheongyang.webp?v=20261125-sale1",
  kkwari: "assets/photos/kkwari.webp?v=20261125-sale1",
  potato: "assets/photos/potato.webp?v=20261125-sale1",
  carrot: "assets/photos/carrot.webp?v=20261125-sale1",
  mu: "assets/photos/mu.webp?v=20261125-sale1",
  onion: "assets/photos/onion.webp?v=20261125-sale1",
  lettuce: "assets/photos/lettuce.webp?v=20261125-sale1",
  sangchu: "assets/photos/sangchu.webp?v=20261125-sale1",
  perilla: "assets/photos/perilla.webp?v=20261125-sale1",
  egg: "assets/photos/egg.webp?v=20261125-sale1"
};

function P(o){ return o; }

/* ── 남은 수량(stock) 표기 기준 ──
   stock 은 '사장님이 직접 잡는 한정 수량'이다. 5 이하일 때만 손님 화면에 `오늘 N팩 남음` 배지가 뜬다.
   매일 들여오는 상시 품목(딸기·귤·사과·블루베리 등)은 여유 있는 수량으로 두어
   실제로 임박하지 않았는데 `2팩 남음` 같은 경고가 뜨지 않게 한다(2026-11-23 사장님 지적).
   품절·임박을 알리고 싶으면 사장님 페이지에서 그 품목의 남은 수량을 직접 낮추면 된다. */

var SALE_DATE = "2026-11-24";
var STRAWBERRY_BOX = "strawberry-box-20261125";

function koreanDateKey(date){
  return new Date((date || new Date()).getTime() + 9 * 3600000).toISOString().slice(0, 10);
}

function saleStarted(){ return koreanDateKey() >= SALE_DATE; }

/* ── 사장님이 채팅으로 바꾼 가격 (손님·사장님 화면 공용) ──
   공용 DB에 예전 가격(was)이 그대로 남아 있으면 새 가격으로 보여 준다.
   사장님 페이지에서 다른 값으로 고치면 그 값이 이긴다.
   (2026-11-27 밤 사장님: 애호박 1,500 · 무 2,500 · 흙쪽파 2,000 · 대파 1,000)
   ※ 예전엔 손님 화면에만 있어서 사장님 화면 가격(무 2,000·흙쪽파 3,000)과 손님이 내는 가격이 달랐다. */
var PRICE_SUPERSEDE = {
  "aehobak": {was:1000, price:1500},
  "mu":      {was:2000, price:2500},
  "jjokpa":  {was:3000, price:2000},
  "daepa":   {was:1000, price:2000},
  /* 대봉감 4kg 12/1 세일 9,900원 — 공용 DB 에 사장님 페이지로 잡아 둔 12,800원(11/29 revision)이 남아 있어
     그대로 두면 손님 화면에 12,800원이 뜨다. DB 가 아래 옛 가격 그대로일 때만 9,900원을 쓰고,
     사장님이 페이지에서 다른 값으로 고치면 그 값이 이긴다. */
  "daebong-gift": {was:[15000,12800], price:9900},
  "tangerine-seogwipo-s": {was:18800, price:16800},
  "strawberry-4x5": {was:[7900,8500,13800], price:6900},
  "strawberry-3x5": {was:[9900,11800], price:8500},
  "strawberry-3x4-2dan": {was:[9900,11800,12800,13800], price:9000},
  "strawberry-schi-1kg": {was:[22800,23800,24800,21800], price:22800},
  "tomato": {was:15000, price:25000}
};
/* 옵션 없는 상품의 한 개 가격 — o = 사장님이 고친 값(공용 DB) */
/* 11/29 저녁 확정 가격표: 기존 DB 가격만 초기화하고 이후 관리자 수정은 그대로 적용한다. */
var PRICE_REVISION = "20261129-retail2";
function singlePrice(p, o){
  // 양상추 박스는 21시부터 계속 41,000원. 그 전까지만 종전 가격을 적용한다.
  if (p.id === "lettuce-case-1204" && koreanStamp() < DANGU1222_FROM) return 45000;
  var night = danguNightDeal(p.id);
  if (night) return night.price;
  /* 공용 DB 에 예전 가격(was)이 그대로 남아 있으면 코드에 적어 둔 새 가격을 보여 준다 (was 는 값 하나 또는 여럿) */
  if (o.priceExplicit === true && typeof o.price === "number" && o.price > 0) return o.price;
  var s = PRICE_SUPERSEDE[p.id];
  if (s && typeof o.price === "number"){
    var olds = Array.isArray(s.was) ? s.was : [s.was];
    if (olds.indexOf(o.price) > -1) return s.price;
  }
  return (o.priceRevision === PRICE_REVISION && typeof o.price === "number" && o.price > 0) ? o.price : (typeof DANGU1223_REGULAR !== "undefined" && koreanStamp() >= DANGU1223_FROM && DANGU1223_REGULAR[p.id] || p.price);
}
function optionPrice(p, o, oi){
  var v = (o.opts || [])[oi];
  return (o.priceRevision === PRICE_REVISION && typeof v === "number" && v > 0) ? v : p.opts[oi].price;
}
/* ── 포장(매장픽업) 행사가 (2026-11-30 사장님) ──
   사장님 페이지에서 품목별로 '포장가'를 넣으면, 손님이 포장을 고를 때만 그 가격으로 계산한다.
   o.pickup = 옵션 없는 상품의 포장가, o.pickupOpts = 옵션별 포장가 배열 (비어 있으면 행사 없음).
   배달 가격보다 싸야만 적용한다 (같거나 비싸면 무시). 없으면 null. */
function pickupPriceOf(p, o, oi, deliveryPrice){
  if (!p) return null;
  o = o || {};
  var v = p.opts ? (o.pickupOpts || [])[oi] : o.pickup;
  v = Number(v);
  if (!isFinite(v) || v <= 0) return null;
  v = Math.round(v);
  return (deliveryPrice && v >= deliveryPrice) ? null : v;
}
/* 2026-12-01: 옛 3팩 블루베리(blueberry)를 내리고 칠레산 1팩(blueberry-chile)을 새 id 로 넣었다.
   blueberry 에 걸려 있던 강제 품절 규칙도 같이 없앴다 — 옛 상품은 endsOnSale 로 이미 판매 종료다. */
function catalogStock(p, o){
  if (typeof o.stock === "number") return o.stock;
  if (typeof p.stock === "number") return p.stock;
  return null;
}

/* 한국 시간 "YYYY-MM-DD HH:MM" — 시간 정해 둔 상품(availTo)용 */
function koreanStamp(date){
  return new Date((date || new Date()).getTime() + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");
}
function productAvailable(p){
  var started = saleStarted();
  var today = koreanDateKey();
  var stamp = koreanStamp();
  if (dangu1219On(stamp) && p.id && p.id.indexOf("strawberry") !== -1 && !DANGU1219_DEALS[p.id]) return false;
  return !(p.retailHiddenFrom && stamp >= p.retailHiddenFrom && stamp < p.retailHiddenUntil)
    && !(p.retailHiddenWindows || []).some(function(w){ return stamp >= w[0] && stamp < w[1]; })
    && (!p.retailAvailableFrom || stamp >= p.retailAvailableFrom)
    && (!p.startsOnSale || started) && (!p.endsOnSale || !started)
    && (!p.startsOnDate || today >= p.startsOnDate)
    && (!p.endsOnDate || today <= p.endsOnDate)
    && (!p.availTo || koreanStamp() < p.availTo);
}

var PRODUCTS = [
  P({id:"dried-persimmon-3pack-1210", name:"감말랭이", unit:"3팩 · 1세트", cats:["deal","fruit"], badges:[["행사","hot"]], desc:"감말랭이 3팩 묶음 행사", price:9900, tags:["감말랭이","감","3팩"]}),
  /* 12/3 매장 픽업 특가 · 판매 수량은 공용 DB에서 관리 */
  P({"id":"strawberry-chungju-4x6-1203","name":"충주 1단 딸기","unit":"500g · 1팩","img":"strawberry","price":7900,"origin":"충주","availTo":"2026-12-08 00:00","tags":["딸기","충주","4x6"],"cats":["fruit","deal"],"stock":20,"badges":[["특가","hot"]]}),
  P({"id":"tangerine-wimi-m","name":"위미귤","unit":"5kg · 1박스","img":"tangerine","price":16800,"origin":"제주 위미","tags":["귤","감귤","위미"],"cats":["fruit","deal"],"stock":50,"badges":[["특가","hot"]]}),
  P({"id":"tangerine-gyullo-s-1203","name":"귤로장생","unit":"5kg · S · 1박스","img":"tangerine","price":19800,"tags":["귤","감귤","귤로장생"],"cats":["fruit","deal"],"stock":20,"badges":[["특가","hot"]]}),
  /* ── 12/2 저녁 딸기 가격 및 품목 업데이트 ── */
  P({id:"strawberry-won-3x3x4", name:"원형딸기 2번", unit:"500g · 1팩", cats:["fruit","deal"], img:"strawberry", grade:"normal", badges:[["특가","hot"]],
     origin:"국내산", desc:"원형딸기 2번 · 500g 한 팩", price:7900,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","원형","3x3","3x4"]}),
  P({id:"strawberry-won-3x4x5", endsOnSale:true, name:"원형 딸기 3×4~5", unit:"500g · 1팩", cats:["fruit"], img:"strawberry", grade:"normal",
     origin:"국내산", desc:"원형 딸기 3×4~5 크기 · 500g 한 팩", price:13800,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","원형","3x4","3x5"]}),
  P({id:"strawberry-4x5", name:"하동 딸기 4×5", unit:"500g · 1팩", cats:["fruit","deal"], img:"strawberry", grade:"normal", badges:[["특가","hot"]],
     origin:"하동", desc:"4×5 크기 · 500g 한 팩", price:6900,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","4x5"]}),
  P({id:"strawberry-3x4-2dan", name:"딸기 3×4 (행사용)", unit:"500g · 1팩", cats:["fruit","deal"], img:"strawberry", grade:"normal", badges:[["행사","hot"]],
     origin:"국내산", desc:"3×4 크기 · 500g 한 팩", price:9000,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","3x4"]}),
  P({id:"strawberry-3x4-n", endsOnSale:true, name:"딸기 3×3", unit:"500g · 1팩", cats:["fruit"], img:"strawberry", grade:"normal",
     origin:"국내산", desc:"3×3 크기 · 500g 한 팩", price:9900, maxQty:2, badges:[["1인 2팩 제한","hot"]],
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","3x3"]}),
  P({id:"strawberry-3x5", name:"딸기 3×5 (행사용)", unit:"500g · 1팩", cats:["fruit","deal"], img:"strawberry", grade:"normal", badges:[["행사","hot"]],
     origin:"하동/논산", desc:"금실 딸기 3×5 크기 · 500g 한 팩", price:8500,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","3x5"]}),
  P({id:"strawberry-schi-1kg", name:"스치딸기 2번 (디저트가게용)", unit:"1kg", cats:["fruit"], img:"strawberry", grade:"normal",
     origin:"국내산", desc:"디저트가게용 스치딸기 2번 · 1kg", price:22800,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","스치"]}),

  P({id:"strawberry-schi-1kg-clearance-1202", name:"스치딸기 2번 떨이", unit:"1kg", cats:["fruit","deal"], img:"strawberry", badges:[["떨이","hot"]], origin:"국내산", desc:"스치딸기 2번 떨이 · 1kg", price:15000, tags:["딸기","스치"]}),

  P({id:"chestnut-1kg-1201", pickupOnly:true, name:"밤", unit:"1kg", cats:["fruit"], img:"chestnut", price:7000, desc:"또 가져왔다!", tags:["밤"]}),
  P({id:"hongmaehyang-3kg", name:"홍매향", unit:"3kg", cats:["fruit"], price:18000, tags:["홍매향","귤"]}),
  P({id:"hallabong-3kg-11-1209",name:"한라봉",unit:"3kg · 11수",price:15000,origin:"국내산",cats:["fruit"],tags:["한라봉","감귤","만감류"]}),
  P({id:"hallabong-3kg-8-1209",name:"한라봉",unit:"3kg · 8수",price:19800,origin:"국내산",cats:["fruit"],tags:["한라봉","감귤","만감류"]}),
  P({id:"redhyang-3kg-11-1209",name:"레드향",unit:"3kg",price:23800,origin:"국내산",cats:["fruit"],tags:["레드향","감귤","만감류"]}),
  P({id:"cheonhyehyang-3kg-10-1209",name:"천혜향",unit:"3kg",price:29800,origin:"국내산",cats:["fruit"],tags:["천혜향","감귤","만감류"]}),
  P({id:"king-goldkiwi-8-1221", name:"왕골드키위", unit:"8개", stockUnit:"묶음", origin:"국내산", cats:["fruit"], price:9900, tags:["왕 골드키위","골드 키위","키위"]}),
  P({"id":"goldkiwi-local-3kg-1211","name":"국내산 골드키위","unit":"3kg · 1박스","cats":["fruit"],"img":"kiwi","origin":"국내산","price":8500,"tags":["키위","골드키위","3kg"],"tip":"조금 더 후숙해서 드시면 좋아요"}),
  P({id:"goldkiwi-local-5kg", name:"국내산 골드키위", unit:"5kg", cats:["fruit"], img:"kiwi", origin:"국내산", price:25000, tags:["키위","골드키위"]}),
  P({id:"lemon-115", name:"레몬", unit:"115과", cats:["fruit"], price:45000, tags:["레몬"]}),

  /* ── 수박 3종 — 12/1(화) 세일 (2026-11-30 밤 사장님 스레드 가격표) ──
     B급 1통 9,900 · 정품 5.5kg 1통 15,000 · 정품 6.5kg 1통 18,000. 딸기 5종 바로 다음에 노출한다 (12/1 사장님: 오늘의 행사는 딸기가 맨 처음).
     따로 잡은 수량은 없다 — 남은 수량은 사장님이 사장님 페이지에서 직접 고친다. */
  P({id:"watermelon-b", name:"B급 수박", unit:"1통", cats:["fruit","deal"], img:"watermelon", grade:"B",
     badges:[["행사","hot"]], origin:"국내산", desc:"겉에 흠집이 조금 있지만 달고 시원한 B급 수박", price:9900,
     tags:["수박","B급수박"]}),
  P({id:"watermelon-55", name:"정품 수박 5.5kg", unit:"1통", cats:["fruit","deal"], img:"watermelon", grade:"A",
     badges:[["행사","hot"]], origin:"국내산", desc:"속이 꽉 찬 정품 수박 5.5kg", price:15000,
     tags:["수박","정품수박"]}),
  P({id:"watermelon-65", name:"정품 수박 6.5kg", unit:"1통", cats:["fruit","deal"], img:"watermelon", grade:"A",
     badges:[["행사","hot"]], origin:"국내산", desc:"묵직하고 꽉 찬 정품 수박 6.5kg", price:18000,
     tags:["수박","정품수박"]}),

  /* 4만 원 딸기 행사는 2026-11-25 사장님 지시로 종료 — 판매 내리고 남은 수량 0(품절)으로 둔다.
     다시 열 때는 endsOnSale 을 빼고 stock 을 채우면 된다. */
  P({id:STRAWBERRY_BOX, name:"딸기 2kg 특가", unit:"1박스 · 4팩 · 3×4", endsOnSale:true,
     cats:["deal","fruit"], img:"strawberry", price:40000, stock:0,
     badges:[["50박스 한정","hot"]], desc:"포장 단독 구매 가능 · 배달은 다른 상품 15,000원 이상 함께 주문"}),
  /* ── 11/29(일) 스레드 특가 13종 ── 2026-11-28 밤 사장님이 불러 준 순서 그대로
     '오늘의 행사'와 상품 목록 맨 위에 노출한다. 남은 수량은 사장님이 직접 고치므로 여기서 잡지 않는다.
     양배추·고구마는 assets/img 에 맞는 사진이 아직 없어 사진 없이 올린다(사진이 들어오면 img 를 채우면 된다). */
  P({id:"emperor", name:"중문 황제귤", unit:"5kg · M", cats:["fruit"], img:"tangerine", grade:"A",
     badges:[["프리미엄","gift"]], origin:"제주 중문", desc:"중문 명품 귤 M 사이즈", price:35000, tags:["귤 감귤"]}),
  P({id:"tangerine-haesol-ozbe-s", name:"해솔/오즈베귤", unit:"S · 1박스", cats:["fruit"], img:"tangerine", desc:"중문 황제귤급 품질", price:36000, tags:["귤","감귤"]}),
  P({id:"tangerine-dalgona", name:"달고나 귤", unit:"5kg", cats:["fruit","deal"], img:"tangerine", grade:"A", badges:[["수량 한정","hot"]], desc:"A급 · 품질보증", price:18800, tags:["귤","감귤"]}),
  P({id:"tangerine-gyullo-5kg", name:"귤로장생 귤", unit:"5kg", cats:["fruit"], img:"tangerine", grade:"A", desc:"5kg 정품", price:19800, tags:["귤","감귤"]}),
  P({id:"tangerine-home-2l", name:"행사용 귤", unit:"5kg · 2L", cats:["deal","fruit"], img:"tangerine",
     grade:"B", origin:"제주산", price:9900, badges:[["특가","hot"]], tags:["귤 감귤"]}),
  P({id:"tangerine-seogwipo-m", name:"서귀포 감귤 B급", unit:"5kg · M", cats:["fruit"], img:"tangerine",
     grade:"B", origin:"제주 서귀포", price:12800, startsOnSale:true}),
  P({id:"tangerine-seogwipo-s", name:"서귀포 감귤 B급", unit:"5kg · S", cats:["fruit"], img:"tangerine", grade:"B", origin:"제주 서귀포", price:16800, tags:["귤 감귤"]}),
  P({id:"apple-15", name:"안동 부사사과", unit:"20개", cats:["fruit"], img:"apple", grade:"normal",
     origin:"안동", desc:"가정용 20개", price:7900, tip:"흐르는 물에 씻어 껍질째 드세요", tags:["사과 부사"]}),
  /* 2026-12-01 저녁: 단감 20알 7,900원 */
  P({id:"persimmon-10kg-1202", name:"단감", unit:"10kg · 1박스", cats:["deal","fruit"], img:"persimmon", badges:[["특가","hot"]], origin:"국내산", desc:"단감 10kg 한 박스", price:12800, tags:["감","단감"]}),
  P({id:"persimmon", name:"부유 단감", unit:"20알", cats:["fruit"], img:"persimmon", grade:"home",
     badges:[["정품","fresh"]], origin:"국내산", desc:"아삭한 부유 단감 20알", price:7900, tags:["감 부유"]}),
  P({id:"banana-deal", name:"바나나", unit:"1송이", cats:["deal"], img:"banana", grade:"normal",
     badges:[["행사","hot"]], origin:"베트남/필리핀산", desc:"일반 바나나 · 1송이 1,000원", price:1000, stock:8,
     tip:"노랗게 익으면 냉장 보관하세요", tags:["일반 바나나 행사"]}),
  P({id:"banana-brand", name:"행사용 바나나", unit:"1송이", cats:["fruit"], img:"banana", grade:"A", price:2500, tags:["바나나", "행사용 바나나"]}),
  P({id:"pineapple-deal", name:"감숙왕 파인애플", unit:"2통", cats:["fruit","deal"], img:"pineapple", grade:"home",
     badges:[["행사","hot"]], origin:"필리핀산", desc:"달콤한 감숙왕 파인애플 2통 · 행사가", price:5000, tags:["파인애플","파인"],
     tip:"뒤집어 하루 두면 더 달아져요"}),
  P({id:"dragonfruit-white-4-1127", name:"화이트 용과", get unit(){ return koreanDateKey() >= "2026-12-04" ? "5개" : "4개"; }, cats:["fruit"],
     badges:[], origin:"베트남산", price:9900, tags:["용과 드래곤후르츠"]}),
  P({id:"newstein", name:"윤홍희 뉴스틴 포도", unit:"2kg", cats:["fruit"], img:"shine", grade:"A",
     badges:[], origin:"국내산", desc:"샤인머스켓과 비슷한 포도 · 망고스틴 맛과 식감", price:5000, tags:["포도 샤인 뉴스틴"],
     tip:"망고스틴을 연상시키는 맛과 식감! 샤인머스켓과 비슷한 포도 · 당도 자신!"}),
  P({id:"shine-3kg-7", name:"샤인머스켓", unit:"3kg · 6수", cats:["deal","fruit"], img:"shine",
     badges:[["특가","hot"]], price:9900, tags:["포도 샤인머스켓"]}),
  P({id:"bansee-25-deal-1127", name:"반시", unit:"2.5kg · S", cats:["deal","fruit"], img:"persimmon",
     badges:[["특가","hot"]], origin:"국내산", price:5000, tags:["감 홍시"]}),
  P({id:"cabbage-yang-1", name:"양배추", unit:"1망", cats:["veg","deal"],
     badges:[["행사","hot"]], origin:"국내산", price:5000, tags:["양배추"]}),
  P({id:"sweetpotato-kkulbam-10kg", endsOnSale:true, name:"고구마 (꿀밤)", unit:"소 · 10kg", cats:["veg","deal"],
     badges:[["행사","hot"]], origin:"국내산", price:7900, tags:["고구마","꿀밤고구마"]}),

  /* ── 11/28 가격 (2026-11-27 밤 사장님) ── 흑토마토, 샤인머스켓 2kg 3수.
     이 자리에 있던 딸기(킹스베리·3×4 A급·3×4 일반·스치딸기)는 11/29 가격표로 새로 깐 '과일' 쪽 딸기 7종으로 옮겼다. */
  P({id:"strawberry-kings", endsOnSale:true, name:"딸기 킹스베리", unit:"1팩", cats:["fruit","deal"], img:"strawberry", grade:"A",
     badges:[["프리미엄","hot"]], origin:"국내산", desc:"큼직한 킹스베리 1팩", price:16800,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","킹스베리"]}),
  P({id:"strawberry-3x4-a", endsOnSale:true, name:"딸기 3×4 A급", unit:"1팩", cats:["fruit","deal"], img:"strawberry", grade:"A",
     badges:[["행사","hot"]], origin:"국내산", desc:"3×4 크기 A급 딸기 1팩", price:14800,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","3x4"]}),
  P({id:"shine-2kg-3", name:"샤인머스켓", unit:"2kg · 3수", cats:["deal","fruit"], img:"shine",
     origin:"국내산", desc:"2kg · 3수", price:9000, tags:["포도 샤인머스켓"]}),
  P({id:"tomato-5kg-23-home", name:"완숙 토마토", unit:"5kg · 2~3번", cats:["deal","fruit"], img:"tomato", grade:"home",
     badges:[["특가","hot"]], origin:"국내산", desc:"가정용 실속 5kg (2~3번과)", price:7900,
     tip:"상온에서 하루 두면 더 익어요", tags:["토마토"]}),

  /* ── 11/27 특가 ── 사장님이 불러 준 순서대로 '오늘의 행사'와 상품 목록 맨 위에 노출한다.
     endsOnDate 가 붙은 것은 11/27 하루 특가라 11/28 0시에 자동으로 내려간다.
     신고배·그린키위·샤인머스켓·애호박·단호박·왕란은 평소 가격과 같아 날짜 없이 행사 칸에 둔다. */
  P({id:"apple-5kg-deal-1127", name:"안동 부사사과", unit:"5kg (24~26알 가량)", cats:["deal","fruit"], img:"apple",
     badges:[["특가","hot"]], origin:"안동", price:9900, endsOnDate:"2026-11-27", tags:["사과 부사"]}),
  P({id:"singobae-10", name:"신고배", unit:"10개", cats:["deal","fruit"],
     badges:[["특가","hot"]], price:5000, tags:["신고배 배"]}),
  P({id:"greenkiwi", name:"그린키위", unit:"20알", cats:["deal","fruit"], img:"kiwi", grade:"home",
     badges:[["특가","hot"]], origin:"국내산", desc:"새콤한 그린키위 20알", price:8000, tags:["키위"]}),
  P({id:"danhobak", name:"단호박", unit:"1통", cats:["deal","veg"],
     badges:[["특가","hot"]], origin:"국내산", price:2000, tags:["호박 단호박"]}),
  P({id:"namhaecho-1219", name:"남해초", unit:"1단", cats:["veg"], img:"namhaecho", price:1500, tags:["남해초","시금치"]}),
  P({id:"aehobak", name:"애호박", unit:"1개", cats:["veg"], img:"aehobak", badges:[], origin:"국내산", desc:"1개", price:1500, tags:["호박"]}),
  P({id:"egg-king", name:"판없는 왕란", unit:"1판 (30구)", cats:["egg","deal"], img:"egg", grade:"home",
     badges:[["특가","hot"]], origin:"국내산", desc:"판 없이 알만 담은 왕란 30구", price:6000, tags:["계란 달걀 왕란"],
     tip:"냉장고 안쪽 칸에 두세요"}),

  /* ── 안동 부사사과 일반 신선행사 — 옵션 대신 상품으로 나눔 (2026-11-26 · 15개 상품은 11/29 특가에서 20알로 맨 위로 옮김) ── */
  P({id:"apple-10kg", name:"안동 부사사과", unit:"10kg · 한 상자", cats:["fruit"], img:"apple", grade:"normal",
     origin:"안동", price:20000, tip:"흐르는 물에 씻어 껍질째 드세요", tags:["사과 부사"]}),
  P({id:"apple-a-10kg", name:"안동 부사사과 A급", unit:"10kg · 품질보증", cats:["fruit"], img:"apple", grade:"A",
     origin:"안동", price:35000, tip:"흐르는 물에 씻어 껍질째 드세요", tags:["사과 부사"]}),

  /* ── 내일(11/26) 특가 5종 ── 딸기 5종 바로 다음에 노출한다 (12/1 사장님: 오늘의 행사는 딸기가 맨 처음).
     사과 10kg만 최소주문금액에서 빠지고(shop.js APPLE_DEAL_ID), 단감·토마토·반시·귤은 일반 상품처럼 최소주문금액에 들어간다. */

  /* 사과 10kg 특가 — 다른 상품 30,000원 이상 함께 주문해야 하고, 최소주문금액 계산에서는 빠진다 (shop.js APPLE_DEAL_ID) */
  P({id:"apple-10kg-deal", endsOnSale:true, name:"사과 10kg 특가", unit:"1박스 (10kg)", cats:["deal","fruit"], img:"apple",
     badges:[["특가","hot"],["최대 3박스","fresh"]], price:16800, stock:50, maxQty:3, endsOnDate:"2026-11-26", 
     desc:"다른 상품 30,000원 이상 함께 주문 시 구매 가능 · 1주문 최대 3박스", tags:["사과 부사"]}),

  P({id:"persimmon-5dai-deal", endsOnSale:true, name:"단감 5다이", unit:"10kg · 5다이", cats:["deal","fruit"], img:"persimmon",
     badges:[["특가","hot"]], origin:"국내산", desc:"아삭한 단감 10kg · 5다이 한 상자", price:15000, endsOnDate:"2026-11-26", tags:["감 단감"]}),

  P({id:"tomato-retail-23", name:"완숙 토마토", unit:"5kg · 2~3번", cats:["deal","fruit"], img:"tomato",
     badges:[["오늘 특가","hot"]], desc:"가격 거품 뺀 실속 5kg (2~3번과)", price:6900, endsOnDate:"2026-11-26", tags:["토마토"]}),

  P({id:"bansee-5kg-deal", endsOnSale:true, name:"반시", unit:"5kg", cats:["deal","fruit"], img:"persimmon",
     badges:[["특가","hot"]], origin:"국내산", desc:"부드럽게 익은 반시 5kg 특가", price:6900, endsOnDate:"2026-11-26", tags:["감 홍시"]}),

  /* ── 다른 행사 ── */

  P({id:"daebong-15", endsOnSale:true, name:"대봉감 가정용", unit:"15알", cats:["deal"], img:"daebong", grade:"C",
     badges:[["행사","hot"]], origin:"국내산", desc:"15알 행사 · 익혀 드세요", price:9900, tags:["감"]}),

  /* 2026-12-01 사장님 "블루베리 칠레산 1팩 5000" — 옛 3팩 상품은 판매 종료.
     새 id(blueberry-chile)로 넣어 공용 DB 에 남은 옛 3팩 가격·품절(재고 0)이 덮지 않게 한다. */
  P({id:"blueberry", endsOnSale:true, name:"블루베리", unit:"3팩", cats:["deal"], img:"blueberry", grade:"home",
     badges:[["행사","hot"]], origin:"칠레산", desc:"3팩 묶음 특가", price:9900, stock:0, tags:["베리"]}),

  P({id:"blueberry-chile", name:"블루베리", unit:"1팩", cats:["fruit","deal"], img:"blueberry", grade:"home",
     badges:[["행사","hot"]], origin:"칠레산", desc:"칠레산 블루베리 1팩 · 행사가", price:5000, tags:["베리","블루베리","칠레산"]}),

  /* ── 과일 ── */
  P({id:"strawberry-3x4", endsOnSale:true, name:"딸기 3×4 (예전 품목)", unit:"1팩", cats:["fruit","deal"], img:"strawberry", grade:"normal",
     badges:[["행사","hot"],["오늘입고","fresh"]], origin:"국내산", desc:"3×4 크기 딸기 1팩", price:11800, stock:30,
     tip:"냉장 2시간 뒤 드시면 더 달아요", tags:["딸기","3x4"]}),

  /* 무화과 2가지 — 가정용(실속) 5,900원 · A급(품질보증) 9,900원 */
  P({id:"fig", endsOnSale:true, name:"무화과 가정용", unit:"1kg", cats:["fruit"], img:"fig", grade:"home",
     badges:[["국내산","dom"]], origin:"국내산", desc:"실속 가정용 · 달콤한 무화과", price:5900, tags:["무화과"],
     tip:"냉장 1~2일 안에 드세요"}),

  P({id:"fig-a", endsOnSale:true, name:"무화과 A급", unit:"1kg", cats:["fruit"], img:"fig", grade:"A",
     badges:[["국내산","dom"]], origin:"국내산", desc:"엄선한 품질보증 · 선물에도 좋은 A급", price:9900, tags:["무화과"],
     tip:"냉장 1~2일 안에 드세요"}),

  P({id:"mango", name:"골드망고", unit:"4개", cats:["fruit","deal"], img:"mango", grade:"home",
     badges:[["행사","hot"]], origin:"태국산", desc:"4개 한 세트 · 오늘 행사가", price:9900, tags:["망고"]}),

  /* 대봉감 4kg — 12/1(화) 세일 9,900원 (2026-11-30 밤 사장님). 예전 선물용 15,000원에서 내림 */
  P({id:"daebong-10-1214", name:"대봉감", unit:"10개", origin:"국내산", cats:["fruit","deal"], img:"daebongTen1226", badges:[["특가","hot"]], price:7900, tags:["대봉감","대봉","감","대봉 10개"]}),
  P({id:"daebong-gift", name:"대봉감", unit:"4kg", cats:["fruit","deal"], img:"daebong", grade:"A",
     badges:[["행사","hot"]], origin:"국내산", desc:"후숙해서 달달하게 드시는 대봉감 4kg 세일", price:9900, tags:["감"]}),

  P({id:"hwanggeumhyang", name:"황금향", unit:"3kg", cats:["fruit","deal"], img:"goldenhwang", grade:"A",
     badges:[["행사","hot"]], origin:"제주산", desc:"새콤달콤 황금향 · 3kg 행사가", price:12800, tags:["귤 감귤"]}),

  P({id:"tangerine", endsOnSale:true, name:"제주 귤", unit:"5kg", cats:["fruit"], img:"tangerine", grade:"home",
     ogrades:["A","A","B","B"],
     badges:[], origin:"제주산", desc:"사이즈·품종 골라 담기", stock:40,
     tip:"한두 알 껍질을 벗겨 두었다 드세요",
     opts:[{label:"다우렁 M · 5kg", price:20000},
           {label:"유라조생 M · 5kg", price:30000},
           {label:"서귀포 B급 M · 5kg", price:12800},
           {label:"서귀포 B급 S/2S · 5kg", price:15000}],
     tags:["귤 감귤"]}),

  P({id:"tangerine-home-l", name:"가정용 감귤 B급", unit:"5kg · L", cats:["fruit"], img:"tangerine",
     grade:"B", origin:"제주산", price:9900}),
  P({id:"tangerine-small", name:"제주 감귤", unit:"5kg · S·2S", cats:["fruit"], img:"tangerine",
     origin:"제주산", price:15000, startsOnSale:true}),

  /* 반시 M 2.5kg 6,900원 — S 2.5kg(5,000원)와 함께 판다 (2026-12-01 사장님) */
  P({id:"bansee", name:"반시", unit:"2.5kg · M", cats:["fruit"], img:"persimmon", grade:"normal",
     badges:[], origin:"국내산", desc:"M 사이즈 2.5kg", price:6900, tags:["감 홍시"]}),

  P({id:"shine", name:"샤인머스켓", unit:"송이", cats:["fruit"], img:"shine", grade:"home",
     ogrades:["home","A","A"],
     badges:[], origin:"국내산", desc:"수·중량 골라 담기", tip:"씻지 말고 먹기 직전에 씻으세요",
     opts:[{label:"2kg · 4수", price:7900},
           {label:"3kg · A급", price:20000},
           {label:"4kg · 6수", price:20000}],
     tags:["포도 샤인머스켓"]}),

  P({id:"shine-3kg-4", name:"샤인머스켓", unit:"3kg · 4수", cats:["fruit"], img:"shine",
     price:16800, tags:["포도 샤인머스켓"]}),

  P({id:"pineapple", name:"파인애플", unit:"1통", cats:["fruit"], img:"pineapple", grade:"home",
     badges:[], origin:"필리핀산", desc:"1통 그대로", price:7500, tags:["파인애플"]}),

  P({id:"pomegranate", name:"석류", unit:"1통", cats:["fruit"], img:"pomegranate", grade:"home",
     badges:[], origin:"미국산", desc:"알 굵은 석류", price:5000, tags:["석류"]}),

  /* 옵션 3개짜리 사과는 2026-11-26 사장님 지시로 3개 상품(apple-15 · apple-10kg · apple-a-10kg)으로 나눴다.
     지난 주문·장바구니 기록 때문에 데이터만 남기고 판매는 내린다 (shop.js LEGACY_SPLITS 가 새 상품으로 옮겨 담는다). */
  P({id:"apple", endsOnSale:true, name:"안동 부사사과", unit:"15개", cats:["fruit"], img:"apple", grade:"home",
     ogrades:["home","home","A"],
     badges:[], origin:"안동", desc:"아삭한 안동 부사", stock:40, tip:"흐르는 물에 씻어 껍질째 드세요",
     opts:[{label:"15개", sub:"가정용", price:9900},
           {label:"10kg", sub:"한 상자", price:25000},
           {label:"A급 · 10kg", sub:"품질보증", price:35000, startsOnSale:true}],
     tags:["사과 부사"]}),

  P({id:"orange", name:"오렌지", unit:"1봉지", cats:["fruit"], img:"orange", grade:"home",
     badges:[], origin:"호주산", desc:"1봉지 특가", price:9900, tags:["오렌지"]}),


  P({id:"goldkiwi-local-12", name:"국내산 골드키위", unit:"20알", cats:["fruit"], img:"kiwi",
     badges:[], origin:"국내산", price:9900, tags:["키위"]}),

  P({id:"tomato", name:"완숙 토마토", unit:"5kg · 1번", cats:["fruit"], img:"tomato", grade:"home",
     badges:[], origin:"국내산", desc:"완숙 토마토 1번과", price:25000, tags:["토마토"],
     tip:"상온에서 하루 두면 더 익어요"}),
  /* 2026-12-01 사장님: 스테비아[복숭아향] 3팩 9,900원 신규 */
  P({id:"stevia-peach-3", name:"스테비아 [복숭아향]", unit:"3팩", cats:["fruit"], img:"tomato",
     badges:[], desc:"달콤한 복숭아향 스테비아 3팩", price:9900, tags:["스테비아","토마토","방울토마토","복숭아향"]}),

  /* ── 신선 채소 ── */
  P({id:"carrot-1kg-1202", name:"흙당근", unit:"1kg", cats:["veg"], img:"carrot", origin:"제주산", price:2000, tags:["당근"]}),
  P({id:"sangchu-2kg-1202", name:"상추", unit:"2kg", cats:["veg"], img:"sangchu", price:15000, tags:["상추"]}),
  P({id:"ssukgat-4kg-1202", name:"쑥갓", unit:"4kg", cats:["veg"], price:15000, tags:["쑥갓"]}),
  P({"id":"eggplant","name":"가지","unit":"1봉","cats":["veg"],"price":2000,"tags":["가지"]}),
  P({"id":"napa-mini","name":"알배기","unit":"1통","cats":["veg"],"price":2000,"tags":["알배기"]}),
  P({"id":"spinach","name":"시금치","unit":"1단","cats":["veg"],"price":5000,"tags":["시금치"]}),
  P({"id":"enoki-3","name":"팽이버섯","unit":"3개","cats":["veg"],"price":1000,"tags":["팽이버섯"]}),
  P({"id":"broccoli-local","name":"브로콜리","unit":"1개","cats":["veg"],"price":1500,"origin":"중국산","tags":["브로콜리"]}),
  P({"id":"king-oyster","name":"새송이버섯","unit":"1팩","cats":["veg"],"price":2000,"tags":["새송이버섯"]}),
  P({"id":"oyster-mushroom","name":"느타리버섯","unit":"1팩","cats":["veg"],"price":1500,"tags":["느타리버섯"]}),
  P({"id":"paprika","name":"파프리카","unit":"1팩","cats":["veg"],"price":2980,"tags":["파프리카"]}),
  P({"id":"seaweed-stem","name":"미역줄기","unit":"1팩","cats":["veg"],"price":1500,"tags":["미역줄기"]}),
  P({"id":"hongmaehyang-pack","name":"홍매향","unit":"1팩","cats":["fruit"],"price":8000,"tags":["홍매향"]}),
  P({id:"cabbage", endsOnSale:true, name:"배추", unit:"1망 · 55사이즈 정품", cats:["veg"], img:"cabbage",
     badges:[], origin:"국내산", desc:"김장 배추 1망", price:7900, tags:["배추 김장"],
     tip:"김장 배추는 4일 전 예약하세요"}),
  P({id:"cabbage-retail-deal", name:"행사용 배추", unit:"1망", cats:["veg","deal"], img:"cabbage",
     badges:[["행사","hot"]], price:5000, tags:["배추 김장"]}),
  /* 관파 1관 3,900원 — 12/1부터 일반 판매(배달·포장 모두) */
  P({id:"daepa-gwan-1130", name:"관파", unit:"1관", cats:["veg","deal"], img:"daepa", origin:"국내산",
     desc:"대파 1관", badges:[["행사","hot"]], price:3900, tags:["대파 파 관파 김장"]}),
  /* 알타리 C급 — 떨이·당일소진이라 배달하지 않고 매장 포장만 받는다 (2026-11-27 사장님 지시) */
  P({id:"altari", endsOnSale:true, name:"알타리", unit:"5단", cats:["veg"], img:"altari", origin:"국내산", grade:"C",
     desc:"5단 묶음 · C급 당일소진", badges:[["떨이","hot"]], price:9900, tags:["무 총각김치"]}),
  P({id:"cheonggat", name:"청갓", unit:"1단", cats:["veg"], img:"cheonggat", badges:[], origin:"국내산", desc:"1단", price:3000, tags:["청갓 갓 겉절이 김장"]}),
  P({id:"jjokpa", name:"흙쪽파", unit:"1단", cats:["veg"], img:"daepa", badges:[], origin:"국내산", desc:"흙 묻은 쪽파 1단", price:2000, tags:["쪽파 파 김장"]}),
  P({id:"byeongma", name:"병마", unit:"1kg", cats:["veg"],
     price:3000, startsOnSale:true}),
  P({id:"daepa", name:"대파", unit:"1단", cats:["veg"], img:"daepa", badges:[], origin:"국내산", desc:"1단", price:2000, stock:20, tags:["파"], tip:"뿌리째 세워 두면 오래가요"}),
  P({id:"buchu", name:"부추", unit:"1단", cats:["veg"], img:"buchu", badges:[], origin:"국내산", desc:"1단", price:4500, tags:["부추"]}),
  P({id:"cheongyang", name:"청양고추", unit:"1팩", cats:["veg"], img:"cheongyang", badges:[], origin:"국내산", desc:"매콤한 청양고추", price:2000, tags:["고추"]}),
  P({id:"kkwari", name:"꽈리고추", unit:"1팩", cats:["veg"], img:"kkwari", badges:[], origin:"국내산", desc:"1팩", price:3000, tags:["고추"]}),
  P({id:"potato", name:"감자", unit:"1봉지", cats:["veg"], img:"potato", badges:[], origin:"국내산", desc:"1봉지", price:3000, tags:["감자"]}),
  P({id:"carrot", name:"흙당근", unit:"1봉지", cats:["veg"], img:"carrot", badges:[], origin:"국내산", desc:"흙 묻은 당근", price:3500, tags:["당근"]}),
  P({id:"mu", name:"무", unit:"1개", cats:["veg"], img:"mu", badges:[], origin:"국내산", desc:"1개", price:2500, tags:["무"]}),
  /* 2026-12-01 사장님: 제주 콜라비 1개 1,000원 신규 */
  P({id:"kohlrabi-jeju", name:"제주 콜라비", unit:"1개", cats:["veg"], badges:[], origin:"제주산", desc:"아삭하고 달큰한 제주 콜라비 1개", price:1000, tags:["콜라비"]}),
  P({id:"onion", name:"양파", unit:"1봉 (1.5kg)", cats:["veg"], img:"onion", badges:[], origin:"국내산", desc:"1.5kg 봉", price:3980, tags:["양파"]}),
  P({id:"lettuce", name:"양상추", unit:"1통", cats:["veg"], img:"lettuce", badges:[], origin:"국내산", desc:"1통", price:2000, tags:["상추"]}),
  P({id:"sangchu", name:"상추", unit:"1봉지", cats:["veg"], img:"sangchu", badges:[], origin:"국내산", desc:"1봉지", price:2000, tags:["상추"]}),
  P({id:"perilla", name:"깻잎", unit:"1봉지", cats:["veg"], img:"perilla", badges:[], origin:"국내산", desc:"1봉지", price:1500, tags:["깻잎"], tip:"씻지 말고 냉장 보관하세요"}),
  /* 2026-12-01 오후 사장님: 두부·콩나물 이름·가격이 안 맞았던 것을 새 단가표로 바로잡고 다시 판다.
     기존 품목은 과거 주문을 위해 id 를 그대로 두고, 새 품목 4종(해천수 1kg · 강릉심해 900g/550g · 강릉두부 300g)을 더했다.
     새 품목의 원산지는 아직 받지 않아 비워 두었다. */
  P({id:"gangneung-tofu-850g", name:"강릉두부", unit:"850g", cats:["veg"], origin:"외국산(미국·캐나다·호주 등)", price:2700, tags:["두부","강릉두부"]}),
  P({id:"gangneung-tofu-domestic-300g", name:"강릉두부 국산", unit:"300g", cats:["veg"], origin:"국산", price:2900, tags:["두부","국산두부","강릉두부"]}),
  P({id:"gangneung-chodang-tofu-550g", name:"강릉초당두부", unit:"550g", cats:["veg"], origin:"외국산(미국·캐나다·중국 등)", price:2700, tags:["두부","초당두부"]}),
  P({id:"dotori-muk-400g", name:"도토리묵", unit:"400g", cats:["veg"], price:1300, tags:["묵","도토리묵"]}),
  P({id:"gangneung-soft-tofu-350g", name:"강릉순두부", unit:"350g", cats:["veg"], origin:"외국산(미국·호주·캐나다 등)", price:600, tags:["두부","순두부"]}),
  P({id:"gangneung-chodang-soft-tofu-400g", name:"강릉초당순두부", unit:"400g", cats:["veg"], origin:"외국산(미국·캐나다·중국 등)", price:1800, tags:["두부","순두부","초당순두부"]}),
  P({id:"haechunsu-tofu-1kg", name:"해천수 두부", unit:"1kg", cats:["veg"], price:2900, tags:["두부","해천수"]}),
  P({id:"gangneung-simhae-tofu-900g", name:"강릉심해 두부", unit:"900g", cats:["veg"], price:2900, tags:["두부","강릉두부","강릉심해두부"]}),
  P({id:"gangneung-simhae-tofu-550g", name:"강릉심해 두부", unit:"550g", cats:["veg"], price:2300, tags:["두부","강릉두부","강릉심해두부"]}),
  P({id:"gangneung-tofu-300g", name:"강릉두부", unit:"300g", cats:["veg"], price:1000, tags:["두부","강릉두부"]}),
  P({id:"haechunsu-tofu-3kg", name:"해천수 두부", unit:"3kg", cats:["veg"], origin:"외국산(미국·캐나다·호주 등)", price:6500, tags:["두부","해천수"]}),
  P({id:"kong-sari-sprouts-600g", name:"콩살이 콩나물", unit:"600g", cats:["veg"], origin:"외국산(중국·미국·캐나다 등)", price:1800, tags:["콩나물","콩살이"]}),
  P({id:"chamsari-sprouts-300g", name:"참살이 콩나물", unit:"300g", cats:["veg"], origin:"외국산(중국·미국·캐나다 등)", price:1000, tags:["콩나물","참살이"]}),
  P({id:"chamsari-domestic-sprouts-300g", name:"참살이 국산콩나물", unit:"300g", cats:["veg"], origin:"국산", price:1800, tags:["콩나물","국산콩나물","참살이"]}),
  P({id:"seasoned-soup-sprouts-340g", name:"양념스프담은 콩나물", unit:"340g", cats:["veg"], origin:"외국산(미국·중국·캐나다 등)", price:1600, tags:["콩나물","양념스프"]}),
  P({id:"chamsari-mung-sprouts-400g", name:"참살이 숙주", unit:"400g", cats:["veg"], origin:"외국산(중국·미얀마·페루 등)", price:1700, tags:["숙주","참살이"]}),

  /* ── 계란 (행사) ──
     계란 금액은 배달 최소주문금액(시내 3만 원·외곽 5만 원)에서 빠진다 (shop.js EGG_CAT).
     포장(매장픽업)은 최소주문이 없어 계란만 담아도 된다. */
  P({id:"egg-king-30", name:"왕란", unit:"1판 (30구)", cats:["egg"], img:"egg",
     badges:[], origin:"국내산", desc:"왕란 30구 1판", price:6000, tags:["계란 달걀 왕란"],
     tip:"냉장고 안쪽 칸에 두세요"}),
  P({id:"egg-large-20261125", name:"대란", unit:"1판 (30구)", cats:["egg"], img:"egg",
     origin:"국내산", price:5000, stock:4, startsOnSale:true}),
  P({id:"egg-xl-20261125", name:"특란", unit:"1판 (30구)", cats:["egg"], img:"egg",
     origin:"국내산", price:6000, startsOnSale:true}),
  P({id:"egg-xl", endsOnSale:true, name:"특란", unit:"1판 (30구)", cats:["egg"], img:"egg", badges:[], origin:"국내산", desc:"30구 1판", price:6000, stock:8, tags:["계란 달걀"], tip:"냉장고 안쪽 칸에 두세요"})
];

/* 12/4 저녁 소매몰 가격표 반영 */
var RETAIL_PRICE_SHEET_1204 = {
  "strawberry-won-3x3x4": {
    "name": "원형 딸기",
    "price": 7500,
    "desc": "500g 한 팩"
  },
  "strawberry-3x5": {
    "name": "행사 딸기 3×5",
    "price": 7900,
    "desc": "3×5 크기 · 500g 한 팩"
  },
  "strawberry-3x4-2dan": {
    "name": "행사 딸기 3×4",
    "price": 8500
  },
  "strawberry-schi-1kg": {
    "name": "일반 스치딸기",
    "price": 18800
  },
  "tangerine-home-2l": {
    "price": 7900
  },
  "tangerine-seogwipo-m": {
    "price": 9900
  },
  "tangerine-seogwipo-s": {
    "price": 12800
  },
  "apple-10kg": {
    "price": 25000
  },
  "daebong-gift": {
    "name": "대봉감 B급",
    "price": 7900,
    "grade": "home",
    "desc": "대봉감 B급 · 4kg"
  },
  "banana-brand": {
    "price": 2000
  },
  "greenkiwi": {
    "price": 9900
  },
  "daepa": {
    "price": 1000
  },
  "aehobak": {
    "price": 1000
  },
  "broccoli-local": {
    "price": 1000,
    "origin": "중국산"
  },
  "buchu": {
    "price": 6000
  },
  "cabbage-yang-1": {
    "price": 7900
  },
  "cabbage-retail-deal": {
    "name": "배추",
    "price": 9900,
    "desc": "배추 1망"
  },
  "daepa-gwan-1130": {
    "price": 7900
  },
  "lettuce": {
    "price": 3000
  },
  "paprika": {
    "unit": "1팩 · 빨간색 1개 + 노란색 1개",
    "price": 2980
  }
};
PRODUCTS.forEach(function(p){
  if (Object.prototype.hasOwnProperty.call(RETAIL_PRICE_SHEET_1204, p.id)) Object.assign(p, RETAIL_PRICE_SHEET_1204[p.id]);
});
PRODUCTS.push(
  P({"id":"strawberry-hadong-3x4-1204","name":"하동 딸기 3×4","unit":"500g · 1팩","price":9000,"cats":["fruit"],"img":"strawberry","origin":"하동","tags":["하동 딸기 3×4"]}),
  P({"id":"daebong-a-4kg-1204","name":"대봉감 A급","unit":"4kg","price":9900,"cats":["fruit"],"img":"daebong","tags":["대봉감 A급"]}),
  P({"id":"tomato-event-5kg-1204","name":"행사용 토마토","unit":"5kg · 1박스","price":19800,"cats":["fruit"],"img":"tomato","tags":["행사용 토마토"]}),
  P({"id":"tomato-lee-5kg-1204","name":"이길호 토마토","unit":"5kg · 1박스","price":25000,"cats":["fruit"],"img":"tomato","tags":["이길호 토마토"]}),
  P({"id":"garlic-scapes-cn-1204","name":"마늘쫑","unit":"1단","price":3500,"cats":["veg"],"origin":"중국산","tags":["마늘쫑"]}),
  P({"id":"green-bell-pepper-1kg-1204","name":"청피망","unit":"1kg","price":8500,"cats":["veg"],"tags":["청피망"]}),
  P({"id":"paprika-red-1kg-1204","name":"빨간파프리카","unit":"1kg","price":7500,"cats":["veg"],"tags":["빨간파프리카"]}),
  P({"id":"paprika-yellow-1kg-1204","name":"노란파프리카","unit":"1kg","price":7500,"cats":["veg"],"tags":["노란파프리카"]}),
  P({"id":"peeled-garlic-1kg-1204","name":"깐마늘","unit":"1kg","price":11800,"cats":["veg"],"tags":["깐마늘"]}),
  P({"id":"onion-n1-15kg-1204","name":"양파 1번","unit":"15kg · 1망","price":23800,"cats":["veg"],"tags":["양파 1번"]}),
  P({"id":"cheongyang-1kg-1204","name":"청양고추","unit":"1kg","price":7500,"cats":["veg"],"img":"cheongyang","tags":["청양고추"]}),
  P({"id":"napa-mini-case-1204","name":"알배기","unit":"1박스","price":20000,"cats":["veg"],"img":"cabbage","tags":["알배기"]}),
  P({"id":"king-oyster-2kg-1204","name":"새송이","unit":"2kg","price":12800,"cats":["veg"],"tags":["새송이"]}),
  P({"id":"bokchoy-case-1204","name":"청경채","unit":"1박스","price":18000,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["청경채"]}),
  P({"id":"lettuce-case-1204","name":"양상추","unit":"1박스","price":35000,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["양상추"]}),
  P({"id":"red-cabbage-case-1204","name":"적채","unit":"1박스","price":20000,"cats":["veg"],"tags":["적채"]}),
  P({"id":"carrot-cn-case-1204","name":"수입당근","unit":"1박스","price":9900,"cats":["veg"],"origin":"중국산","tags":["수입당근"]}),
  P({"id":"paprika-red-case-1204","name":"빨간 파프리카","unit":"1박스","price":28000,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["빨간 파프리카"]}),
  P({"id":"paprika-yellow-case-1204","name":"노란 파프리카","unit":"1박스","price":29000,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["노란 파프리카"]}),
  P({"id":"sprouts-curly-case-1204","name":"곱슬이","unit":"1박스","price":3500,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["곱슬이"]}),
  P({"id":"sprouts-straight-case-1204","name":"일자콩나물","unit":"1박스","price":3500,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["일자콩나물"]}),
  P({"id":"mung-sprouts-4kg-1204","name":"숙주","unit":"4kg · 1박스","price":5500,"cats":["veg"],"badges":[["선주문","hot"]],"desc":"선주문 상품입니다.","tags":["숙주"]})
);

/* 식자재 채소·과일은 2026-11-26 사장님 지시로 소매몰에서 뺐다 (식자재 전용 사이트를 따로 만드는 중).
   예전 목록(BULK_VEGETABLES · BULK_FRUITS)은 git 기록에 남아 있다. */

/* 12/6 일요일 픽업 행사. 토요일 밤 예약부터 일요일 판매 준비에 맞춘다. */
var SUNDAY_PICKUP_SALE_START = "2026-12-05 21:00";
var SUNDAY_PICKUP_SALE_END = "2026-12-06 20:00";
var SUNDAY_PICKUP_BLOCK_END = "2026-12-06 21:00";
var SUNDAY_HADONG_BUNDLE = "strawberry-hadong-3x4-2pack-1206";
var SUNDAY_OFF_IDS = [
  "cabbage-yang-1", "sangchu-2kg-1202", "cabbage-retail-deal", "daepa-gwan-1130",
  "garlic-scapes-cn-1204", "onion-n1-15kg-1204", "napa-mini-case-1204", "king-oyster-2kg-1204",
  "bokchoy-case-1204", "lettuce-case-1204", "red-cabbage-case-1204", "carrot-cn-case-1204",
  "paprika-red-case-1204", "paprika-yellow-case-1204", "sprouts-curly-case-1204",
  "sprouts-straight-case-1204", "mung-sprouts-4kg-1204", "strawberry-hadong-3x4-1204"
];
var SUNDAY_SALE_IDS = [
  SUNDAY_HADONG_BUNDLE, "strawberry-3x5", "strawberry-3x4-2dan", "strawberry-schi-1kg",
  "daepa", "danhobak", "aehobak", "carrot-1kg-1202"
];
function sundayPickupSaleOn(){
  var stamp = koreanStamp();
  return stamp >= SUNDAY_PICKUP_SALE_START && stamp < SUNDAY_PICKUP_SALE_END;
}
PRODUCTS.push(P({id:SUNDAY_HADONG_BUNDLE, name:"하동 딸기 3×4", unit:"500g × 2팩", price:10000,
  stock:20, stockUnit:"세트", cats:["fruit"], img:"strawberry", origin:"하동",
  desc:"한 세트에 딸기 2팩 · 12/6 일요일 매장 픽업 전용", tags:["하동 딸기 3×4", "일요일 픽업"],
  badges:[["특가","hot"]], retailAvailableFrom:SUNDAY_PICKUP_SALE_START, availTo:SUNDAY_PICKUP_SALE_END}));
PRODUCTS.forEach(function(p){
  if (SUNDAY_OFF_IDS.indexOf(p.id) !== -1){
    p.retailHiddenFrom = SUNDAY_PICKUP_SALE_START;
    p.retailHiddenUntil = SUNDAY_PICKUP_BLOCK_END;
  }
});
/* Stable grouping: keep the current relative order inside each group. */
function retailFruitGroup(p){
  if (/딸기/.test(p.name) || /^strawberry/.test(p.id)) return 0;
  if (/귤/.test(p.name) || /^tangerine/.test(p.id)) return 1;
  return 2;
}
PRODUCTS.sort(function(a,b){ return retailFruitGroup(a) - retailFruitGroup(b); });

var CATS = [
  {key:"all", label:"전체", title:"오늘 입고 상품"},
  {key:"deal", label:"🔥 오늘특가", title:"오늘의 특가"},
  {key:"fruit", label:"🍓 과일", title:"과일"},
  {key:"veg", label:"🥦 채소", title:"신선 채소"},
  {key:"egg", label:"🥚 계란", title:"계란 · 배달 최소주문금액 제외"}
];

/* 12/6 retail price update; preserve historical order IDs. */
var RETAIL_REMOVED_1206 = ["strawberry-won-3x3x4","strawberry-4x5","strawberry-schi-1kg-clearance-1202","strawberry-hadong-3x4-1204","tangerine-dalgona","tangerine-small","watermelon-55","watermelon-65","persimmon-10kg-1202","banana-deal","newstein","shine-3kg-7","shine-2kg-3","tomato-5kg-23-home","singobae-10","apple-a-10kg","mango","shine-3kg-4"];
var RETAIL_SUNDAY_1206 = ["cabbage-yang-1","sangchu-2kg-1202","cabbage-retail-deal","daepa-gwan-1130","garlic-scapes-cn-1204","onion-n1-15kg-1204","napa-mini-case-1204","king-oyster-2kg-1204","bokchoy-case-1204","lettuce-case-1204","red-cabbage-case-1204","carrot-cn-case-1204","paprika-red-case-1204","paprika-yellow-case-1204","sprouts-curly-case-1204","sprouts-straight-case-1204","mung-sprouts-4kg-1204"];
var RETAIL_CHANGES_1206 = {"strawberry-3x4-2dan":{"grade":"home"},"strawberry-3x5":{"grade":"home"},"strawberry-schi-1kg":{"grade":"C","badges":[["떨이","hot"]],"desc":"떨이 · 매장 픽업 전용"},"tangerine-haesol-ozbe-s":{"grade":"A","badges":[["A급","hot"]]},"tangerine-home-l":{"name":"서귀포 감귤 B급","origin":"제주 서귀포","grade":"B"},"enoki-3":{"unit":"1개"},"pineapple":{"origin":"필리핀산"},"pomegranate":{"origin":"미국산"}};
var RETAIL_PRICES_1206 = {"strawberry-3x4-2dan":7900,"strawberry-3x5":6500,"strawberry-schi-1kg":9900,"tangerine-wimi-m":16800,"tangerine-gyullo-s-1203":19800,"emperor":35000,"tangerine-haesol-ozbe-s":36000,"tangerine-gyullo-5kg":19800,"tangerine-seogwipo-m":8900,"tangerine-seogwipo-s":11800,"tangerine-home-l":6900,"hongmaehyang-3kg":18000,"hwanggeumhyang":12800,"hongmaehyang-pack":8000,"goldkiwi-local-5kg":25000,"lemon-115":45000,"watermelon-b":9900,"apple-15":7900,"persimmon":7900,"banana-brand":2000,"pineapple-deal":5000,"dragonfruit-white-4-1127":9900,"bansee-25-deal-1127":5000,"greenkiwi":9900,"apple-10kg":25000,"blueberry-chile":5000,"daebong-gift":7900,"bansee":6900,"pineapple":7000,"pomegranate":5000,"orange":9900,"goldkiwi-local-12":9900,"daebong-a-4kg-1204":9900,"tomato-event-5kg-1204":19800,"tomato-lee-5kg-1204":25000,"cabbage-yang-1":7900,"danhobak":2000,"aehobak":1000,"carrot-1kg-1202":2000,"sangchu-2kg-1202":13800,"ssukgat-4kg-1202":15000,"eggplant":2000,"napa-mini":2000,"spinach":5000,"enoki-3":500,"broccoli-local":1000,"king-oyster":2000,"oyster-mushroom":1500,"paprika":2980,"seaweed-stem":1500,"cabbage-retail-deal":9900,"daepa-gwan-1130":7900,"cheonggat":3000,"jjokpa":2000,"byeongma":3000,"daepa":1000,"buchu":6000,"cheongyang":2000,"kkwari":3000,"potato":3000,"carrot":3500,"mu":2500,"kohlrabi-jeju":1000,"onion":3980,"lettuce":3000,"sangchu":2000,"perilla":1500,"gangneung-tofu-850g":2700,"gangneung-tofu-domestic-300g":2900,"gangneung-chodang-tofu-550g":2700,"dotori-muk-400g":1300,"gangneung-soft-tofu-350g":600,"gangneung-chodang-soft-tofu-400g":1800,"haechunsu-tofu-1kg":2900,"gangneung-simhae-tofu-900g":2900,"gangneung-simhae-tofu-550g":2300,"gangneung-tofu-300g":1000,"haechunsu-tofu-3kg":6500,"kong-sari-sprouts-600g":1800,"chamsari-sprouts-300g":1000,"chamsari-domestic-sprouts-300g":1800,"seasoned-soup-sprouts-340g":1600,"chamsari-mung-sprouts-400g":1700,"garlic-scapes-cn-1204":3500,"green-bell-pepper-1kg-1204":8500,"paprika-red-1kg-1204":7500,"paprika-yellow-1kg-1204":7500,"peeled-garlic-1kg-1204":11800,"onion-n1-15kg-1204":23800,"cheongyang-1kg-1204":7500,"napa-mini-case-1204":20000,"king-oyster-2kg-1204":12800,"bokchoy-case-1204":18000,"lettuce-case-1204":35000,"red-cabbage-case-1204":20000,"carrot-cn-case-1204":9900,"paprika-red-case-1204":28000,"paprika-yellow-case-1204":29000,"sprouts-curly-case-1204":3500,"sprouts-straight-case-1204":3500,"mung-sprouts-4kg-1204":5500,"egg-king":6000,"egg-king-30":6000,"egg-large-20261125":5000,"egg-xl":6000};
var retailAvailableBefore1206 = productAvailable;
productAvailable = function(p){
  if (RETAIL_REMOVED_1206.indexOf(p.id) >= 0) return false;
  var now = new Date(Date.now()+9*3600000);
  if (RETAIL_SUNDAY_1206.indexOf(p.id) >= 0 && now.getUTCDay() === 0 && now.getUTCHours() < 21) return false;
  return retailAvailableBefore1206(p);
};
PRODUCTS.forEach(function(p){
  if (RETAIL_PRICES_1206[p.id]) p.price=RETAIL_PRICES_1206[p.id];
  if (RETAIL_CHANGES_1206[p.id]) Object.assign(p, RETAIL_CHANGES_1206[p.id]);
});
PRODUCTS.push.apply(PRODUCTS,[{"id":"strawberry-hongcheon-3x4-1206","name":"홍천 딸기 3×4","unit":"500g · 1팩","price":9900,"img":"strawberry","grade":"A","origin":"홍천","badges":[["A급","hot"]],"cats":["fruit","deal"]},{"id":"strawberry-hongcheon-darai-1206","name":"홍천 딸기 다라이","unit":"500g · 1팩","price":9900,"img":"strawberry","grade":"A","origin":"홍천","badges":[["A급","hot"]],"cats":["fruit","deal"]},{"id":"tangerine-seogwipo-2s-1206","name":"서귀포 감귤 B급","unit":"5kg · 2S","price":9900,"img":"tangerine","grade":"B","origin":"제주 서귀포","cats":["fruit","deal"]},{"id":"tangerine-seogwipo-2l-1206","name":"서귀포 감귤 B급","unit":"5kg · 2L","price":5000,"img":"tangerine","grade":"B","origin":"제주 서귀포","maxQty":2,"badges":[["1인 2박스 한정","hot"]],"cats":["fruit","deal"]},{"id":"shine-event-2kg-3-1206","name":"샤인머스켓 (행사용)","unit":"2kg · 3수","price":7900,"img":"shine","cats":["fruit","deal"]},{"id":"shine-normal-2kg-3-1206","name":"샤인머스켓 (정품용)","unit":"2kg · 3~4수","price":9900,"img":"shine","cats":["fruit","deal"]},{"id":"shine-normal-4kg-6-1206","name":"샤인머스켓 (정품용)","unit":"4kg · 5수","price":25000,"img":"shine","cats":["fruit","deal"]},{"id":"daebong-ripe-4kg-1206","name":"푹 익은 대봉감 B급","unit":"4kg","price":3000,"img":"daebong","grade":"C","pickupOnly":true,"availTo":"2026-12-08 00:00","cats":["fruit","deal"]}]);
var retailCitrusSizeOrder1206 = ["tangerine-seogwipo-2s-1206","tangerine-seogwipo-s","tangerine-seogwipo-m","tangerine-home-l","tangerine-seogwipo-2l-1206"];
var retailCitrusGroup1206 = retailCitrusSizeOrder1206.map(function(id){return PRODUCTS.find(function(p){return p.id===id;});});
PRODUCTS = PRODUCTS.filter(function(p){return retailCitrusSizeOrder1206.indexOf(p.id)<0;});
PRODUCTS.splice(PRODUCTS.findIndex(function(p){return p.id==="tangerine-gyullo-5kg";})+1,0,...retailCitrusGroup1206);
PRODUCTS.sort(function(a,b){return retailFruitGroup(a)-retailFruitGroup(b);});

/* Previous multi-option listing is superseded by the three new named items. */
RETAIL_REMOVED_1206.push("shine");

/* 12/7 evening price sheet. New pack sizes get distinct IDs. */
var eveningPrices1207 = {
  "strawberry-chungju-4x6-1203":6900, "strawberry-schi-1kg":17800,
  "tangerine-wimi-m":12800, "tangerine-gyullo-s-1203":12800,
  "enoki-3":600, "sangchu-2kg-1202":15000, "cabbage-yang-1":8500
};
PRODUCTS.forEach(function(p){
  if (eveningPrices1207[p.id]) p.price=eveningPrices1207[p.id];
  if (p.id==="strawberry-chungju-4x6-1203") delete p.availTo;
});
RETAIL_REMOVED_1206.push("persimmon","bansee-25-deal-1127","bansee");
PRODUCTS.push(
  P({id:"tangerine-high-brix-m-1207",name:"고당도 감귤",unit:"5kg · M",price:16800,img:"tangerine",cats:["fruit"],tags:["귤","감귤"]}),
  P({id:"persimmon-fuyu-3rows-1207",name:"부유 단감",unit:"3줄",price:5000,img:"persimmon",grade:"home",origin:"국내산",cats:["fruit"]}),
  P({id:"bansee-25-sm-1207",name:"반시",unit:"2.5kg · S/M",price:5000,img:"persimmon",origin:"국내산",cats:["fruit","deal"]}),
  P({id:"tomato-event-5kg-34-1207",name:"행사용 토마토",unit:"5kg · 3~4번",price:6900,img:"tomato",cats:["fruit","deal"]}),
  P({id:"cherry-tomato-2kg-1208",name:"대추방울토마토",unit:"2kg · 1박스",price:7900,img:"cherryTomato1208",origin:"국내산",cats:["fruit"],tags:["방울토마토"]})
);
PRODUCTS.sort(function(a,b){return retailFruitGroup(a)-retailFruitGroup(b);});

/* 2026-12-08 evening: scoped retail price sheet changes. */
RETAIL_REMOVED_1206 = RETAIL_REMOVED_1206.filter(function(id){ return id !== "tangerine-dalgona"; });
RETAIL_REMOVED_1206.push("tangerine-seogwipo-2s-1206");
PRODUCTS.forEach(function(p){
  if (p.id === "strawberry-schi-1kg") {
    Object.assign(p, {name:"디저트용 스치딸기",unit:"1kg",price:16800,grade:"A",pickupOnly:true,
      desc:"디저트용 스치딸기 1kg · 매장 픽업 전용",badges:[["픽업 전용","hot"]]});
  }
  if (p.id === "tangerine-seogwipo-s") p.unit = "5kg · S/2S";
  if (p.id === "tangerine-dalgona") {
    delete p.endsOnSale;
    Object.assign(p,{name:"달고나 감귤",unit:"5kg · S",price:23800,grade:"A",origin:"제주",badges:[["A급","hot"]],desc:"달고나 감귤 A급"});
  }
  if (p.id === "spinach") p.price = 3000;
});
PRODUCTS.splice(PRODUCTS.findIndex(function(p){return p.id === "strawberry-schi-1kg";}),0,
  P({id:"strawberry-schi-34-1kg-1208",name:"일반 스치 딸기 3~4번",unit:"1kg",price:12800,cats:["fruit"],img:"strawberry",origin:"국내산",tags:["딸기","스치"]}),
  P({id:"strawberry-schi-2-1kg-1208",name:"일반 스치 딸기 2번",unit:"1kg",price:13800,cats:["fruit"],img:"strawberry",origin:"국내산",tags:["딸기","스치"]})
);
PRODUCTS.splice(PRODUCTS.findIndex(function(p){return p.id === "sangchu-2kg-1202";})+1,0,
  P({id:"sangchu-4kg-1208",name:"상추",unit:"4kg",price:25000,cats:["veg"],img:"sangchu",tags:["상추"]})
);
PRODUCTS.sort(function(a,b){return retailFruitGroup(a)-retailFruitGroup(b);});

/* 2026-12-10 evening retail price sheet. */
RETAIL_REMOVED_1206.push("strawberry-3x4-2dan");
PRODUCTS.forEach(function(p){
  if (p.id === "strawberry-schi-1kg") Object.assign(p,{name:"디저트용 스치딸기 (어윤택)",unit:"1kg",price:22800,grade:"A",pickupOnly:false,desc:"디저트용 스치딸기 · 어윤택 · 1kg",badges:[]});
  if (p.id === "shine-normal-2kg-3-1206") p.origin="국내산";
});
PRODUCTS.push.apply(PRODUCTS,[
  {
    "id": "strawberry-hongcheon-1dan-1210",
    "name": "홍천 딸기 1단",
    "unit": "500g · 1팩",
    "price": 12800,
    "origin": "홍천",
    "cats": [
      "fruit"
    ],
    "tags": [
      "딸기",
      "홍천",
      "1단"
    ]
  },
  {
    "id": "strawberry-chungju-yuntaek-seokyeong-1210",
    "name": "충주 어윤택/이석영 딸기",
    "unit": "500g · 1팩",
    "price": 9900,
    "origin": "충주",
    "cats": [
      "fruit"
    ],
    "tags": [
      "딸기",
      "충주",
      "어윤택",
      "이석영"
    ]
  },
  {
    "id": "strawberry-chungju-heodaegyu-1210",
    "name": "충주 허대규 딸기",
    "unit": "500g · 1팩",
    "price": 11800,
    "origin": "충주",
    "cats": [
      "fruit"
    ],
    "tags": [
      "딸기",
      "충주",
      "허대규"
    ]
  },
  {
    "id": "strawberry-event-750-upper-1210",
    "name": "행사 딸기 상",
    "unit": "750g · 1팩",
    "price": 9900,
    "cats": [
      "fruit",
      "deal"
    ],
    "origin": "국내산",
    "badges": [
      [
        "행사",
        "hot"
      ]
    ],
    "tags": [
      "딸기",
      "상",
      "750g"
    ]
  },
  {
    "id": "strawberry-event-750-special-1210",
    "name": "행사 딸기 특",
    "unit": "750g · 1팩",
    "price": 13800,
    "cats": [
      "fruit",
      "deal"
    ],
    "origin": "국내산",
    "badges": [
      [
        "행사",
        "hot"
      ]
    ],
    "tags": [
      "딸기",
      "특",
      "750g"
    ]
  },
  {
    "id": "strawberry-event-schi-1kg-1210",
    "name": "행사 딸기 스치",
    "unit": "1kg · 1박스",
    "price": 9900,
    "cats": [
      "fruit",
      "deal"
    ],
    "origin": "국내산",
    "badges": [
      [
        "행사",
        "hot"
      ]
    ],
    "tags": [
      "딸기",
      "스치",
      "1kg"
    ]
  },
  {
    "id": "strawberry-kingsberry-500-1210",
    "name": "킹스베리 (상/특)",
    "unit": "500g · 1팩",
    "price": 11800,
    "origin": "국내산",
    "cats": [
      "fruit"
    ],
    "tags": [
      "딸기",
      "킹스베리",
      "상",
      "특"
    ]
  },
  {
    "id": "yam-long-10kg-upper-1210",
    "name": "장마 (상)",
    "unit": "10kg · 1박스",
    "price": 55000,
    "origin": "국내산",
    "cats": [
      "veg"
    ],
    "tags": [
      "장마",
      "마",
      "상"
    ]
  }
]);
PRODUCTS.sort(function(a,b){return retailFruitGroup(a)-retailFruitGroup(b);});

/* 2026-12-10 exact owner-confirmed domestic origins. */
PRODUCTS.forEach(function(p){ if (["strawberry-3x5","strawberry-hongcheon-1dan-1210","strawberry-chungju-yuntaek-seokyeong-1210","strawberry-chungju-heodaegyu-1210","strawberry-event-750-upper-1210","strawberry-event-750-special-1210","strawberry-event-schi-1kg-1210","strawberry-kingsberry-500-1210"].indexOf(p.id)>=0) p.origin="국내산"; });

/* Owner-approved 12/11 evening catalog. Preserve existing product IDs. */
RETAIL_REMOVED_1206 = RETAIL_REMOVED_1206.filter(function(id){return ["strawberry-3x4-2dan"].indexOf(id) < 0;});
var RETAIL_SHEET_1211 = {
  "strawberry-schi-1kg": {
    "name": "디저트용 스치딸기",
    "desc": "디저트용 스치딸기 · 1kg",
    "price": 23800,
    "stock": 10
  },
  "strawberry-3x5": {
    "price": 7900,
    "desc": "3×5 크기 · 500g 한 팩"
  },
  "strawberry-3x4-2dan": {
    "name": "행사 딸기 3×4",
    "price": 8900,
    "origin": "국내산",
    "desc": "3×4 크기 · 500g 한 팩"
  },
  "strawberry-event-schi-1kg-1210": {
    "price": 12800
  },
  "strawberry-kingsberry-500-1210": {
    "stock": 4
  },
  "banana-brand": {
    "origin": "필리핀산"
  },
  "pineapple": {
    "name": "감숙왕 파인애플 (정품)",
    "origin": "필리핀산",
    "price": 7000,
    "desc": "감숙왕 파인애플 · 1통"
  },
  "shine-normal-4kg-6-1206": {
    "price": 25000,
    "unit": "4kg · 5수",
    "origin": "국내산"
  },
  "lemon-115": {
    "origin": "칠레산",
    "cats": [
      "cafe-box"
    ]
  },
  "tomato-lee-5kg-1204": {
    "price": 19800,
    "unit": "5kg · 1박스 · 왕/1번",
    "cats": [
      "cafe-box"
    ]
  },
  "buchu": {
    "price": 8000
  },
  "daepa-gwan-1130": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "napa-mini-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "king-oyster-2kg-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "red-cabbage-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "carrot-cn-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "bokchoy-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "lettuce-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "paprika-red-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "paprika-yellow-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "sprouts-curly-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "sprouts-straight-case-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  },
  "mung-sprouts-4kg-1204": {
    "retailHiddenFrom": "2026-12-11 21:00",
    "retailHiddenUntil": "2026-12-14 00:00"
  }
};
PRODUCTS.forEach(function(p){if (RETAIL_SHEET_1211[p.id]) Object.assign(p,RETAIL_SHEET_1211[p.id]);});
PRODUCTS.push.apply(PRODUCTS,[
  {
    "id": "strawberry-chungju-500-1211",
    "name": "충주 딸기",
    "unit": "500g · 1팩",
    "price": 12800,
    "origin": "국내산",
    "cats": [
      "fruit"
    ],
    "tags": [
      "딸기",
      "충주"
    ],
    "img": "strawberry"
  },
  {
    "id": "tangerine-dalgona-m-1211",
    "name": "달고나 감귤",
    "unit": "5kg · M",
    "price": 19800,
    "origin": "제주",
    "cats": [
      "fruit"
    ],
    "tags": [
      "감귤",
      "달고나",
      "M"
    ],
    "img": "tangerine"
  },
  {
    "id": "cafe-grapefruit-case-1211",
    "name": "자몽",
    "unit": "1박스",
    "price": 65000,
    "origin": "",
    "cats": [
      "cafe-box"
    ],
    "tags": [
      "자몽"
    ]
  },
  {
    "id": "cafe-white-dragonfruit-case-1211",
    "name": "화이트 용과",
    "unit": "1박스",
    "price": 23000,
    "origin": "베트남산",
    "cats": [
      "cafe-box"
    ],
    "tags": [
      "용과",
      "화이트용과",
      "드래곤후르츠"
    ]
  },
  {
    "id": "kkwari-case-4kg-1211",
    "name": "꽈리고추",
    "unit": "4kg · 1박스",
    "price": 25000,
    "origin": "",
    "cats": [
      "veg"
    ],
    "tags": [
      "꽈리고추"
    ],
    "img": "kkwari"
  },
  {
    "id": "perilla-case-1211",
    "name": "깻잎",
    "unit": "1박스",
    "price": 25000,
    "origin": "",
    "cats": [
      "veg"
    ],
    "tags": [
      "깻잎"
    ],
    "img": "perilla"
  },
  {
    "id": "chungju-honey-sweet-potato-upper-10kg-1211",
    "name": "충주 꿀고구마 (상)",
    "unit": "10kg · 1박스",
    "price": 38000,
    "origin": "국내산",
    "cats": [
      "veg"
    ],
    "tags": [
      "충주",
      "꿀고구마",
      "상"
    ],
    "stock": 5,
    "stockUnit": "박스"
  },
  {
    "id": "chungju-honey-sweet-potato-middle-10kg-1211",
    "name": "충주 꿀고구마 (중)",
    "unit": "10kg · 1박스",
    "price": 39000,
    "origin": "국내산",
    "cats": [
      "veg"
    ],
    "tags": [
      "충주",
      "꿀고구마",
      "중"
    ],
    "stock": 5,
    "stockUnit": "박스"
  }
]);
CATS.splice(CATS.findIndex(function(c){return c.key === "fruit";})+1,0,{key:"cafe-box",label:"카페 납품·박스",title:"카페 납품 박스 상품"});
PRODUCTS.push(P({"id":"tangerine-gyullo-2l-1212","name":"귤로장생 감귤","unit":"5kg · 2L · 1박스","price":6900,"origin":"제주산","img":"tangerine","cats":["fruit","deal"],"tags":["귤","감귤","귤로장생","2L"]}));
var sumifruAnchor1212 = PRODUCTS.findIndex(function(p){return p.id === 'banana-brand';});
PRODUCTS.splice(sumifruAnchor1212 >= 0 ? sumifruAnchor1212+1 : PRODUCTS.length,0,P({"id":"banana-sumifru-1212","name":"스미후루 바나나","unit":"1송이","price":2980,"origin":"필리핀산","img":"banana","cats":["fruit"],"tags":["스미후루","바나나"]}));
var avocadoAnchor1212 = PRODUCTS.findIndex(function(p){return p.id === "banana-sumifru-1212";});
PRODUCTS.splice(avocadoAnchor1212 >= 0 ? avocadoAnchor1212+1 : PRODUCTS.length,0,P({"id":"avocado-chile-1-1209","name":"아보카도","unit":"1개","price":1500,"origin":"칠레산","cats":["fruit"],"tags":["아보카도"]}));
PRODUCTS.sort(function(a,b){return retailFruitGroup(a)-retailFruitGroup(b);});

/* 12/13 저녁: 새 단위 상품은 별도 ID로 두고, 전체 주문 준비 시간은 기존 설정을 따른다. */
var RETAIL_NEW_1214 = [
  {
    "id": "strawberry-leftover-500-1214",
    "name": "재고 딸기",
    "unit": "500g · 1팩",
    "price": 6000,
    "grade": "C",
    "pickupOnly": true,
    "origin": "국내산",
    "img": "strawberry",
    "cats": [
      "fruit",
      "deal"
    ],
    "badges": [
      [
        "픽업 특가",
        "hot"
      ]
    ],
    "tags": [
      "딸기",
      "재고",
      "픽업"
    ]
  },
  {
    "id": "strawberry-yanggu-1dan-1214",
    "name": "양구 딸기",
    "unit": "500g · 1단 · 1팩",
    "price": 12800,
    "grade": "A",
    "origin": "강원 양구",
    "img": "strawberry",
    "cats": [
      "fruit"
    ],
    "tags": [
      "딸기",
      "양구",
      "1단"
    ]
  },
  {
    "id": "dragonfruit-white-single-1214",
    "name": "화이트 용과",
    "unit": "1개",
    "price": 2000,
    "origin": "베트남산",
    "cats": [
      "fruit"
    ],
    "tags": [
      "용과",
      "화이트용과",
      "드래곤후르츠"
    ]
  }
];
PRODUCTS.forEach(function(p){
  if (p.id === "dragonfruit-white-4-1127") {
    p.endsOnSale = true;
  }
  if (p.id === "strawberry-3x5") p.name = "행사 딸기 3×5";
});
PRODUCTS.push.apply(PRODUCTS, RETAIL_NEW_1214);
var RETAIL_STRAWBERRY_ORDER_1214 = ["strawberry-leftover-500-1214","strawberry-3x5","strawberry-3x4-2dan","strawberry-chungju-500-1211","strawberry-hongcheon-1dan-1210","strawberry-yanggu-1dan-1214"];
PRODUCTS.sort(function(a,b){
  var group=retailFruitGroup(a)-retailFruitGroup(b);
  if (group || retailFruitGroup(a)!==0) return group;
  var ax=RETAIL_STRAWBERRY_ORDER_1214.indexOf(a.id), bx=RETAIL_STRAWBERRY_ORDER_1214.indexOf(b.id);
  return (ax<0?999:ax)-(bx<0?999:bx);
});

/* 12/14 저녁 가격표. 단위가 바뀐 사과와 한정 딸기는 기존 주문과 구분한다. */
var RETAIL_EVENING_PRICES_1214 = {
  "strawberry-3x5":7500,"strawberry-3x4-2dan":8500,
  "tangerine-high-brix-m-1207":22800,"cabbage-yang-1":8500,
  "daepa-gwan-1130":9900,"buchu":6000,"tangerine-dalgona":19800
};
PRODUCTS.forEach(function(p){
  if (Object.prototype.hasOwnProperty.call(RETAIL_EVENING_PRICES_1214,p.id)) p.price=RETAIL_EVENING_PRICES_1214[p.id];
  if (["strawberry-leftover-500-1214","strawberry-chungju-500-1211","apple-15"].indexOf(p.id)>=0) p.endsOnSale=true;
});
function insertEveningProduct1214(anchor,p){
  var index=PRODUCTS.findIndex(function(x){return x.id===anchor;});
  if(index<0) throw new Error("Evening catalog anchor missing: "+anchor);
  PRODUCTS.splice(index+1,0,P(p));
}
insertEveningProduct1214("strawberry-chungju-500-1211",{
  id:"strawberry-chungju-stock-3x4-1214", name:"충주 재고 딸기 3×4", unit:"500g · 1팩",
  price:6000, origin:"충주", cats:["fruit","deal"], img:"strawberry", maxQty:2,
  badges:[["주문당 2팩","hot"]], tags:["충주","딸기","재고"]
});
insertEveningProduct1214("strawberry-yanggu-1dan-1214",{
  id:"strawberry-chiaksan-1214", name:"치악산 딸기", unit:"1팩",
  price:9900, origin:"치악산 (국내산)", cats:["fruit"], tags:["치악산","딸기"]
});
insertEveningProduct1214("apple-15",{
  id:"apple-andong-10-1214", name:"부사사과", unit:"10개",
  price:5900, origin:"안동", cats:["fruit"], img:"apple", grade:"normal", tags:["안동","사과","부사"]
});
insertEveningProduct1214("apple-10kg",{
  id:"pear-singo-7-1214", name:"신고배", unit:"7개",
  price:9900, origin:"국내산", cats:["fruit"], tags:["배","신고배"]
});

/* 2026-12-15 단구점 야간 카탈로그 */
IMG.greenKiwiNight = 'assets/photos/green-kiwi-box-1215.jpg';
(function(){
 var patch={"strawberry-3x5":{price:6900},"strawberry-3x4-2dan":{price:7900},"strawberry-schi-1kg":{price:19800},"tangerine-home-2l":{name:"행사용 감귤",price:9900,endsOnSale:false},"hallabong-3kg-8-1209":{unit:"3kg · 8~11수"},"goldkiwi-local-12":{endsOnSale:true},"cafe-grapefruit-case-1211":{price:40000}};
 Object.keys(patch).forEach(function(id){var product=PRODUCTS.find(function(p){return p.id===id;});if(!product) throw new Error("Missing catalog item: "+id);Object.assign(product,patch[id]);});
 var additions=[{"id":"cafe-strawberry-2kg-3x5-5box-1215","name":"카페용 딸기 3×5","unit":"2kg × 5박스 · 총 10kg","price":120000,"cats":["cafe-box","fruit"],"tags":["카페용","딸기","묶음","3x5"]},{"id":"cafe-strawberry-1kg-4x5-5box-1215","name":"카페용 딸기 4×5","unit":"1kg × 5박스 · 총 5kg","price":90000,"cats":["cafe-box","fruit"],"tags":["카페용","딸기","묶음","4x5"]},{"id":"cherry-chile-1pack-1215","name":"체리","unit":"1팩","origin":"칠레산","price":13800,"cats":["fruit"],"tags":["체리"]},{"id":"tangerine-haetbit-s-5kg-1215","name":"햇빛 감귤","unit":"5kg · S","price":25000,"cats":["fruit"],"tags":["햇빛","귤","감귤"]},{"id":"goldkiwi-local-10-1215","name":"국내산 골드키위","unit":"10알","price":5900,"origin":"국내산","img":"kiwi","cats":["fruit"],"tags":["골드키위","키위"]},{"id":"green-kiwi-box-10kg-1215","name":"국내산 참다래(그린)","unit":"10kg · 약 130~150과","price":15000,"origin":"국내산","pickupOnly":true,"img":"greenKiwiNight","tip":"아직 단단해요. 후숙해서 드세요. 업체용으로 추천해요.","cats":["fruit","cafe-box"],"tags":["참다래","그린키위","후숙"]}];
 var anchor=["strawberry-chiaksan-1214","strawberry-chiaksan-1214","strawberry-schi-1kg","tangerine-high-brix-m-1207","goldkiwi-local-12","greenkiwi"];
 for(var i=additions.length-1;i>=0;i--){var n=PRODUCTS.findIndex(function(p){return p.id===anchor[i];});if(n<0) throw new Error("Missing catalog anchor: "+anchor[i]);PRODUCTS.splice(n+1,0,P(additions[i]));}
})();

/* 2026-12-16: regular lettuce remains unchanged. */
(function(){
  var i=PRODUCTS.findIndex(function(p){return p.id==='lettuce';});
  if(i<0 || PRODUCTS.some(function(p){return p.id==='lettuce-event-1216';})) throw Error('Lettuce catalog mismatch');
  PRODUCTS.splice(i+1,0,P({id:'lettuce-event-1216',name:'양상추 [행사용]',unit:'1통',price:1500,cats:['veg','deal'],img:'lettuce',badges:[['행사','hot']],tags:['양상추','행사용']}));
})();

(function(){
  var i=PRODUCTS.findIndex(function(p){return p.id==='apple-andong-10-1214';});
  if(i<0 || PRODUCTS.some(function(p){return p.id==='yanggu-apple-2kg-1216';})) throw Error('Yanggu apple catalog mismatch');
  IMG.yangguApple1216="assets/img/yanggu-apple-1216.jpg";
  PRODUCTS.splice(i+1,0,P({id:'yanggu-apple-2kg-1216',name:'양구사과',unit:'2kg',price:15000,cats:['fruit'],img:'yangguApple1216',origin:'강원 양구 (국내산)',grade:'A',badges:[['맛보증','hot']],tags:['양구','사과','맛보증']}));
})();

PRODUCTS.push(P({id:"chungju-honey-5kg-1216",name:"충주 꿀고구마",unit:"5kg",price:20000,origin:"국내산",cats:["veg"],tags:["충주","꿀고구마","고구마"]}));

PRODUCTS.push(P({id:"bokchoy-bag-1217",name:"청경채",unit:"1봉지",price:2500,origin:"국내산",cats:["veg"],tags:["청경채"]}));
PRODUCTS.push(P({id:"cucumber-2-1217",name:"백오이",unit:"2개",price:4000,origin:"국내산",cats:["veg"],tags:["백오이","오이"]}));

// 12/17 새 산지와 규격은 기존 주문과 구분한다.
(function(){
  function before(id, list){
    var i=PRODUCTS.findIndex(function(p){return p.id===id;});
    if(i<0) throw Error("Missing catalog anchor "+id);
    PRODUCTS.splice.apply(PRODUCTS,[i,0].concat(list));
  }
  before("strawberry-3x5",[
    P({id:"strawberry-kingsberry-1kg-1218",name:"킹스베리 딸기",unit:"1kg",origin:"국내산",price:16800,img:"strawberry",cats:["fruit"],tags:["딸기","킹스베리"]}),
    P({id:"strawberry-nonsan-35-bulk-1218",name:"논산 딸기 3×5 대용량",unit:"5박스 · 박스당 4팩 (총 20팩 / 10kg)",price:140000,origin:"충남 논산 (국내산)",img:"strawberry",cats:["fruit","cafe-box","deal"],desc:"20팩 개별 구매가 158,000원 · 묶음 140,000원 (18,000원 절약) · 12/18 오늘 픽업·오늘 배달만",badges:[["당일 묶음","hot"]],tags:["논산","딸기","대용량","3x5"],startsOnDate:"2026-12-18",endsOnDate:"2026-12-18",availTo:"2026-12-18 20:00",sameDayOnly:true}),
    P({id:"strawberry-nonsan-35-1217",name:"논산 딸기 3×5",unit:"500g · 1팩",origin:"국내산",price:7900,img:"strawberry",cats:["fruit"],tags:["딸기","논산","3x5"]}),
    P({id:"strawberry-chungju-35-1217",name:"충주 딸기 3×5",unit:"500g · 1팩",origin:"국내산",price:8500,img:"strawberry",cats:["fruit"],tags:["딸기","충주","3x5"]})
  ]);
  before("tangerine-gyullo-s-1203",[
    P({id:"gyullo-b-m-1217",name:"귤로장생 감귤 B급",unit:"5kg · M",origin:"제주산",price:12800,img:"tangerine",cats:["fruit"],tags:["귤","감귤","귤로장생","B급"]})
  ]);
  before("strawberry-3x5",[
    P({id:"strawberry-shushu-1-1217",name:"슈슈딸기 금실 1단",unit:"500g · 1팩",origin:"국내산",price:13800,img:"strawberry",cats:["fruit"],tags:["딸기","금실","슈슈"]}),
    P({id:"strawberry-shushu-34-1217",name:"슈슈딸기 금실 3×4",unit:"500g · 1팩",origin:"국내산",price:13800,img:"strawberry",cats:["fruit"],tags:["딸기","금실","슈슈","3x4"]})
  ]);
  before("tangerine-gyullo-s-1203",[
    P({id:"jeju-12brix-5kg-1217",name:"제주 귤 12브릭스 이상",unit:"5kg",origin:"제주산",price:35000,img:"tangerine",cats:["fruit"],tags:["귤","감귤","12브릭스"]})
  ]);
  before("avocado-chile-1-1209",[
    P({id:"mango-gold-14-1217",name:"골드망고",unit:"14수 · 1박스",origin:"태국산",price:65000,img:"mango",cats:["fruit"],tags:["망고","골드망고"]}),
    P({id:"avocado-chile-18-1217",name:"아보카도",unit:"18과 · 1박스",origin:"칠레산",price:25000,cats:["fruit"],tags:["아보카도"]})
  ]);
  before("pear-singo-7-1214",[
    P({id:"pear-15kg-1217",name:"신고배",unit:"15kg · 1박스",origin:"국내산",price:40000,stock:5,stockUnit:"박스",availTo:"2026-12-18 00:00",cats:["fruit"],tags:["배","신고배"],badges:[["5박스 한정","hot"]]})
  ]);
})();


// 단구점 딸기 행사: 12/18 21:00부터 12/19 00:00 직전까지 (한국 시간).
var DANGU1218_FROM = "2026-12-18 21:00", DANGU1218_TO = "2026-12-19 00:00";
var DANGU1218_DEALS = {
  "strawberry-schi-stock-1218": [18800, "재고"],
  "strawberry-schi-1kg": [21800, "새물건"],
  "strawberry-event-35-stock-1218": [6900, "재고"],
  "strawberry-3x5": [7500, "새물건"],
  "strawberry-kingsberry-stock-1218": [15000, "재고"],
  "strawberry-kingsberry-1kg-1218": [17800, "새물건"]
};
function dangu1218On(stamp){
  var t = stamp || koreanStamp();
  return t >= DANGU1218_FROM && t < DANGU1218_TO;
}
// 12/19은 기존 가격, 품절 및 실제 남은 수량을 바꾸지 않고 딸기 세 종류만 연다.
var DANGU1219_FROM = "2026-12-19 21:00", DANGU1219_TO = "2026-12-20 00:00";
var DANGU1219_DEALS = {
  "strawberry-event-35-stock-1219": [6900, "재고"],
  "strawberry-3x5": [7500, "새물건"],
  "strawberry-schi-1kg": [18800, "디저트용"]
};
// 사과는 밤 10시부터 함께 노출. 자정에는 원래의 카탈로그 가격으로 돌아간다.
var DANGU1219_LATE = Object.assign({}, DANGU1219_DEALS, {
  "gyeongsan-fuji-3kg-1219": [9900, "특가", 12800]
});
function dangu1219On(t){
  return t >= DANGU1219_FROM && t < DANGU1219_TO;
}
var DANGU1221_DEALS = {
  "strawberry-nonsan-35-stock-1221":[9000,"재고"],
  "strawberry-nonsan-34-1220":[11500,"특가",13800],
  "strawberry-chungju-35-1217":[11000,"특가",12000],
  "strawberry-schi-1kg":[25000,"재고 20박스 한정"],
  "strawberry-schi-dessert-1220":[28000,"특가",28800],
  "tangerine-home-2l":[7900,"특가",9900],
  "tangerine-high-brix-m-1207":[20000,"특가",22800],
  "tangerine-haetbit-s-5kg-1215":[22800,"특가",25000],
  "tangerine-haetbit-2s-1221":[20000,"특가",22800],
  "tangerine-sanhahong-1221":[29800,"특가",39800],
  "tangerine-seogwipo-s":[14800,"특가",16800],
  "tangerine-seogwipo-m":[12800,"특가",15000],
  "tangerine-event-b-l-1221":[7900,"특가",9900],
  "pineapple":[6000,"특가",7000],
  "cafe-grapefruit-case-1211":[40000,"특가",45000],
  "shine-normal-2kg-3-1206":[8500,"특가",9900],
  "shine-red-1221":[13800,"특가",16800],
  "lemon-115":[45000,"특가",50000],
  "blueberry-chile-19-1220":[5000,"특가",5500],
  "blueberry-chile-14-1220":[4500,"특가",5000],
  "daepa":[1500,"특가",2000]
};
var DANGU1222_FROM = "2026-12-22 21:00", DANGU1222_TO = "2026-12-23 00:00";
var DANGU1222_DEALS = {
  "strawberry-schi-500-1220":[8900,"특가",9900],
  "strawberry-chungju-35-1222":[12800,"특가",13800],
  "strawberry-schi-stock-1222":[26800,"재고"],
  "tangerine-seogwipo-s":[13800,"특가",16800],
  "tangerine-seogwipo-m":[12800,"특가",15000],
  "pear-chuhwang-10-1222":[9900,"10개"],
  "daepa":[1500,"특가",2000]
};
function danguNightDeals(){
  var t = koreanStamp();
  if (typeof DANGU1231_FROM !== "undefined" && t >= DANGU1231_FROM && t < DANGU1231_TO) return DANGU1231_DEALS;
  if (typeof DANGU1230_FROM !== "undefined" && t >= DANGU1230_FROM && t < DANGU1230_TO) return DANGU1230_DEALS;
  if (typeof DANGU1229_FROM !== "undefined" && t >= DANGU1229_FROM && t < DANGU1229_TO) return DANGU1229_DEALS;
  if (typeof DANGU1228_FROM !== "undefined" && t >= DANGU1228_FROM && t < DANGU1228_TO) return DANGU1228_DEALS;
  if (typeof DANGU1227_FROM !== "undefined" && t >= DANGU1227_FROM && t < DANGU1227_TO) return DANGU1227_DEALS;
  if (typeof DANGU1225_FROM !== "undefined" && t >= DANGU1225_FROM && t < DANGU1225_TO) return DANGU1225_DEALS;
  if (typeof DANGU1224_FROM !== "undefined" && t >= DANGU1224_FROM && t < DANGU1224_TO) return DANGU1224_DEALS;
  if (t >= DANGU1223_FROM && t < DANGU1223_TO) return DANGU1223_DEALS;
  if (t >= DANGU1222_FROM && t < DANGU1222_TO) return DANGU1222_DEALS;
  if (t >= "2026-12-21 21:00" && t < "2026-12-22 00:00") return DANGU1221_DEALS;
  if (dangu1219On(t)) return t >= "2026-12-19 22:00" ? DANGU1219_LATE : DANGU1219_DEALS;
  return dangu1218On(t) ? DANGU1218_DEALS : null;
}
function danguNightDeal(id){
  var deals = danguNightDeals(), row = deals && deals[id];
  if ((deals === DANGU1221_DEALS || deals === DANGU1222_DEALS) && id === "daepa") {
    return {price:row[0],was:row[2],deal:true,pickupOnly:false,maxQty:1,
      flag:"밤 12시까지 · 1단 한정",badges:[["주문당 1단","hot"],["밤 12시까지","hot"]]};
  }
  if (row && (deals === DANGU1223_DEALS || (typeof DANGU1224_DEALS !== "undefined" && deals === DANGU1224_DEALS)
      || (typeof DANGU1225_DEALS !== "undefined" && deals === DANGU1225_DEALS)
      || (typeof DANGU1227_DEALS !== "undefined" && deals === DANGU1227_DEALS)
      || (typeof DANGU1228_DEALS !== "undefined" && deals === DANGU1228_DEALS)
      || (typeof DANGU1229_DEALS !== "undefined" && deals === DANGU1229_DEALS)
      || (typeof DANGU1230_DEALS !== "undefined" && deals === DANGU1230_DEALS)
      || (typeof DANGU1231_DEALS !== "undefined" && deals === DANGU1231_DEALS))) {
    var badge = row[1];
    if (row[3]) return {price:row[0],was:row[2],deal:true,pickupOnly:false,flag:badge,badges:[[badge,"hot"]]};
    var noWas = typeof DANGU1230_DEALS !== "undefined" && deals === DANGU1230_DEALS && DANGU1230_NO_WAS.indexOf(id) >= 0;
    return {price:row[0],was:noWas ? undefined : row[2],deal:true,pickupOnly:false,
      flag:badge + " · 자정까지",badges:[[badge,"hot"],["자정까지","hot"]]};
  }
  return row ? {price:row[0],was:row[2],deal:true,pickupOnly:deals===DANGU1219_DEALS || deals===DANGU1219_LATE,flag:row[1]+" · 밤 12시까지",badges:[[row[1],"hot"],["밤 12시까지","hot"]]} : null;
}
PRODUCTS.push(P({id:"strawberry-event-35-stock-1219",name:"행사 딸기 3×5 [재고]",unit:"500g · 1팩",
  img:"strawberry",origin:"국내산",tags:["딸기","재고","3x5"],cats:["fruit","deal"],price:6900,
  retailAvailableFrom:DANGU1219_FROM,availTo:DANGU1219_TO,endsOnDate:"2026-12-19",hideInAdminAfterExpiry:true}));
[
  ["strawberry-schi-stock-1218","디저트용 스치딸기 [재고]","1kg"],
  ["strawberry-event-35-stock-1218","행사용 딸기 3×5 [재고]","500g · 1팩"],
  ["strawberry-kingsberry-stock-1218","킹스베리 스치딸기 [재고]","1kg"]
].forEach(function(x){
  PRODUCTS.push(P({id:x[0],name:x[1],unit:x[2],img:"strawberry",origin:"국내산",tags:["딸기","재고"],
    cats:["fruit","deal"],price:DANGU1218_DEALS[x[0]][0],stock:x[0]==="strawberry-event-35-stock-1218" ? undefined : 0,
    retailAvailableFrom:DANGU1218_FROM,availTo:DANGU1218_TO,endsOnDate:"2026-12-19",hideInAdminAfterExpiry:true}));
});
PRODUCTS.find(function(p){return p.id==="strawberry-kingsberry-1kg-1218";}).name = "킹스베리 스치딸기";

PRODUCTS.find(function(p){return p.id==="shine-normal-2kg-3-1206";}).price = 12800;

// 12월 18일 저녁. 이전 규격은 과거 주문 표시를 위해 남긴다.
(function(){
  function at(id){ return PRODUCTS.findIndex(function(p){return p.id===id;}); }
  PRODUCTS[at("shine-normal-2kg-3-1206")].unit="2kg · 4수";
  PRODUCTS[at("redhyang-3kg-11-1209")].price=29800;
  PRODUCTS.unshift(P({id:"gyeongsan-fuji-3kg-1219",name:"가정용 경산 부사사과",unit:"3kg",price:12800,origin:"국내산(경북 경산)",img:"gyeongsanFuji",cats:["fruit","deal"],tags:["경산","부사","사과"]}));
  PRODUCTS.splice(at("apple-andong-10-1214"),0,
    P({id:"apple-15-1218",name:"부사사과",unit:"15개",price:7900,origin:"안동",img:"apple",cats:["fruit"],tags:["안동","부사","사과"]}));
  PRODUCTS.splice(at("pear-singo-7-1214"),0,
    P({id:"pear-chuhwang-1218",name:"추황배",unit:"7개",price:9900,origin:"국내산",cats:["fruit"],badges:[["맛보증","hot"]],tags:["추황배","배","맛보증"]}),
    P({id:"pear-singo-bag-1218",name:"신고배",unit:"1봉지",price:9900,origin:"국내산",cats:["fruit"],tags:["신고배","배"]}));
  PRODUCTS.splice(at("green-kiwi-box-10kg-1215")+1,0,
    P({id:"kiwi-green-premium-1218",name:"국내산 참다래(그린) 정품",unit:"10kg",price:28000,origin:"국내산",cats:["fruit","cafe-box"],img:"greenKiwiNight",tags:["참다래","그린키위","정품"]}));
})();

// 12/20 단구점. 재고분과 새 입고분은 주문·수량을 따로 관리한다.
(function(){
  function find(id){return PRODUCTS.find(function(p){return p.id===id;});}
  function before(id,items){
    PRODUCTS.splice(PRODUCTS.indexOf(find(id)),0,...items);
  }
  function berry(id,name,unit,price,origin,tag){
    var blue=id.startsWith("blueberry");
    var deal=tag==="행사";
    return P({id:id,name:name,unit:unit,price:price,origin:origin,
      img:blue?"blueberry":"strawberry",cats:deal?["fruit","deal"]:["fruit"],
      tags:blue?["블루베리","칠레산"]:["딸기",name.replace(/×/g,"x")],
      badges:tag?[[tag,"hot"]]:[],desc:"사진은 상품 예시입니다."});
  }
  var nonsan="strawberry-nonsan-35-1217", chungju="strawberry-chungju-35-1217";
  var dessert="strawberry-schi-1kg";
  Object.assign(find(nonsan),{availTo:"2026-12-21 00:00",price:8900,name:"논산 딸기 3×5 [재고]",badges:[["재고","hot"]]});
  Object.assign(find(chungju),{price:12000,name:"충주 딸기 3×5 [새입고]",badges:[["새입고","hot"]]});
  Object.assign(find(dessert),{retailAvailableFrom:"2026-12-21 21:00",availTo:"2026-12-22 00:00",stockUnit:"박스",unit:"1kg · 1박스",origin:"국내산",price:25000,name:"디저트용 스치딸기 [재고]",badges:[["재고","hot"]],desc:"디저트용 스치딸기 · 1kg"});
  var red=find("redhyang-3kg-11-1209");
  Object.assign(red,{price:25000,badges:[["특가","hot"]],cats:["fruit","deal"]});
  find("aehobak").price=2500;
  before(nonsan,[berry("strawberry-hongcheon-36-1220","홍천 딸기 3×6 1단","500g · 1팩",14800,"국내산(홍천)")]);
  before(chungju,[
    Object.assign(berry("strawberry-nonsan-35-stock-1221","논산 딸기 3×5 [재고]","500g · 1팩",9000,"국내산(논산)","재고"),
      {retailAvailableFrom:"2026-12-21 21:00",availTo:"2026-12-22 00:00",hideInAdminAfterExpiry:true}),
    berry("strawberry-nonsan-35-1220","논산 딸기 3×5 [새입고]","500g · 1팩",11000,"국내산(논산)","새입고"),
    berry("strawberry-nonsan-34-1220","논산 딸기 3×4 [새입고]","500g · 1팩",13800,"국내산(논산)","새입고")
  ]);
  PRODUCTS.splice(PRODUCTS.indexOf(find(dessert))+1,0,
    berry("strawberry-schi-dessert-1220","디저트용 스치딸기 [새입고]","1kg",28800,"국내산","새입고"),
    berry("strawberry-schi-45-1220","스치딸기 [행사] 4~5번","1kg",9900,"국내산","행사"),
    berry("strawberry-schi-500-1220","스치딸기","500g",12800,"국내산")
  );
  before("cherry-chile-1pack-1215",[
    berry("blueberry-chile-19-1220","블루베리 19mm","1팩",5000,"칠레산"),
    berry("blueberry-chile-14-1220","블루베리 14mm","1팩",4500,"칠레산")
  ]);
})();

// 매장 사진이 없는 상품에만 예시를 사용한다. 규격별 가격과 판매 조건은 유지한다.
(function(){
  var examples = [
    ["redhyang", "redhyang-3kg-11-1209"],
    ["cherry", "cherry-chile-1pack-1215"],
    ["hallabong", "hallabong-3kg-8-1209"],
    ["lemon", "lemon-115"],
    ["avocado", "avocado-chile-18-1217 avocado-chile-1-1209"],
    ["pear", "pear-chuhwang-1218 pear-singo-bag-1218"],
    ["grapefruit", "cafe-grapefruit-case-1211"],
    ["dragonfruit", "cafe-white-dragonfruit-case-1211 dragonfruit-white-single-1214"],
    ["cabbage", "cabbage-yang-1"],
    ["squash", "danhobak"],
    ["napa", "napa-mini"],
    ["enoki", "enoki-3"],
    ["king-oyster", "king-oyster"],
    ["oyster", "oyster-mushroom"],
    ["paprika", "paprika"],
    ["seaweed", "seaweed-stem"],
    ["tofu", "gangneung-tofu-850g gangneung-tofu-domestic-300g gangneung-chodang-tofu-550g haechunsu-tofu-1kg gangneung-simhae-tofu-900g gangneung-simhae-tofu-550g gangneung-tofu-300g haechunsu-tofu-3kg"],
    ["soft-tofu", "gangneung-soft-tofu-350g gangneung-chodang-soft-tofu-400g"],
    ["muk", "dotori-muk-400g"],
    ["sprouts", "kong-sari-sprouts-600g chamsari-sprouts-300g chamsari-domestic-sprouts-300g seasoned-soup-sprouts-340g sprouts-curly-case-1204 sprouts-straight-case-1204"],
    ["mung", "chamsari-mung-sprouts-400g mung-sprouts-4kg-1204"],
    ["bell-green", "green-bell-pepper-1kg-1204"],
    ["bell-red", "paprika-red-1kg-1204 paprika-red-case-1204"],
    ["bell-yellow", "paprika-yellow-1kg-1204 paprika-yellow-case-1204"],
    ["garlic", "peeled-garlic-1kg-1204"],
    ["bokchoy", "bokchoy-case-1204 bokchoy-bag-1217"],
    ["red-cabbage", "red-cabbage-case-1204"],
    ["yam", "yam-long-10kg-upper-1210"],
    ["sweet-potato", "chungju-honey-5kg-1216"],
    ["cucumber", "cucumber-2-1217"],
    ["hongmaehyang", "hongmaehyang-pack"],
    ["iceberg", "lettuce-case-1204"]
  ];
  var byProduct = Object.create(null);
  examples.forEach(function(entry){
    var key = "ai-" + entry[0];
    IMG[key] = "assets/img/examples-1221/" + entry[0] + ".webp";
    entry[1].split(" ").forEach(function(id){byProduct[id] = key;});
  });
  PRODUCTS.forEach(function(p){
    if (IMG[p.img]) return;
    if (p.id === "tangerine-haetbit-s-5kg-1215") p.img = "tangerine";
    else if (byProduct[p.id]) p.img = byProduct[p.id];
  });
})();

// 12/21 일반 판매분. 행사 종료 뒤에도 동일 상품과 남은 재고를 사용한다.
(function(){
  IMG["ai-red-shine"]="assets/img/examples-1221/red-shine.webp";
  PRODUCTS.push(
    P({id:"strawberry-papa-1221",name:"파파딸기",unit:"1kg",price:29800,stock:10,origin:"국내산",img:"strawberry",cats:["fruit"],badges:[["맛보증","hot"]],tags:["딸기","파파","맛보증"]}),
    P({id:"tangerine-haetbit-2s-1221",name:"햇빛 감귤",unit:"5kg · 2S",price:22800,origin:"제주산",img:"tangerine",cats:["fruit"],tags:["햇빛","귤","2S"]}),
    P({id:"tangerine-sanhahong-1221",name:"산하홍 감귤",unit:"5kg · S · 1박스",price:39800,origin:"제주산",img:"tangerine",cats:["fruit"],tags:["산하홍","귤"]}),
    P({id:"tangerine-event-b-l-1221",name:"행사용 감귤 B급",unit:"5kg · L",price:9900,origin:"제주산",img:"tangerine",cats:["fruit"],tags:["B급","귤"]}),
    P({id:"shine-red-1221",img:"ai-red-shine",name:"레드 샤인머스켓",unit:"2kg · 3수",price:16800,origin:"국내산",cats:["fruit"],tags:["레드","샤인","포도"]})
  );
  var regular = {"strawberry-nonsan-35-1220":11000,"tangerine-seogwipo-s":16800,"tangerine-seogwipo-m":15000,"shine-normal-2kg-3-1206":9900,"blueberry-chile-19-1220":5500,"blueberry-chile-14-1220":5000,"daepa":2000,"lettuce-event-1216":3500,"lettuce-case-1204":45000,"sangchu-2kg-1202":40000,"buchu":6980};
  PRODUCTS.forEach(function(p){if(regular[p.id]) p.price=regular[p.id];});
})();

// 12/22 단구점. 규격이 다른 배와 새로 들어온 충주 딸기는 기존 장바구니와 구분한다.
(function(){
  function item(id){return PRODUCTS.find(function(p){return p.id === id;});}
  ["strawberry-nonsan-34-1220","strawberry-chungju-35-1217","strawberry-papa-1221"].forEach(function(id){
    Object.assign(item(id),{availTo:"2026-12-22 00:00",hideInAdminAfterExpiry:true});
  });
  Object.assign(item("strawberry-schi-500-1220"),{name:"스치딸기 [재고]",price:9900,badges:[["재고","hot"]]});
  Object.assign(item("strawberry-nonsan-35-1220"),{price:12000,stock:30});
  item("sangchu-2kg-1202").price=45000;
  Object.assign(item("lettuce-case-1204"),{price:41000,badges:[],desc:"사진은 상품 예시입니다."});
  var pear=item("pear-chuhwang-1218");
  var onlyTonight={retailAvailableFrom:DANGU1222_FROM,availTo:DANGU1222_TO,hideInAdminAfterExpiry:true};
  PRODUCTS.push(
    P({id:"strawberry-chungju-35-1222",name:"충주 딸기 3×5 [새입고]",unit:"500g · 1팩",price:13800,stock:40,
      origin:"국내산",img:"strawberry",cats:["fruit"],tags:["충주","딸기","3x5"],badges:[["새입고","hot"]],desc:"사진은 상품 예시입니다."}),
    P(Object.assign({id:"strawberry-schi-stock-1222",name:"디저트용 스치딸기 [재고]",unit:"1kg",price:26800,
      origin:"국내산",img:"strawberry",cats:["fruit","deal"],tags:["딸기","재고","디저트"],desc:"사진은 상품 예시입니다."},onlyTonight)),
    P(Object.assign({},pear,{id:"pear-chuhwang-10-1222",unit:"10개",cats:["fruit","deal"]},onlyTonight))
  );
  Object.assign(pear,{retailHiddenFrom:DANGU1222_FROM,retailHiddenUntil:DANGU1222_TO});
})();

// 12/23 단구점. 이전 치악산 딸기와 새 3×4 규격은 재고를 따로 관리한다.
PRODUCTS.push(
  P({id:"strawberry-trendyfarmer-1223",name:"트렌디파머 딸기",unit:"설향 500g · 1팩",price:14800,stock:30,
    origin:"국내산(충주)",img:"strawberry",cats:["fruit"],tags:["트랜디파머","트렌디 파머","딸기","설향","충주"],desc:"사진은 상품 예시입니다."}),
  P({id:"strawberry-chiaksan-34-1223",name:"치악산 딸기 3×4",unit:"1팩",price:13800,stock:15,
    origin:"국내산(치악산)",img:"strawberry",cats:["fruit"],tags:["치악산","딸기","3x4","3*4"],desc:"사진은 상품 예시입니다."}),
  P({id:"strawberry-kingsberry-34-1223",name:"킹스베리 딸기 3×4",unit:"1팩",price:14800,
    origin:"국내산",img:"strawberry",cats:["fruit"],tags:["킹스베리","딸기","3x4","3*4","킹스베리 3×4","킹스베리 3x4"],desc:"사진은 상품 예시입니다."})
);

// 12/23 단구점 21:00–24:00 한정: 판매가는 공개 가격표와 서버 검증에 동일하게 적용한다.
var DANGU1223_FROM = "2026-12-23 21:00", DANGU1223_TO = "2026-12-24 00:00";
var DANGU1223_DEALS = {
  "strawberry-yanggu-punchbowl-1223":[27000,"특가",29800],
  "strawberry-schi-3-1223":[20000,"특가",22000],
  "strawberry-schi-45-1223":[17800,"특가",18800],
  "strawberry-3x4-2dan":[12800,"재고",13800],
  "strawberry-schi-dessert-1220":[25000,"재고",28800],
  "strawberry-chungju-35-1222":[12000,"재고",12800],
  "strawberry-trendyfarmer-1223":[12000,"재고",14800],
  "strawberry-chiaksan-34-1223":[12000,"재고",13800],
  "persimmon-5rows-1223":[9900,"행사"],
  "cherry-chile-small-1223":[8900,"특가",9900],
  "blueberry-chile-19-1220":[5000,"특가",5500],
  "blueberry-chile-14-1220":[4500,"특가",5000],
  "yanggu-apple-2kg-1216":[12800,"특가",15000],
  "pear-chuhwang-10-1223":[9900,"행사"],
  "shine-red-1221":[14800,"특가",16800],
  "egg-large-20261125":[4500,"특가",5000]
};
var DANGU1223_CONFIRMED_DOMESTIC = true; // 12/23 단감·스치딸기 국내산 확인.
var DANGU1223_REGULAR = {"shine-normal-2kg-3-1206":12800,"lettuce-event-1216":4000,
  "lettuce-case-1204":45000,"tomato-lee-5kg-1204":16800};
(function(){
  var saleWindow = {retailAvailableFrom:DANGU1223_FROM,availTo:DANGU1223_TO,hideInAdminAfterExpiry:true};
  PRODUCTS.forEach(function(p){
    if (/^strawberry/.test(p.id)) {
      p.name = p.name.replace(/\s*\[새입고\]/g,"").trim();
      if (p.badges) p.badges = p.badges.filter(function(b){return b[0] !== "새입고";});
    }
  });
  var pear = byId("pear-chuhwang-1218");
  pear.retailHiddenWindows = [[DANGU1223_FROM,DANGU1223_TO]];
  function add(id,name,unit,price,origin,img,extra){
    PRODUCTS.push(P(Object.assign({id:id,name:name,unit:unit,price:price,origin:origin,
      img:img,cats:["fruit"],retailAvailableFrom:DANGU1223_FROM},extra||{})));
  }
  IMG["strawberry-yanggu-punchbowl-1223"] = "assets/img/strawberry-yanggu-punchbowl-1223.jpg";
  IMG["strawberry-schi-3-1223"] = "assets/img/strawberry-schi-3-1223.jpg";
  IMG["strawberry-schi-45-1223"] = "assets/img/strawberry-schi-45-1223.jpg";
  add("strawberry-yanggu-punchbowl-1223","양구 펀치볼 딸기","1kg · 1박스",29800,"강원 양구(국내산)","strawberry-yanggu-punchbowl-1223");
  add("cherry-chile-small-1223","체리 [알작은]","1팩",9900,"칠레산","");
  PRODUCTS.push(P(Object.assign({},pear,saleWindow,{id:"pear-chuhwang-10-1223",unit:"10개",
    retailHiddenFrom:null,retailHiddenUntil:null,retailHiddenWindows:[]})));
  if (DANGU1223_CONFIRMED_DOMESTIC) {
    add("strawberry-schi-3-1223","스치딸기 3번","1kg",22000,"국내산","strawberry-schi-3-1223");
    add("strawberry-schi-45-1223","스치딸기 4~5번","1kg",18800,"국내산","strawberry-schi-45-1223");
    add("persimmon-4rows-1223","단감","4줄",9900,"국내산","",
      {retailHiddenFrom:DANGU1223_FROM,retailHiddenUntil:DANGU1223_TO});
    add("persimmon-5rows-1223","단감","5줄",9900,"국내산","",saleWindow);
  } else {
    ["strawberry-schi-3-1223","strawberry-schi-45-1223","persimmon-5rows-1223"].forEach(function(id){
      delete DANGU1223_DEALS[id];
    });
  }
})();

// 단구점 12/24 밤 판매: 21시 신규 입고 공개, 두 행사만 자정 종료.
var DANGU1224_FROM = "2026-12-24 21:00", DANGU1224_TO = "2026-12-25 00:00";
var DANGU1224_DEALS = {
  "strawberry-trendyfarmer-upper-1224":[9000,"상 · 특가",9900],
  "strawberry-schi-3-1223":[19800,"특가",22000]
};
var DANGU1224_TOPMARU_ORIGIN = "국내산";
(function(){
  function effective(p,key,value){
    if (!p) return;
    var old=p[key];
    Object.defineProperty(p,key,{configurable:true,enumerable:true,get:function(){return koreanStamp()>=DANGU1224_FROM ? value : old;}});
  }
  var old = byId("strawberry-chungju-35-1222");
  if (old) { old.availTo=DANGU1224_FROM; old.hideInAdminAfterExpiry=true; }
  effective(byId("strawberry-trendyfarmer-1223"),"name","트렌디파머 딸기 [특]");
  effective(byId("strawberry-schi-3-1223"),"name","스치딸기 3번~4번");
  effective(byId("tangerine-seogwipo-s"),"unit","5kg · S");
  function item(id,name,unit,price,origin,tags){
    return P({id:id,name:name,unit:unit,price:price,origin:origin,img:"",cats:["fruit"],tags:tags,retailAvailableFrom:DANGU1224_FROM});
  }
  function berry(id,name,price,origin,tags){
    return item(id,name,"500g · 1팩",price,origin,["딸기","3x5"].concat(tags));
  }
  var fresh = [
    berry("strawberry-stock-35-1224","재고 딸기 3×5",9900,"국내산",["재고"]),
    berry("strawberry-chungju-35-fresh-1224","충주 딸기 3×5 [새입고]",11800,"국내산",["충주","새입고"]),
    berry("strawberry-nonsan-35-fresh-1224","논산 딸기 3×5 [새입고]",9900,"국내산(논산)",["논산","새입고"]),
    item("strawberry-trendyfarmer-upper-1224","트렌디파머 딸기 [상]","설향 500g · 1팩",9900,"국내산(충주)",["딸기","트랜디파머","설향","상"])
  ];
  if (DANGU1224_TOPMARU_ORIGIN) fresh.splice(3,0,berry("strawberry-topmaru-35-fresh-1224","탑마루 딸기 3×5 [새입고]",12800,DANGU1224_TOPMARU_ORIGIN,["탑마루","새입고"]));
  PRODUCTS.splice.apply(PRODUCTS,[0,0].concat(fresh));
  var at = PRODUCTS.findIndex(function(p){return p.id==="tangerine-seogwipo-m";});
  PRODUCTS.splice(at<0 ? PRODUCTS.length : at+1,0,
    item("tangerine-seogwipo-b-l-1224","서귀포 감귤 B급","5kg · L",11800,"제주 서귀포",["감귤","귤","B급"]),
    item("tangerine-seogwipo-b-2l-1224","서귀포 감귤 B급","5kg · 2L",9900,"제주 서귀포",["감귤","귤","B급"]));
})();

// 단구점 12/25. 구 재고 및 신고배 1봉지와 구분한다.
PRODUCTS.push(
  P({id:"spinach-1225",name:"시금치",unit:"1단",price:2500,origin:"국내산",cats:["veg"],tags:["시금치"]}),
  P({id:"broccoli-kr-1225",name:"브로콜리",unit:"1개",price:1000,origin:"국내산",cats:["veg"],tags:["브로콜리","브로코리"]}),
  P({id:"pear-singo-home-5kg-1225",name:"가정용 신고배",unit:"5kg",price:9900,origin:"국내산",cats:["fruit"],tags:["배","신고배","신고배 가정용"]})
);

// 단구점 12/25 가격 수정. 봄동 1kg·시나노골드 1봉 추가.
(function(){
  [["perilla",2000],["sangchu",4000],["cucumber-2-1217",4500]].forEach(function(x){ var p = byId(x[0]); if (p) p.price = x[1]; });
  PRODUCTS.push(
    P({id:"bomdong-1kg-1225",name:"봄동",unit:"1kg",price:3000,origin:"국내산",cats:["veg"],tags:["봄동","봄동배추"]}),
    P({id:"apple-sinano-gold-1225",name:"시나노골드",unit:"1봉",price:9900,origin:"국내산",cats:["fruit"],tags:["시나노골드","사과"]}));
})();

/* 12/25 사장님 확인: 비어 있던 원산지. 자몽은 미국산, 두부 4개는 외국산 콩(예전 라벨 기록과 같음), 나머지는 국내산. */
(function(){
  var kr = "tangerine-high-brix-m-1207 tangerine-haetbit-s-5kg-1215 hongmaehyang-pack tomato-lee-5kg-1204 red-cabbage-case-1204 napa-mini lettuce-event-1216 lettuce-case-1204 sangchu-2kg-1202 peeled-garlic-1kg-1204 cheongyang-1kg-1204 green-bell-pepper-1kg-1204 paprika paprika-red-1kg-1204 paprika-red-case-1204 paprika-yellow-1kg-1204 paprika-yellow-case-1204 enoki-3 king-oyster oyster-mushroom sprouts-curly-case-1204 sprouts-straight-case-1204 mung-sprouts-4kg-1204 dotori-muk-400g seaweed-stem";
  kr.split(" ").concat("cafe-grapefruit-case-1211").forEach(function(id){
    var p = byId(id);
    if (p && !p.origin) p.origin = id === "cafe-grapefruit-case-1211" ? "미국산" : "국내산";
  });
  ["gangneung-tofu-300g","gangneung-simhae-tofu-550g","gangneung-simhae-tofu-900g","haechunsu-tofu-1kg"].forEach(function(id){
    var p = byId(id);
    if (p && !p.origin) p.origin = "외국산(미국·캐나다·호주 등)";
  });
})();

// 단구점 12/25 저녁: 20시부터 새 상품·재고 표시, 21시~자정만 할인. 자정에 정가로 돌아간다.
var DANGU1225_OPEN = "2026-12-25 20:00", DANGU1225_FROM = "2026-12-25 21:00", DANGU1225_TO = "2026-12-26 00:00";
var DANGU1225_DEALS = {
  "strawberry-chungju-35-fresh-1224":[9900,"재고",11800],
  "strawberry-schi-3-1223":[19800,"특가",22000],
  "tangerine-gyullo-m-1225":[15000,"특가",16800],
  "tangerine-seogwipo-s":[14800,"특가",16800],
  "tangerine-seogwipo-m":[13800,"특가",15000],
  "tangerine-seogwipo-b-l-1224":[9900,"특가",11800],
  "tangerine-high-brix-m-1207":[18800,"특가",22800],
  "tangerine-haetbit-s-5kg-1215":[19800,"특가",25000],
  "blueberry-chile-14-3pack-1225":[9900,"3팩 특가"]
};
(function(){
  function from8(id,key,value){
    var p = byId(id), old = p[key];
    Object.defineProperty(p,key,{configurable:true,enumerable:true,get:function(){return koreanStamp() >= DANGU1225_OPEN ? value : old;}});
  }
  function after(id,p){ PRODUCTS.splice(PRODUCTS.findIndex(function(x){return x.id === id;})+1,0,p); }
  from8("strawberry-chungju-35-fresh-1224","name","충주 딸기 3×5 [재고]");
  from8("strawberry-nonsan-35-fresh-1224","name","논산 딸기 3×5 [재고]");
  from8("sangchu-2kg-1202","price",48000);
  byId("strawberry-topmaru-35-fresh-1224").stockUnit = "팩";
  byId("tangerine-seogwipo-b-l-1224").stockUnit = "박스";
  byId("tangerine-sanhahong-1221").stockUnit = "박스";
  Object.assign(byId("bansee-25-sm-1207"),{availTo:DANGU1225_OPEN,hideInAdminAfterExpiry:true});
  after("strawberry-topmaru-35-fresh-1224",P({id:"strawberry-nonsan-34-fresh-1225",name:"논산 딸기 3×4 [새입고]",unit:"500g · 1팩",price:14800,
    origin:"국내산(논산)",img:"",cats:["fruit"],tags:["딸기","논산","새입고","3x4","3*4"],retailAvailableFrom:DANGU1225_OPEN}));
  after("tangerine-high-brix-m-1207",P({id:"tangerine-gyullo-m-1225",name:"귤로장생 감귤",unit:"5kg · M",price:16800,
    origin:"제주산",img:"tangerine",cats:["fruit"],tags:["귤로장생","감귤","귤"],retailAvailableFrom:DANGU1225_OPEN}));
  after("blueberry-chile-14-1220",P({id:"blueberry-chile-14-3pack-1225",name:"블루베리 14mm 3팩",unit:"3팩",price:9900,
    origin:"칠레산",img:byId("blueberry-chile-14-1220").img,cats:["fruit","deal"],tags:["블루베리","칠레산","3팩"],
    retailAvailableFrom:DANGU1225_FROM,availTo:DANGU1225_TO,hideInAdminAfterExpiry:true}));
})();
/* 12/26 단구점 마감까지. 어제 묶음과 오늘 단품은 기존 가격·주문 이력을 유지한다. */
var BLUEBERRY_PACK_1226 = "blueberry-chile-14-3pack-1226";
var BLUEBERRY_FROM_1226 = "2026-12-26 14:45", BLUEBERRY_TO_1226 = "2026-12-26 20:00";
PRODUCTS.splice(PRODUCTS.findIndex(function(p){ return p.id === "blueberry-chile-14-1220"; }),0,
  P({id:BLUEBERRY_PACK_1226,name:"블루베리 14mm 3팩",unit:"3팩",price:9900,
    origin:"칠레산",img:byId("blueberry-chile-14-1220").img,cats:["fruit","deal"],
    tags:["블루베리","블루베리 3팩","칠레산"],stockUnit:"세트",
    badges:[["오늘 20시까지","hot"]],tip:"3팩 묶음 한 세트 · 1팩에 3,300원꼴",
    retailAvailableFrom:BLUEBERRY_FROM_1226,availTo:BLUEBERRY_TO_1226,hideInAdminAfterExpiry:true}));
/* 12/26 사장님: 대추방울토마토 1팩 4,500원 추가. 사진은 기존 2kg 박스 사진이라 안내를 붙인다 */
PRODUCTS.splice(PRODUCTS.findIndex(function(x){return x.id === "banana-sumifru-1212";}),0,
  P({id:"tomato-bag-1226",name:"토마토",unit:"1봉",price:4000,origin:"국내산",img:"tomatoBag1226",cats:["fruit","deal"],
    badges:[["행사","hot"]],tags:["토마토","토마토 1봉지"],stockUnit:"봉"}),
  P({id:"cherry-tomato-1pack-1226",name:"대추방울토마토",unit:"1팩",price:4500,origin:"국내산",img:"cherryTomato1208",cats:["fruit"],
    tags:["방울토마토","토마토"],stockUnit:"팩",tip:"사진은 박스 모습이에요. 1팩씩 드려요"}));
/* ── 시간 정해 둔 떨이 ── 정한 시간(한국 시간) 동안만 가격·등급을 바꾼다. 사장님 페이지에서 고친 값보다 우선한다.
   grade:"C" 이면 기존 C급 규칙대로 '매장 포장만(배달 불가)'이 된다. 시간이 지나면 저절로 원래대로 돌아간다. */
/* 쓰는 법: "상품id": {from:"2026-11-27 15:00", to:"2026-11-27 20:00", price:9900, grade:"C", comment:"…"}
   (지난 떨이는 끝나면 지운다 — 11/27 딸기 3×4 떨이 정리함) */
/* 2026-11-30 사장님: 오늘 오후 4시까지 '웹 주문·매장 픽업 전용' 타임세일 4종 — 오늘의 행사 맨 앞, 배달 불가.
   pickupOnly: 매장 포장만 · deal: 오늘의 행사에 노출 · maxQty: 1주문 최대 수량 · flag: 행사 카드 표시 · was: 원래 가격(줄 긋기)
   시간 안에는 공용 DB(사장님 페이지)에 남은 예전 가격보다 이 가격이 우선하고, 4시가 지나면 저절로 원래대로 돌아간다. */
var TIMESALE_TO = "2026-11-30 16:00";
var TIMESALE_NOTE = "11/30 오후 4시까지 웹 주문·매장 픽업 전용 특가 (품절 시 조기 종료)";
var CLEARANCE = {
  [BLUEBERRY_PACK_1226]: {from:BLUEBERRY_FROM_1226, to:BLUEBERRY_TO_1226, price:9900, deal:true, flag:"오늘 20시까지"},
  /* 12/26 하루만 (사장님 요청) — 서버 가격표의 clearance 와 같은 시간·가격 */
  "blueberry-chile-14-1220": {from:"2026-12-26 00:00", to:"2026-12-27 00:00", price:4000, was:5000, deal:true, flag:"오늘만", badges:[["오늘만","hot"]]},
  "dragonfruit-white-4-1127": {"from":"2026-12-04 00:00","to":"2026-12-05 00:00","price":9900,"deal":true,"flag":"12/4 행사"},
  "danhobak": {"from":"2026-12-04 00:00","to":"2026-12-05 00:00","price":1000,"deal":true,"flag":"12/4 행사"},
  "aehobak": {"from":"2026-12-04 00:00","to":"2026-12-05 00:00","price":1000,"deal":true,"flag":"12/4 행사"},
  "cabbage-retail-deal":  {from:"2026-11-30 00:00", to:TIMESALE_TO, price:4000,  was:5000,  pickupOnly:true, deal:true, flag:"픽업특가", comment:TIMESALE_NOTE},
  "daepa-gwan-1130":      {from:"2026-11-30 00:00", to:TIMESALE_TO, price:3900,              pickupOnly:true, deal:true, flag:"픽업특가", comment:TIMESALE_NOTE},
  "strawberry-won-3x3x4": {from:"2026-11-30 00:00", to:TIMESALE_TO, price:9900,  was:14800, pickupOnly:true, deal:true, flag:"1인 2팩", maxQty:2, badges:[["1인 2팩 한정","hot"]], comment:TIMESALE_NOTE}
};
/* 사장님 화면용: 지금 손님에게 적용 중인 시간 한정 할인 {price, until} · 없으면 null (손님 화면 clearanceOf 와 같은 순서) */
function timedSaleOf(p){
  if (!p || p.opts) return null;
  var night = danguNightDeal(p.id), now = koreanStamp();
  if (night) return {price:night.price, pickupOnly:!!night.pickupOnly, until:koreanDateKey() + " 24:00"};
  var c = CLEARANCE[p.id];
  return c && now >= c.from && now < c.to ? {price:c.price, pickupOnly:!!c.pickupOnly, until:c.to} : null;
}
/* 12/26 사장님: 스치딸기 5번 18,800원. 사진은 12/23 4~5번 상품을 매장에서 찍은 것 */
PRODUCTS.splice(PRODUCTS.findIndex(function(x){return x.id === "strawberry-schi-3-1223";})+1,0,
  P({id:"strawberry-schi-5-1226",name:"스치딸기 5번",unit:"1kg",price:18800,origin:"국내산",img:"strawberry-schi-45-1223",cats:["fruit"],tags:["딸기","스치"]}));

/* 12/26 단일 번호 상품. 3~4번 혼합과 5번은 별도의 재고와 가격을 유지한다. */
(function(){
  IMG.schiExample1226 = "assets/img/schi-example-1226.jpg";
  function schi(number, price){
    var id = "strawberry-schi-" + number + "-1226";
    return P({id:id, name:"스치딸기 " + number + "번", unit:"1kg", price:price,
      origin:"국내산", img:"schiExample1226", badges:[["사진 공통 예시",""]], cats:["fruit"], stockUnit:"박스",
      tags:["딸기","스치","스치딸기" + number + "번","스치 " + number + "번"]});
  }
  var pos = PRODUCTS.findIndex(function(p){return p.id === "strawberry-schi-3-1223";});
  PRODUCTS.splice(pos,0,schi(1,25000),schi(2,22000),schi(3,19800));
})();

// 12/27 단구점. 판매 종료한 두 규격은 이전 주문에서 상품명을 계속 볼 수 있게 둔다.
var PICKUP1227_FROM = "2026-12-27 00:00", PICKUP1227_TO = "2026-12-27 20:00";
var PICKUP1227_BUNDLE = "blueberry-chile-14-3pack-1227";
function pickup1227Active(){
  var stamp = koreanStamp();
  return stamp >= PICKUP1227_FROM && stamp < PICKUP1227_TO;
}
(function(){
  ["strawberry-schi-3-1223","strawberry-nonsan-35-fresh-1224"].forEach(function(id){
    Object.assign(byId(id), {availTo:"2026-12-26 21:05",hideInAdminAfterExpiry:true});
  });
  var pos = PRODUCTS.findIndex(function(p){return p.id === "blueberry-chile-14-1220";});
  PRODUCTS.splice(pos,0,P({id:PICKUP1227_BUNDLE,name:"블루베리 14mm 3팩",unit:"3팩",origin:"칠레산",
    img:byId("blueberry-chile-14-1220").img,cats:["fruit","deal"],price:9900,stockUnit:"세트",
    tags:["블루베리","블루베리 3팩","칠레산"],tip:"3팩 묶음 한 세트 · 1팩에 3,300원꼴",
    retailAvailableFrom:PICKUP1227_FROM,availTo:PICKUP1227_TO,hideInAdminAfterExpiry:true}));
  function special(id, price, was){
    var c = {from:PICKUP1227_FROM,to:PICKUP1227_TO,price:price,pickupOnly:true,deal:true,
      flag:"12/27 픽업 특가",badges:[["12/27 픽업 특가","hot"]]};
    if (was) c.was = was;
    CLEARANCE[id] = c;
  }
  special("tangerine-seogwipo-s",14800,16800);
  special("tangerine-seogwipo-m",12800,15000);
  special("tangerine-seogwipo-b-l-1224",9900,11800);
  special("tangerine-seogwipo-b-2l-1224",7900,9900);
  special("pear-chuhwang-1218",7900,9900);
  special("pear-singo-bag-1218",7900,9900);
  special("daebong-10-1214",6900,7900);
  special(PICKUP1227_BUNDLE,9900);

  // 4번 단독 행사. 1~3번의 가격·재고와 판매 종료된 혼합 규격은 그대로 둔다.
  var schi4 = P({id:"strawberry-schi-4-1227",name:"스치딸기 4번",unit:"1kg · 1박스",
    origin:"국내산",price:15000,img:"schi4Pickup1227",cats:["fruit","deal"],stockUnit:"박스",
    tags:["딸기","스치","스치딸기4번","스치 4번"],retailAvailableFrom:"2026-12-27 14:45",
    availTo:PICKUP1227_TO,hideInAdminAfterExpiry:true});
  IMG[schi4.img] = "assets/img/schi-4-1227.jpg";
  PRODUCTS.splice(PRODUCTS.findIndex(function(p){return p.id === "strawberry-schi-3-1226";})+1,0,schi4);
  special(schi4.id,schi4.price);
  CLEARANCE[schi4.id].from = schi4.retailAvailableFrom;
})();

/* 12/27 저녁 점검 때 일반가와 상품을 교체한다. 야간 가격만 자정에 해제한다. */
var DANGU1227_OPEN = "2026-12-27 20:00", DANGU1227_FROM = "2026-12-27 21:00", DANGU1227_TO = "2026-12-28 00:00";
var DANGU1227_DEALS = {
  "strawberry-schi-1-1226":[22000,"특가",25000],
  "strawberry-schi-2-1226":[20000,"특가",22000],
  "strawberry-schi-3-1226":[18800,"특가",19800],
  "strawberry-schi-45-1223":[13800,"특가",15000],
  "strawberry-chungju-yuntaek-seokyeong-1210":[7900,"재고",11800],
  "strawberry-3x5":[7900,"재고",9900,true],   // 자정 뒤에도 7,900원이라 마감 표시를 붙이지 않는다
  "strawberry-event-35-fresh-1227":[8500,"새입고",9900],
  "strawberry-event-34-fresh-1227":[11800,"새입고",12800],
  "strawberry-nonsan-45-1227":[6900,"특가",7900],
  "tangerine-good-2l-1227":[6900,"특가",7900],
  "tangerine-gyullo-m-1225":[13800,"특가",16800]
};
(function(){
  function from8(id,key,value){
    var p=byId(id), old=p[key];
    Object.defineProperty(p,key,{enumerable:true,configurable:true,get:function(){
      return koreanStamp() >= DANGU1227_OPEN ? value : old;
    }});
  }
  // 기존 재고의 상품 번호와 남은 수량을 유지한다. 새 입고분은 주문서에서도 구별한다.
  from8("strawberry-chungju-yuntaek-seokyeong-1210","name","충주 어윤택/이석영 딸기 [재고]");
  from8("strawberry-3x5","name","행사 딸기 3×5 [재고]");
  from8("strawberry-chungju-yuntaek-seokyeong-1210","price",11800);
  from8("strawberry-3x5","price",7900);
  from8("strawberry-schi-45-1223","price",15000);
  from8("tangerine-seogwipo-m","price",14800);
  from8("tangerine-seogwipo-b-l-1224","price",9900);
  from8("redhyang-3kg-11-1209","price",28800);
  from8("daebong-10-1214","price",6900);
  from8("shine-normal-4kg-6-1206","price",28000);
  byId("strawberry-schi-45-1223").stockUnit="박스";
  byId("strawberry-3x5").stockUnit="팩";
  byId("strawberry-chungju-yuntaek-seokyeong-1210").stockUnit="팩";
  // 낮 픽업 전용 가격만 종료하고 같은 묶음은 양쪽 주문에 계속 노출한다.
  delete byId(PICKUP1227_BUNDLE).availTo;
  ["tangerine-sanhahong-1221","jeju-12brix-5kg-1217","blueberry-chile-14-1220"].forEach(function(id){
    Object.assign(byId(id),{availTo:DANGU1227_OPEN,hideInAdminAfterExpiry:true});
  });
  var fresh = ["3×5","3×4"].map(function(size,i){
    var id=i?"strawberry-event-34-fresh-1227":"strawberry-event-35-fresh-1227";
    var prices=DANGU1227_DEALS[id];
    // 점검 중에도 기존 금액을 유지한다. 21시부터는 야간 행사 목록에도 표시된다.
    CLEARANCE[id]={from:DANGU1227_OPEN,to:DANGU1227_TO,price:prices[0],pickupOnly:false};
    return P({id:id,
      name:"행사 딸기 "+size+" [새입고]",origin:"국내산",unit:"500g · 1팩",stockUnit:"팩",
      price:prices[2],img:"strawberry",cats:["fruit"],tags:["딸기","행사","새입고","새제품",size.replace("×","x")],
      badges:[["사진 예시",""]],retailAvailableFrom:DANGU1227_OPEN});
  });
  var nonsan45 = P({id:"strawberry-nonsan-45-1227",name:"논산 딸기 4×5",origin:"국내산(논산)",
    unit:"500g · 1팩",stockUnit:"팩",price:7900,img:"strawberry",cats:["fruit"],
    tags:["논산","딸기","4x5","4X5","4*5"],badges:[["사진 예시",""]],retailAvailableFrom:DANGU1227_OPEN});
  var hongcheon35 = P({id:"strawberry-hongcheon-35-1227",name:"홍천 딸기 3×5",origin:"국내산(홍천)",
    unit:"500g · 1팩",stockUnit:"팩",price:12800,img:"strawberry",cats:["fruit"],
    tags:["홍천","딸기","3x5","3X5","3*5"],badges:[["사진 예시",""]]});
  PRODUCTS.splice(PRODUCTS.indexOf(byId("strawberry-3x5"))+1,0,fresh[0],fresh[1],nonsan45,hongcheon35);
  PRODUCTS.splice(PRODUCTS.indexOf(byId("tangerine-seogwipo-b-2l-1224"))+1,0,
    P({id:"tangerine-good-2l-1227",name:"맛좋은 감귤",unit:"5kg · 2L",origin:"국내산",price:7900,
      img:"tangerine",cats:["fruit"],stockUnit:"박스",tags:["감귤","귤","2L"],badges:[["사진 예시",""]],
      retailAvailableFrom:DANGU1227_OPEN}));
})();

// 12/28 부사사과 행사: 과거 주문과 기존 장바구니의 15개 규격을 보존한다.
(function(){
  var previous = PRODUCTS.find(function(p){return p.id === "apple-15-1218";});
  previous.availTo = "2026-12-28 00:00";
  previous.hideInAdminAfterExpiry = true;
  PRODUCTS.splice(PRODUCTS.indexOf(previous), 0, P({
    id:"apple-20-deal-1228", name:previous.name, unit:"20개", price:6900,
    origin:previous.origin, img:previous.img, cats:["fruit","deal"],
    tags:["안동","부사","사과","행사"], badges:[["행사","hot"]]
  }));
})();

// 12/28 단구점. 점검 시작에 진열을 바꾸고 21시부터 자정까지 배달·포장에 같은 가격을 적용한다.
var DANGU1228_OPEN = "2026-12-28 20:00", DANGU1228_FROM = "2026-12-28 21:00", DANGU1228_TO = "2026-12-29 00:00";
var DANGU1228_DEALS = {
  "strawberry-schi-23-1228":[18800,"특가",19800],
  "strawberry-schi-45-1223":[12800,"특가",15000],
  "strawberry-event-34-fresh-1227":[9900,"특가",11800],
  "strawberry-hongcheon-35-1227":[11800,"특가",12800],
  "strawberry-event-35-fresh-1227":[7500,"특가",7900],
  "strawberry-nonsan-45-limited-1228":[6900,"20팩 한정",7900],
  "tangerine-seogwipo-s":[14800,"특가",16800],
  "tangerine-gyullo-m-1225":[13800,"특가",16800],
  "tangerine-ozbe-s-1228":[32000,"강력추천",35000],
  "tangerine-ozbe-m-1228":[28800,"강력추천",29800],
  "apple-20-deal-1228":[6900,"특가",7900],
  "greenkiwi-125-1228":[25000,"오늘만 특가",35000]
};
(function(){
  function from8(id,changes){
    var p=byId(id);
    Object.keys(changes).forEach(function(key){
      var before=Object.getOwnPropertyDescriptor(p,key);
      Object.defineProperty(p,key,{enumerable:true,configurable:true,get:function(){
        if (koreanStamp() >= DANGU1228_OPEN) return changes[key];
        return before && (before.get ? before.get.call(p) : before.value);
      }});
    });
  }
  function insert(anchor, item){
    item.retailAvailableFrom=DANGU1228_OPEN;
    item.origin="국내산";
    item.cats=["fruit"];
    if (!item.badges) item.badges=[["사진 예시",""]];
    if (DANGU1228_DEALS[item.id]) item.price=DANGU1228_DEALS[item.id][2];
    PRODUCTS.splice(PRODUCTS.indexOf(byId(anchor)),0,P(item));
  }
  // 이전 장바구니의 단독 규격을 합쳐진 규격으로 자동 대체하지 않는다.
  ["strawberry-schi-2-1226","strawberry-schi-3-1226","strawberry-3x5","strawberry-nonsan-45-1227","tangerine-seogwipo-m"].forEach(function(id){
    Object.assign(byId(id),{availTo:DANGU1228_OPEN,hideInAdminAfterExpiry:true});
  });
  from8("strawberry-schi-1-1226",{price:19800});
  // 기존 논산 4×5 주문과 분리하고 밤 행사 종료 시 일반가 판매 없이 내린다.
  var nonsanLimited = "strawberry-nonsan-45-limited-1228";
  PRODUCTS.splice(PRODUCTS.indexOf(byId("strawberry-nonsan-45-1227")),0,P({
    id:nonsanLimited,name:"논산 딸기 4×5",origin:"국내산(논산)",unit:"500g · 1팩",stockUnit:"팩",
    stock:20,showRemaining:true,price:DANGU1228_DEALS[nonsanLimited][0],img:"strawberry",cats:["fruit"],
    tags:["논산","딸기","4x5","4*5"],badges:[["20팩 한정","hot"],["사진 예시",""]],
    retailAvailableFrom:DANGU1228_FROM,availTo:DANGU1228_TO,hideInAdminAfterExpiry:true
  }));
  insert("strawberry-schi-2-1226",{id:"strawberry-schi-23-1228",name:"스치딸기 2~3번",unit:"1kg",
    img:"schiExample1226",stockUnit:"박스",tags:["딸기","스치","스치딸기 2번","스치딸기 3번"],badges:[["사진 공통 예시",""]]});
  ["3×4","3×5"].forEach(function(size){
    var id="strawberry-event-"+size.replace("×","")+"-fresh-1227";
    from8(id,{name:"행사 딸기 "+size,price:DANGU1228_DEALS[id][2],tags:["딸기","행사",size.replace("×","x")]});
  });
  // 품절 중인 상품도 다시 보일 때 예전 구분 문구가 붙지 않도록 한다. 수량·품절은 변경하지 않는다.
  function cleanLabel(s){
    return s.replace(/\[?(새입고|재고|새제품)\]?/g,"").replace(/ +/g," ").trim();
  }
  ["strawberry-3x5","strawberry-chungju-yuntaek-seokyeong-1210","strawberry-schi-500-1220",
   "strawberry-nonsan-35-1220","strawberry-stock-35-1224","strawberry-chungju-35-fresh-1224",
   "strawberry-topmaru-35-fresh-1224","strawberry-nonsan-34-fresh-1225",
   "strawberry-chungju-stock-3x4-1214","strawberry-schi-dessert-1220"].forEach(function(id){
    var p=byId(id);
    if (!p) return;
    from8(id,{name:cleanLabel(p.name),tags:(p.tags||[]).map(cleanLabel).filter(Boolean),
      badges:(p.badges||[]).filter(function(b){return cleanLabel(b[0]);})});
  });
  ["S","M"].forEach(function(size){
    insert("tangerine-seogwipo-s",{id:"tangerine-ozbe-"+size.toLowerCase()+"-1228",name:"오즈베 감귤 A급",
      unit:"5kg · "+size,stockUnit:"박스",grade:"A",img:"tangerine",tags:["귤","감귤","오즈베","강력추천",size],
      badges:[["강력추천","hot"],["사진 예시",""]]});
  });
  from8("apple-20-deal-1228",{name:"부사사과 [미색]",origin:"국내산",price:7900,
    tags:["부사","사과","미색"],cats:["fruit"],badges:[["사진 예시",""]]});
  insert("apple-15-1218",{id:"apple-home-15-1228",name:"부사사과 [가정용]",unit:"15개",price:7900,
    img:byId("apple-20-deal-1228").img,tags:["부사","사과","가정용"]});
  insert("kiwi-green-premium-1218",{id:"greenkiwi-125-1228",name:"그린키위(참다래)",unit:"10kg · 125과",
    img:"greenKiwiNight",stockUnit:"박스",tags:["참다래","그린키위","125과"]});
})();
Object.assign(byId("apple-home-15-1228"),{name:"경산사과 [가정용]",unit:"10개",origin:"국내산(경북 경산)",img:"gyeongsanFuji",tags:["경산","부사","사과","가정용"],badges:[]});
// 12/29 사장님 매장 사진. 콜라비 1개, 충주 꿀고구마 10kg·5kg, 호박고구마 10kg를 각각 판매한다.
(function(){
  IMG.kohlrabi1229 = "assets/photos/kohlrabi-jeju-1229.webp";
  IMG.chungjuHoney10kg1229 = "assets/photos/chungju-honey-10kg-1229.webp";
  IMG.chungjuHoney5kg1229 = "assets/photos/chungju-honey-5kg-1229.webp";
  Object.assign(byId("kohlrabi-jeju"),{img:"kohlrabi1229"});
  Object.assign(byId("chungju-honey-5kg-1216"),{img:"chungjuHoney5kg1229"});
  var ten = byId("chungju-honey-sweet-potato-upper-10kg-1211");
  delete ten.stock;
  Object.assign(ten,{name:"충주 꿀고구마",unit:"10kg",img:"chungjuHoney10kg1229",tags:["충주","꿀고구마","고구마"]});
  IMG.hobakGoguma1229 = "assets/photos/hobak-goguma-10kg-1229.webp";
  PRODUCTS.splice(PRODUCTS.indexOf(ten)+1,0,P({id:"hobak-goguma-10kg-1229",name:"호박고구마",unit:"10kg",price:35000,origin:"국내산",
    img:"hobakGoguma1229",cats:["veg"],tags:["호박고구마","고구마"]}));
})();
// 12/29 슈슈금실딸기. 스티커의 농장 연락처는 가린 매장 사진을 쓴다.
IMG.shushuGeumsil1229 = "assets/photos/shushu-geumsil-1229.webp";
Object.assign(byId("strawberry-shushu-34-1217"),{name:"슈슈금실딸기",img:"shushuGeumsil1229",tags:["딸기","금실","슈슈","금실딸기","3x4"]});
// 12/29 충주 꿀고구마 5kg 가격 변경, 3kg 추가. 사진은 같은 매장 사진을 쓴다.
(function(){
  var five = byId("chungju-honey-5kg-1216");
  five.price = 19800;
  PRODUCTS.splice(PRODUCTS.indexOf(five)+1,0,P({id:"chungju-honey-3kg-1229",name:"충주 꿀고구마",unit:"3kg",price:15000,
    origin:"국내산",img:"chungjuHoney5kg1229",cats:["veg"],tags:["충주","꿀고구마","고구마"]}));
})();
// 12/29 충주 꿀고구마 5kg 판매 종료. 3kg·10kg만 판다.
PRODUCTS.splice(PRODUCTS.indexOf(byId("chungju-honey-5kg-1216")),1);

// 단구점 12/29 점검 후 가격. 행사 종료 시 정상가로 돌아가고 이후 관리자 수정은 유지한다.
var DANGU1229_OPEN = "2026-12-29 20:00", DANGU1229_FROM = "2026-12-29 21:00", DANGU1229_TO = "2026-12-30 00:00";
var DANGU1229_DEALS = {
  "strawberry-schi-23-1228":[17000,"특가",19800],
  "strawberry-schi-45-1223":[12800,"특가",15000],
  "strawberry-shushu-34-1217":[13800,"특가",14800],
  "strawberry-hongcheon-35-1227":[9900,"특가",12800],
  "strawberry-event-34-fresh-1227":[9000,"특가",9900],
  "strawberry-event-35-fresh-1227":[6900,"특가",7900],
  "tangerine-ozbe-s-1228":[29800,"강력추천",35000],
  "tangerine-ozbe-m-1228":[28000,"강력추천",29800],
  "tangerine-haetbit-s-5kg-1215":[23000,"특가",25000],
  "tangerine-high-brix-m-1207":[19800,"특가",22800],
  "tangerine-seogwipo-s":[14800,"특가",16800],
  "tangerine-gyullo-m-1225":[13800,"특가",16800],
  "tangerine-good-2l-1227":[7500,"특가",7900],
  "yanggu-apple-2kg-1216":[13800,"특가",15000],
  "apple-home-15-1228":[7900,"특가",9900],
  "pear-singo-bag-1218":[7900,"특가",9900],
  "apple-20-deal-1228":[6900,"특가",7900],
  "shine-normal-2kg-3-1206":[7900,"특가",12800],
  "greenkiwi":[5000,"특가",6900],
  "pineapple":[6000,"특가",7000],
  "chungju-honey-3kg-1229":[13800,"특가",15000],
  "chungju-honey-sweet-potato-upper-10kg-1211":[35000,"특가",38000]
};
(function(){
  ["strawberry-schi-1-1226","daebong-10-1214","pear-chuhwang-1218"].forEach(function(id){
    Object.assign(byId(id),{availTo:DANGU1229_OPEN,hideInAdminAfterExpiry:true});
  });
  // 20시 이전에 보던 정상가와 과거 행사 내역은 그대로 둔다.
  function setBase(id, price){
    var p=byId(id), previous=Object.getOwnPropertyDescriptor(p,"price");
    Object.defineProperty(p,"price",{enumerable:true,configurable:true,get:function(){
      if (koreanStamp() >= DANGU1229_OPEN) return price;
      return previous.get ? previous.get.call(p) : previous.value;
    }});
  }
  setBase("perilla",3000);
  ["strawberry-shushu-34-1217","strawberry-event-34-fresh-1227","apple-home-15-1228","greenkiwi"].forEach(function(id){
    setBase(id,DANGU1229_DEALS[id][2]);
  });
})();
// 12/30 하루만 (사장님 요청). 서버 가격표의 clearance 와 같은 시간·가격이고, 자정에 12,800원으로 돌아간다.
CLEARANCE["shine-normal-2kg-3-1206"] = {from:"2026-12-30 10:10", to:"2026-12-31 00:00", price:7900, was:12800, deal:true, flag:"오늘만", badges:[["오늘만","hot"]]};

// 단구점 12/30 저녁. 기존 샤인 2kg 하루 행사는 그대로 둔다.
var DANGU1230_FROM = "2026-12-30 21:00", DANGU1230_TO = "2026-12-31 00:00";
var DANGU1230_DEALS = {
  "strawberry-schi-2-1230":[21000,"특가",22800],
  "strawberry-schi-3-1230":[19000,"특가",20000],
  "strawberry-schi-45-1223":[9900,"특가",12800],
  "strawberry-event-34-fresh-1227":[9900,"특가",12800],
  "strawberry-event-35-fresh-1227":[8500,"특가",9900],
  "strawberry-yuntaek-35-1230":[11800,"특가",12800],
  "strawberry-yuntaek-34-1230":[12800,"특가",14800],
  "strawberry-trendy-1230":[9000,"특가",9900],
  "strawberry-kings-1230":[11800,"특가",12800],
  "strawberry-isak-35-1230":[12800,"특가",13800],
  "hallabong-3kg-8-1209":[18800,"특가",22800],
  "cheonhyehyang-3kg-10-1209":[20000,"특가",29800],
  "tangerine-changyong-l-1230":[11800,"특가",13800],
  "shine-red-1221":[17800,"특가",18800],
  "cafe-grapefruit-case-1211":[39800,"특가",45000]
};
// 낮에 팔던 값보다 싸지 않은 상품은 줄 그은 값을 보여 주지 않는다. 파는 값과 자정 뒤 값은 그대로다 (12/30 사장님 결정).
var DANGU1230_NO_WAS = ["strawberry-event-34-fresh-1227","strawberry-event-35-fresh-1227","shine-red-1221"];
(function(){
  // 이전 장바구니의 혼합 규격을 2번이나 3번 단품으로 바꾸지 않는다.
  ["strawberry-schi-23-1228","strawberry-shushu-34-1217","strawberry-hongcheon-35-1227",
   "tangerine-seogwipo-b-l-1224","tangerine-event-b-l-1221","lemon-115"].forEach(function(id){
    Object.assign(byId(id),{availTo:DANGU1230_FROM,hideInAdminAfterExpiry:true});
  });
  function insert(anchor, id, name, unit, img, tags, origin){
    var item = P({id:id, name:name, unit:unit, origin:origin || "국내산", img:img, cats:["fruit"],
      tags:tags, price:DANGU1230_DEALS[id][2], retailAvailableFrom:DANGU1230_FROM, badges:[["사진 예시",""]]});
    item.stockUnit=unit.indexOf("팩") >= 0 ? "팩" : "박스";
    PRODUCTS.splice(PRODUCTS.indexOf(byId(anchor)),0,item);
  }
  ["2","3"].forEach(function(size){
    insert("strawberry-schi-45-1223","strawberry-schi-"+size+"-1230","스치딸기 "+size+"번",
      "1kg","schiExample1226",["딸기","스치",size+"번"]);
  });
  function pack(id, name, size){
    var tags=["딸기",name];
    if (size) tags.push(size.replace("×","x"));
    insert("strawberry-event-34-fresh-1227","strawberry-"+id+"-1230",name+(size?" "+size:""),
      "500g · 1팩","strawberry",tags);
  }
  pack("yuntaek-35","윤택한 딸기","3×5");
  pack("yuntaek-34","윤택한 딸기","3×4");
  pack("trendy","트렌디 파머 딸기");
  pack("kings","킹스베리");
  pack("isak-35","이삭 딸기","3×5");
  insert("tangerine-event-b-l-1221","tangerine-changyong-l-1230","행사용 감귤 창용",
    "5kg · L","tangerine",["감귤","귤","창용"],"제주산");
  // 관리자 가격표를 받기 전에도 자몽의 기본가를 서버와 맞춘다.
  byId("cafe-grapefruit-case-1211").price = DANGU1230_DEALS["cafe-grapefruit-case-1211"][2];
  ["strawberry-schi-45-1223","strawberry-event-34-fresh-1227","strawberry-event-35-fresh-1227",
   "hallabong-3kg-8-1209","shine-red-1221"].forEach(function(id){
    var p=byId(id), previous=Object.getOwnPropertyDescriptor(p,"price");
    Object.defineProperty(p,"price",{enumerable:true,configurable:true,get:function(){
      if (koreanStamp() >= DANGU1230_FROM) return DANGU1230_DEALS[id][2];
      return previous.get ? previous.get.call(p) : previous.value;
    }});
  });
})();

// 단구점 12/31 저녁 (사장님 가격표). 21시~자정 특가 11개, 자정부터는 줄 그은 값으로 판다.
var DANGU1231_FROM = "2026-12-31 21:00", DANGU1231_TO = "2027-01-01 00:00";
var DANGU1231_DEALS = {
  "strawberry-schi-23-1231":[20000,"특가",22800],
  "hallabong-3kg-8-1209":[17800,"특가",22800],
  "cheonhyehyang-3kg-10-1209":[22000,"특가",29800],
  "tangerine-high-brix-m-1207":[20000,"특가",22800],
  "tangerine-seogwipo-s":[15000,"특가",16800],
  "tangerine-seogwipo-m-1231":[12000,"특가",13800],
  "apple-home-15-1231":[8900,"특가",9900],
  "gotgam-b-400g-1231":[7900,"특가",8500],
  "gotgam-a-big-8-1231":[8900,"특가",9900],
  "gotgam-a-small-20-1231":[8900,"특가",9900],
  "bangeonsi-a-big-1231":[8500,"특가",9900]
};
(function(){
  // 규격이 바뀐 상품은 새 번호로 판다. 이전 장바구니의 2번·3번·사과 10개를 다른 규격으로 바꾸지 않는다.
  ["strawberry-schi-2-1230","strawberry-schi-3-1230","apple-home-15-1228"].forEach(function(id){
    Object.assign(byId(id),{availTo:DANGU1231_FROM,hideInAdminAfterExpiry:true});
  });
  function insert(anchor, item){
    item.retailAvailableFrom = DANGU1231_FROM;
    item.origin = item.origin || "국내산";
    if (DANGU1231_DEALS[item.id]) item.price = DANGU1231_DEALS[item.id][2];
    PRODUCTS.splice(PRODUCTS.indexOf(byId(anchor)),0,P(item));
  }
  insert("strawberry-schi-45-1223",{id:"strawberry-schi-23-1231",name:"스치딸기 2~3번",unit:"1kg",stockUnit:"박스",
    img:"schiExample1226",cats:["fruit"],tags:["딸기","스치","2번","3번"],badges:[["사진 예시",""]]});
  insert("tangerine-seogwipo-m",{id:"tangerine-seogwipo-m-1231",name:"서귀포 감귤 B급",unit:"5kg · M",stockUnit:"박스",
    origin:"제주 서귀포",img:"tangerine",cats:["fruit"],tags:["감귤","귤","B급"]});
  insert("apple-home-15-1228",{id:"apple-home-15-1231",name:"경산사과 [가정용]",unit:"15개",stockUnit:"봉",
    origin:"국내산(경북 경산)",img:"gyeongsanFuji",cats:["fruit"],tags:["경산","부사","사과","가정용"]});
  // 곶감은 규격별 실사진. 반건시는 별도 상품이라 사진을 함께 쓰지 않는다.
  IMG.gotgamB1231 = "assets/img/gotgam-b-400-1231.jpg";
  IMG.gotgamBig1231 = "assets/img/gotgam-big-8-1231.jpg";
  IMG.gotgamSmall1231 = "assets/img/gotgam-small-20-1231.jpg";
  var photos = {"gotgam-b-400g-1231":"gotgamB1231","gotgam-a-big-8-1231":"gotgamBig1231","gotgam-a-small-20-1231":"gotgamSmall1231"};
  [["gotgam-b-400g-1231","곶감 [B급]","400g"],["gotgam-a-big-8-1231","곶감 A급 [알큰]","8알"],
   ["gotgam-a-small-20-1231","곶감 A급 [작은 알]","20알"],["bangeonsi-a-big-1231","반건시 A급 [알큰]","1팩"]].forEach(function(x){
    insert("apple-home-15-1228",{id:x[0],name:x[1],unit:x[2],img:photos[x[0]],stockUnit:"팩",cats:["fruit"],tags:["곶감","반건시","감"]});
  });
  IMG.jujubeB1231 = "assets/img/jujube-b-1kg-1231.jpg";
  IMG.jujubeA1231 = "assets/img/jujube-a-1kg-1231.jpg";
  insert("apple-home-15-1228",{id:"jujube-b-1kg-1231",name:"건대추 B급",unit:"1kg",stockUnit:"봉",price:3500,img:"jujubeB1231",
    cats:["fruit"],tags:["건대추","대추","말린대추","B급"]});
  insert("apple-home-15-1228",{id:"jujube-a-1kg-1231",name:"건대추 A급",unit:"1kg",stockUnit:"봉",price:7900,img:"jujubeA1231",
    cats:["fruit"],tags:["건대추","대추","말린대추","A급"]});
  insert("hobak-goguma-10kg-1229",{id:"hobak-goguma-10kg-1231",name:"호박고구마",unit:"10kg",stockUnit:"박스",price:28800,
    img:"hobakGoguma1229",cats:["veg"],tags:["호박고구마","고구마"],badges:[["사진 예시",""]]});
  byId("tomato-lee-5kg-1204").price = 20000;
})();

// 단구점 A급 곶감: 접수된 주문과 옛 장바구니의 구성·가격을 새 규격으로 바꾸지 않는다.
(function(){
  function replacePack(oldId, id, unit, price, start){
    var before = byId(oldId);
    var after = P(Object.assign({}, before, {id:id, unit:unit, price:price, retailAvailableFrom:start}));
    Object.assign(before, {availTo:start, hideInAdminAfterExpiry:true});
    PRODUCTS.splice(PRODUCTS.indexOf(before),0,after);
  }
  replacePack("gotgam-a-small-20-1231","gotgam-a-small-15-0101","15알",7900,"2027-01-01 07:45");
  replacePack("gotgam-a-big-8-1231","gotgam-a-big-11-0101","11알",12800,"2027-01-01 07:50");
})();

// 단구점 B급 곶감: 400g 과거 주문은 보존하고, 새 규격만 매장 픽업으로 판매.
(function(){
  var prev=byId("gotgam-b-400g-1231"), start="2027-01-01 08:50";
  var next=P(Object.assign({},prev,{
    id:"gotgam-b-600g-0101",unit:"600g 이상",price:8500,retailAvailableFrom:start,
    pickupOnly:true,regularPickupOnly:true
  }));
  Object.assign(prev,{availTo:start,hideInAdminAfterExpiry:true});
  PRODUCTS.splice(PRODUCTS.indexOf(prev),0,next);
})();

// 2027-01-02 사장님 매장 사진. 미국산 B급 만다린 2kg 한 봉.
(function(){
  IMG.mandarinUs0102 = "assets/photos/mandarin-us-2kg-0102.webp";
  PRODUCTS.splice(PRODUCTS.indexOf(byId("tangerine-seogwipo-m-1231")),0,P({id:"mandarin-us-b-2kg-0102",name:"만다린 B급",unit:"2kg",stockUnit:"봉",
    price:7900,origin:"미국산",img:"mandarinUs0102",cats:["fruit"],tags:["만다린","귤","감귤","B급"]}));
})();

// 2027-01-02 제주산 흙당근 1kg은 사장님 매장 사진을 쓴다.
IMG.heukCarrot0102 = "assets/photos/heuk-carrot-1kg-0102.webp";
byId("carrot-1kg-1202").img = "heukCarrot0102";

// 단구점 1월 3일(일) 딸기 털이 행사 (사장님 가격·수량). 토요일 밤 9시 주문부터 일요일 20시까지, 수량이 다 나가면 품절.
// 팔던 딸기 5개는 내리고 새 번호로 판다. 이전 주문과 장바구니를 다른 규격·가격으로 바꾸지 않는다.
var STRAW0103_FROM = "2027-01-02 21:00", STRAW0103_TO = "2027-01-03 20:00";
CLEARANCE["strawberry-schi-12-0103"] = {from:STRAW0103_FROM, to:STRAW0103_TO, price:20000, was:22800, deal:true,
  flag:"일요일 털이", badges:[["일요일 털이","hot"],["사진 예시",""]]};
(function(){
  var at = PRODUCTS.indexOf(byId("strawberry-schi-23-1231"));
  ["strawberry-schi-23-1231","strawberry-schi-45-1223","strawberry-event-34-fresh-1227",
   "strawberry-event-35-fresh-1227","strawberry-trendy-1230"].forEach(function(id){
    Object.assign(byId(id),{availTo:STRAW0103_FROM,hideInAdminAfterExpiry:true});
  });
  var example = ["사진 예시",""];
  [["strawberry-schi-12-0103","스치딸기 1~2번","1kg","박스",22800,8,"schiExample1226",["스치","1번","2번"]],
   ["strawberry-schi-3-0103","스치딸기 3번","1kg","박스",15000,85,"schiExample1226",["스치","3번"]],
   ["strawberry-schi-45-0103","스치딸기 4~5번","1kg","박스",7900,90,"strawberry-schi-45-1223",["스치","4번","5번"]],
   ["strawberry-event-34-0103","행사 딸기 3×4","500g · 1팩","팩",11800,40,"strawberry",["행사","3x4"]],
   ["strawberry-event-35-0103","행사 딸기 3×5","500g · 1팩","팩",8900,60,"strawberry",["행사","3x5"]]
  ].reverse().forEach(function(x){
    PRODUCTS.splice(at,0,P({id:x[0],name:x[1],unit:x[2],stockUnit:x[3],price:x[4],stock:x[5],img:x[6],
      origin:"국내산",cats:["fruit","deal"],tags:["딸기"].concat(x[7]),
      badges:x[6] === "strawberry-schi-45-1223" ? [["일요일 털이","hot"]] : [["일요일 털이","hot"],example],
      retailAvailableFrom:STRAW0103_FROM,availTo:STRAW0103_TO,hideInAdminAfterExpiry:true}));
  });
})();
