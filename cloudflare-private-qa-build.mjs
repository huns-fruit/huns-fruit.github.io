// Cloudflare Pages staging only. Never deploy the repository root.
import {cpSync,existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync,renameSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const production = 'hiulxicbowkffoxjtvye';
const project = 'wbdykhwzchxvyrjqqljs';
const origin = 'https://' + project + '.supabase.co';
const key = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndiZHlraHd6Y2h4dnlyanFxbGpzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMjQ5MzgsImV4cCI6MjExMTcwMDkzOH0.Z4X9VUc2qRcQCad9mG9PPigRD2vGlvwC9hU_5m39Ewc"; // publishable anon for isolated QA, never an admin credential
let claims;
try { claims = JSON.parse(Buffer.from(key.split('.')[1] || '', 'base64url').toString()); } catch {}
if (claims?.ref !== project || claims?.role !== 'anon' || key.split('.').length !== 3) throw Error('Set the hoonie-test anon key; refusing to publish.');
const out = mkdtempSync('.cf-stage-');
const rewrite = (path, fn) => writeFileSync(join(out,path),fn(readFileSync(join(out,path),'utf8')));
const once = (src, re, replacement) => {
 if (!re.test(src)) throw Error('Unexpected source layout: '+re.source);
 return src.replace(re,replacement);
};
try {
 for (const f of ['index.html','admin.html','manifest.webmanifest','sw.js','assets','css','js']) cpSync(f,join(out,f),{recursive:true});
 for (const f of ['js/core.js','sw.js']) rewrite(f,s=>{
   s=once(s,/var\s+SB_URL\s*=\s*"https:\/\/hiulxicbowkffoxjtvye\.supabase\.co";/, 'var SB_URL = '+JSON.stringify(origin)+';');
   return once(s,/var\s+SB_KEY\s*=\s*"[^"]+";/, 'var SB_KEY = '+JSON.stringify(key)+';');
 });
 rewrite('js/core.js',s=>once(s,/var BANK\s*=\s*\{[^}]+\};/, 'var BANK = {bank:"테스트 전용",no:"입금하지 마세요",holder:"테스트"};'));
 rewrite('js/shop.js',s=>{
   s=once(s,/var NTFY_URL\s*=\s*"[^"]+";/,'var NTFY_URL = "";');
   s=once(s,/function pushNewOrderAlert\(ord\)\s*\{/, 'function pushNewOrderAlert(ord){ return; // staging: no live order alerts\n');
   return once(s,/var CARD_PAYMENT_ENABLED\s*=\s*(?:true|false);/,'var CARD_PAYMENT_ENABLED = false;');
 });
 for (const f of ['index.html','admin.html']) rewrite(f,s=>{
   s=s.replace(/<script\b[^>]*src=["']https:\/\/(?:js\.tosspayments\.com|wcs\.naver\.net)[^"']+["'][^>]*><\/script>/gi,'')
      .replace(/<script\b[^>]*>\s*if\(!wcs_add\)[\s\S]*?<\/script>/gi,'');
   s=once(s,/<title>/i,'<meta name="robots" content="noindex, nofollow"><title>[테스트] ');
   return once(s,/<body[^>]*>/i,m=>m+'<div role="status" style="padding:10px;background:#fff0c4;color:#361f00;text-align:center;font-weight:700">훈이네 비공개 검수 · 실제 결제·입금 금지 · 가짜 정보만 입력하세요 · <a href="/qa-push">휴대폰 알림 테스트</a></div>');
 });
 const forbidden = new RegExp(production+'|(?:https?:\\/\\/)?ntfy\\.sh\\/|\\blive_gck_[A-Za-z0-9]+|wcs\\.naver\\.net|\\bwcs_add\\b','i');
 const scan = p => {for (const e of readdirSync(p,{withFileTypes:true})) {
   const q=join(p,e.name); if(e.isSymbolicLink()) throw Error('Symlink excluded: '+q);
   if(e.isDirectory()) scan(q);
   else if(/\.(html|js|css|json|webmanifest|svg)$/i.test(q) && forbidden.test(readFileSync(q,'utf8'))) throw Error('Production integration found in '+q);
 }};
 scan(out);
 writeFileSync(join(out,'_headers'),"/*\n  X-Robots-Tag: noindex, nofollow, noarchive\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: connect-src 'self' "+origin+"; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'\n");
 writeFileSync(join(out,'robots.txt'),'User-agent: *\nDisallow: /\n');
 writeFileSync(join(out,'_worker.js'),"const PASS='b6f037babe1c87694f97f7f4d2de82e6f051657ff606434fc44d8d4ca98f628c', SESSION='42061aae7f223bb2f777ebc8f7ce7bf5628b44ac5b3c653550af0f9392a76817', DEADLINE=Date.parse('2026-12-08T00:00:00Z');\nconst heads={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};\nasync function hash(s){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(b=>b.toString(16).padStart(2,'0')).join('');}\nfunction eq(a,b){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}\nfunction access(next=''){return new Response('<!doctype html><html lang=\"ko\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>훈이네 비공개 검수</title><main><h1>훈이네 비공개 검수</h1><form action=\"/__qa_login\" method=\"post\">' +(next?'<input type=\"hidden\" name=\"next\" value=\"push\">':'')+'<label>검수 비밀번호 <input type=\"password\" name=\"pass\" required maxlength=\"40\" autocomplete=\"off\"></label><button>검수 화면 열기</button></form></main>',{status:401,headers:{...heads,'Referrer-Policy':'same-origin','Content-Type':'text/html; charset=utf-8','Content-Security-Policy':\"default-src 'none'; form-action 'self'; frame-ancestors 'none'\"}});}\nexport default {async fetch(req,env){const url=new URL(req.url);if(Date.now()>DEADLINE)return new Response('검수 기간 종료',{status:403,headers:heads});\nif(req.method==='POST'&&url.pathname==='/__qa_login'){\n const origin=req.headers.get('Origin'); if((origin!==url.origin&&!(origin==='null'&&req.headers.get('Sec-Fetch-Site')==='same-origin'))||Number(req.headers.get('Content-Length')||0)>1500)return access();\n const data=await req.formData(); const f=String(data.get('pass')||''); const next=data.get('next')==='push';\n if(!/^[a-f0-9]{40}$/.test(f)||!eq(await hash(f),PASS))return access(next);\n return new Response(null,{status:303,headers:{...heads,Location:next?'/qa-push':'/','Set-Cookie':'__Host-hoonie-qa='+(await hash('qa:'+f))+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600'}});\n}\n\nconst cookie=(req.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('__Host-hoonie-qa='))?.split('=')[1]||'';\nif(!/^[a-f0-9]{64}$/.test(cookie)||!eq(await hash(cookie),SESSION))return access(url.pathname==='/qa-push'||url.pathname==='/qa-push/');\nif(['/_worker.js','/_routes.json'].includes(url.pathname))return new Response(null,{status:404,headers:heads});\nif(req.method==='POST'&&url.pathname==='/__qa_push'){\n const valid=req.headers.get('Origin')===url.origin||(req.headers.get('Origin')==='null'&&req.headers.get('Sec-Fetch-Site')==='same-origin');\n if(!valid||Number(req.headers.get('Content-Length')||0)>1800)return new Response(null,{status:403,headers:heads});\n const raw=await req.text(); if(raw.length>1800)return new Response(null,{status:413,headers:heads});\n const sent=await fetch('https://wbdykhwzchxvyrjqqljs.supabase.co/functions/v1/qa-push-single-device',{method:'POST',headers:{Authorization:'Bearer '+\"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndiZHlraHd6Y2h4dnlyanFxbGpzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMjQ5MzgsImV4cCI6MjExMTcwMDkzOH0.Z4X9VUc2qRcQCad9mG9PPigRD2vGlvwC9hU_5m39Ewc\",'x-qa-token':cookie,'Content-Type':'application/json'},body:raw});\n return new Response(sent.body,{status:sent.status,headers:{...heads,'Content-Type':'application/json'}});\n}\nif(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:heads});\nconst safe=new Headers(req.headers);safe.delete('Cookie');safe.delete('Authorization');\nconst asset=await env.ASSETS.fetch(new Request(req,{headers:safe}));\nconst h=new Headers(asset.headers);for(const [k,v] of Object.entries(heads))h.set(k,v);return new Response(asset.body,{status:asset.status,headers:h});\n}};");
 writeFileSync(join(out,'_routes.json'),'{"version":1,"include":["/*"],"exclude":[]}');
 writeFileSync(join(out,'qa-push.html'),"<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>훈이네 휴대폰 푸시 검수</title><link rel=\"manifest\" href=\"/manifest.webmanifest\"></head><body><main><h1>훈이네 휴대폰 푸시 검수</h1><p>이 휴대폰으로만 검수용 알림 한 건을 보냅니다. 실제 주문이나 고객 알림은 아닙니다.</p><button id=\"send\" disabled>이 기기에 테스트 알림 보내기</button><p id=\"result\" role=\"status\">준비 중…</p></main><script src=\"/qa-push.js\" defer></script></body></html>");
 writeFileSync(join(out,'qa-push.js'),"'use strict';\nconst btn=document.getElementById('send'), out=document.getElementById('result');\nconst key=Uint8Array.from(atob('BLJtN-jXd3ZADRLeMno-SIndYVJrqwtIA6Nq0I4X1o0plMOCIjNr7PFv4LB6h74GkJA1ODFm4CJpZAWFLdvsvv0'.replace(/-/g,'+').replace(/_/g,'/')+'='),x=>x.charCodeAt(0));\nlet registration;\n(async()=>{try{if(!('serviceWorker'in navigator)||!('PushManager'in window)||!('Notification'in window))throw Error('알림을 지원하는 휴대폰 브라우저에서 열어주세요.'); await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}); registration=await navigator.serviceWorker.ready; btn.disabled=false;out.textContent='준비됐어요. 테스트 알림 버튼을 누른 뒤 알림 권한을 허용해 주세요.';}catch(e){out.textContent=e.message;}})();\nbtn.onclick=async()=>{btn.disabled=true;try{if(await Notification.requestPermission()!=='granted')throw Error('이 사이트의 알림 권한을 허용해 주세요.'); let sub=await registration.pushManager.getSubscription();if(sub&&sub.options.applicationServerKey&&String(new Uint8Array(sub.options.applicationServerKey))!==String(key))throw Error('검수본의 기존 알림 설정을 먼저 지워주세요.');sub=sub||await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});const r=await fetch('/__qa_push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(sub.toJSON())});if(!r.ok)throw Error('발송 서버 오류 ('+r.status+').');out.textContent='발송 요청이 접수됐어요. 휴대폰에 알림이 실제 도착했는지 확인해 주세요.';}catch(e){out.textContent=e.message;btn.disabled=false;}};\n");
 if(existsSync('cf-private-dist')) rmSync('cf-private-dist',{recursive:true,force:true});
 renameSync(out,'cf-private-dist');
 console.log('Built cf-private-dist against hoonie-test; production integrations absent.');
} finally { if(existsSync(out)) rmSync(out,{recursive:true,force:true}); }