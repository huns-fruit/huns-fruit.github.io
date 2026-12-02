/* sw.js — 웹푸시 전용 서비스 워커 (2026-12-01)
   - 알림을 받고(push), 누르면 소매몰이나 행사 위치로 연다(notificationclick).
   - 페이지·파일을 캐시하지 않는다(fetch 처리 없음) → 기존 주문 화면이 불러와지는 방식은 그대로.
   - 손님이 '특가 알림 받기'에 동의했을 때만 등록된다. */
/* 버전 20261202-icon1 — 딸기 로고 아이콘 (바뀌면 휴대폰이 서비스 워커를 새로 받는다) */
var SW_VERSION = "20261202-icon1";
var SB_URL = "https://hiulxicbowkffoxjtvye.supabase.co";
var SB_KEY = "sb_publishable_89p69vS6pSVQBJfImjKMrw__mvxKVg3";

self.addEventListener("install", function(){ self.skipWaiting(); });
self.addEventListener("activate", function(e){ e.waitUntil(self.clients.claim()); });

function rpc(fn, args){
  return fetch(SB_URL + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: { "apikey": SB_KEY, "Authorization": "Bearer " + SB_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(args || {})
  });
}

self.addEventListener("push", function(e){
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch(err){ d = { body: e.data ? e.data.text() : "" }; }
  var title = String(d.title || "훈이네과일야채 단구점").slice(0, 80);
  e.waitUntil(self.registration.showNotification(title, {
    body: String(d.body || "").slice(0, 300),
    icon: d.icon || "/assets/icons/icon-192.png?v=20261202-icon1",
    badge: d.badge || "/assets/icons/badge-72.png",
    tag: d.tag || undefined,
    data: { url: d.url || "/", sendId: d.sendId || null }
  }));
});

self.addEventListener("notificationclick", function(e){
  e.notification.close();
  var data = e.notification.data || {};
  var target;
  try { target = new URL(data.url || "/", self.location.origin); } catch(err){ target = new URL("/", self.location.origin); }
  if (target.origin !== self.location.origin) target = new URL("/", self.location.origin);   /* 이 사이트 안으로만 */
  e.waitUntil((async function(){
    if (data.sendId){
      try {
        var sub = await self.registration.pushManager.getSubscription();
        if (sub) await rpc("push_click", { p_send: data.sendId, p_endpoint: sub.endpoint });
      } catch(err){}
    }
    var list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (var i = 0; i < list.length; i++){
      var c = list[i];
      if (new URL(c.url).origin === self.location.origin && "focus" in c){
        try { if (c.navigate) await c.navigate(target.href); } catch(err){}
        return c.focus();
      }
    }
    return self.clients.openWindow(target.href);
  })());
});

/* 브라우저가 구독을 바꿨을 때(키 갱신 등) — 같은 기기·같은 동의이므로 새 구독으로 바꿔 저장 */
self.addEventListener("pushsubscriptionchange", function(e){
  e.waitUntil((async function(){
    try {
      var opts = (e.oldSubscription && e.oldSubscription.options) || null;
      var sub = e.newSubscription || (opts ? await self.registration.pushManager.subscribe(opts) : null);
      if (!sub) return;
      var j = sub.toJSON();
      var ua = (self.navigator && self.navigator.userAgent) || "";
      var pf = /iPhone|iPad/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : /Windows|Linux|Macintosh/.test(ua) ? "desktop" : "other";
      await rpc("push_subscribe", { p: { endpoint: j.endpoint, keys: j.keys, platform: pf, consent: true, renew: true } });
      if (e.oldSubscription) await rpc("push_unsubscribe", { p_endpoint: e.oldSubscription.endpoint });
    } catch(err){}
  })());
});
