// sw.js 시험 (Node). 서비스 워커 환경을 흉내 내서 알림 받기·누르기·구독 갱신을 확인한다.
// 실행: node db/push/test/sw_test.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const code = fs.readFileSync(path.join(__dirname, '../../../sw.js'), 'utf8');
let fails = 0;
const ok = (c, n, x) => { console.log((c ? '  ✅ ' : '  ❌ ') + n + (c || x === undefined ? '' : ' — ' + JSON.stringify(x))); if (!c) fails++; };

function boot({ clients = [], sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/dev1' } } = {}) {
  const L = {}, out = { shown: [], fetches: [], opened: [], navigated: [], focused: 0 };
  const self = {
    location: new URL('https://huns-fruit.github.io/sw.js'),
    addEventListener: (t, f) => { L[t] = f; },
    skipWaiting() {},
    clients: {
      claim: async () => {},
      matchAll: async () => clients.map(u => ({ url: u, focus: async () => { out.focused++; }, navigate: async (h) => { out.navigated.push(h); } })),
      openWindow: async (h) => { out.opened.push(h); }
    },
    registration: {
      showNotification: async (t, o) => { out.shown.push({ t, o }); },
      pushManager: { getSubscription: async () => sub, subscribe: async (o) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/new', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'p', auth: 'a' } }) }) }
    }
  };
  const ctx = { self, URL, JSON, String, fetch: async (u, o) => { out.fetches.push({ u, body: JSON.parse(o.body), h: o.headers }); return { ok: true }; } };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const fire = async (type, ev) => { let p; ev.waitUntil = (x) => { p = x; }; L[type](ev); await p; };
  return { L, out, fire };
}
(async () => {
  let s = boot();
  ok(!('fetch' in s.L), '페이지·파일 캐시 처리(fetch) 없음 — 기존 화면 불러오기에 영향 없음');
  await s.fire('push', { data: { json: () => ({ title: '(광고) 딸기 특가', body: '9,900원', url: '/#deals', sendId: 12, tag: 'huns-12' }) } });
  const n = s.out.shown[0];
  ok(n && n.t === '(광고) 딸기 특가' && n.o.body === '9,900원' && n.o.data.url === '/#deals' && n.o.data.sendId === 12 && /icon-192\.png(\?v=[\w-]+)?$/.test(n.o.icon),
     '알림 받기: 제목·내용·아이콘·이동 주소 그대로 표시', n);
  await s.fire('push', { data: { json: () => { throw new Error('x'); }, text: () => '그냥 글자' } });
  ok(s.out.shown[1].t === '훈이네과일야채 단구점' && s.out.shown[1].o.body === '그냥 글자', '이상한 데이터여도 기본 제목으로 표시');

  let closed = 0;
  await s.fire('notificationclick', { notification: { close: () => closed++, data: { url: '/#deals', sendId: 12 } } });
  const f = s.out.fetches[0];
  ok(closed === 1 && f && f.u.endsWith('/rest/v1/rpc/push_click') && f.body.p_send === 12 && f.body.p_endpoint === 'https://fcm.googleapis.com/fcm/send/dev1',
     '알림 누르기: 클릭 기록(발송번호·이 기기)', f);
  ok(s.out.opened[0] === 'https://huns-fruit.github.io/#deals', '열린 창이 없으면 행사 위치로 새로 엶', s.out.opened);

  s = boot({ clients: ['https://huns-fruit.github.io/'] });
  await s.fire('notificationclick', { notification: { close() {}, data: { url: '/#cat-fruit' } } });
  ok(s.out.navigated[0] === 'https://huns-fruit.github.io/#cat-fruit' && s.out.focused === 1 && !s.out.opened.length, '이미 열린 소매몰이 있으면 그 창을 그 위치로 옮김');
  ok(s.out.fetches.length === 0, '발송번호 없는 알림(신청 완료 알림)은 클릭 기록 안 함');

  s = boot();
  await s.fire('notificationclick', { notification: { close() {}, data: { url: 'https://evil.example.com/phish' } } });
  ok(s.out.opened[0] === 'https://huns-fruit.github.io/', '다른 사이트 주소면 소매몰 첫 화면으로 (피싱 방지)', s.out.opened);

  s = boot();
  await s.fire('pushsubscriptionchange', { oldSubscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/old', options: { userVisibleOnly: true } } });
  const fn = s.out.fetches.map(x => x.u.split('/rpc/')[1]);
  ok(fn[0] === 'push_subscribe' && s.out.fetches[0].body.p.endpoint.endsWith('/new') && s.out.fetches[0].body.p.consent && fn[1] === 'push_unsubscribe' && s.out.fetches[1].body.p_endpoint.endsWith('/old'),
     '브라우저가 구독을 바꾸면 새 구독 저장 + 옛 구독 해지', fn);

  console.log(fails ? `\n${fails}개 실패` : '\n서비스 워커 시험 모두 통과');
  process.exit(fails ? 1 : 0);
})();
