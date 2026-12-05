// Cloudflare Pages staging only. Never deploy the repository root.
import {cpSync,existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync,renameSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const production = 'hiulxicbowkffoxjtvye';
const project = 'wbdykhwzchxvyrjqqljs';
const origin = 'https://' + project + '.supabase.co';
const key = process.env.HOONIE_TEST_ANON_KEY || '';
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
   s=once(s,/function kstDate\(\)\{\s*var d = new Date\(\);/, 'function kstDate(){ var testClock = location.hostname === "hoonie-retail-test.pages.dev" && new URLSearchParams(location.search).get("qaClock") === "delivery-20261206-2105"; var d = testClock ? new Date("2026-12-06T21:05:00+09:00") : new Date();');
   s=once(s,/var NTFY_URL\s*=\s*"[^"]+";/,'var NTFY_URL = "";');
   s=once(s,/function pushNewOrderAlert\(ord\)\s*\{/, 'function pushNewOrderAlert(ord){ return; // staging: no live order alerts\n');
   return once(s,/var CARD_PAYMENT_ENABLED\s*=\s*(?:true|false);/,'var CARD_PAYMENT_ENABLED = false;');
 });
 for (const f of ['index.html','admin.html']) rewrite(f,s=>{
   s=s.replace(/<script\b[^>]*src=["']https:\/\/(?:js\.tosspayments\.com|wcs\.naver\.net)[^"']+["'][^>]*><\/script>/gi,'')
      .replace(/<script\b[^>]*>\s*if\(!wcs_add\)[\s\S]*?<\/script>/gi,'');
   s=once(s,/<title>/i,'<meta name="robots" content="noindex, nofollow"><title>[테스트] ');
   return once(s,/<body[^>]*>/i,m=>m+'<div role="status" style="padding:10px;background:#fff0c4;color:#361f00;text-align:center;font-weight:700">훈이네 테스트몰 · 실제 주문·결제·입금 금지 · 가짜 정보만 입력하세요</div>');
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
 if(existsSync('cf-stage-dist')) rmSync('cf-stage-dist',{recursive:true,force:true});
 renameSync(out,'cf-stage-dist');
 console.log('Built cf-stage-dist against hoonie-test; production integrations absent.');
} finally { if(existsSync(out)) rmSync(out,{recursive:true,force:true}); }