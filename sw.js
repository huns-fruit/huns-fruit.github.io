/* sw.js — 훈이네 특가 알림 전용 서비스워커 (2026-12-01)
   ※ 일부러 fetch(캐시) 처리를 넣지 않았다. 상품·가격 파일을 이 워커가 붙잡고 있으면
     손님 화면에 예전 가격이 남을 수 있기 때문이다. 이 워커는 알림 받기·누르기만 한다. */
var SW_VERSION = "20261201-push1";

self.addEventListener("install", function(){ self.skipWaiting(); });
self.addEventListener("activate", function(e){ e.waitUntil(self.clients.claim()); });

function base(){ return self.registration.scope; }   /* 운영: https://huns-fruit.github.io/ · 시험: …/push-test/ */
function abs(u){
  try { return new URL(String(u || "").replace(/^\//, ""), base()).href; } catch(e){ return base(); }
}

self.addEventListener("push", function(e){
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch(err){ d = { t: "훈이네과일야채", b: e.data ? e.data.text() : "" }; }
  var title = d.t || "훈이네과일야채";
  var opt = {
    body: d.b || "",
    icon: abs("assets/icon/icon-192.png"),
    badge: abs("assets/icon/badge-72.png"),
    tag: d.c || "hoonie",
    renotify: false,
    data: { url: d.u || "/", c: d.c || "" },
    actions: [{ action: "open", title: "보러 가기" }, { action: "settings", title: "알림 설정" }]
  };
  if (d.i) opt.image = abs(d.i);   /* 큰 사진은 안드로이드 크롬 등 지원 기기에서만 보인다 */
  e.waitUntil(self.registration.showNotification(title, opt));
});

self.addEventListener("notificationclick", function(e){
  e.notification.close();
  var d = e.notification.data || {};
  var u = abs(d.url || "/");
  try {
    var x = new URL(u);
    if (e.action === "settings") x.searchParams.set("push", "settings");
    if (d.c) x.searchParams.set("pc", d.c);          /* 어느 알림을 눌렀는지 → 클릭·주문 전환 집계 */
    u = x.href;
  } catch(err){}
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function(list){
    for (var i = 0; i < list.length; i++){
      var c = list[i];
      if (c.url.indexOf(base()) === 0 && "navigate" in c){
        return c.navigate(u).then(function(w){ return w ? w.focus() : self.clients.openWindow(u); })
          .catch(function(){ return self.clients.openWindow(u); });
      }
    }
    return self.clients.openWindow(u);
  }));
});
