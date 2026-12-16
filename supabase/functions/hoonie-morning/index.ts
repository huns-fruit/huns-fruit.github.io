import {appendMargin} from './margin.mjs'
import {addChannels} from './channels.mjs'
import {withStore} from './report.mjs'
const digest=async (s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))), b=>b.toString(16).padStart(2,"0")).join("");
Deno.serve(async req=>{
 const out=(status:string)=>Response.json({status});
 if(req.method!=='POST')return new Response(null,{status:405});
 const {ticket}=await req.json().catch(()=>({}))||{};
 if(typeof ticket!=='string'||!/^[-a-f0-9]{36}$/.test(ticket))return new Response(null,{status:403});
 const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
 const token=Deno.env.get('TELEGRAM_BOT_TOKEN');
 if(!key||!token)return out("config");
 async function db(path:string,data?:object){
 const res=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/'+path,{method:data?'PATCH':'GET',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify(data)});
 if(!res.ok)throw Error('db');
 return res.json();
 }
 let day='',stage='claim';
 try{
 const [row]=await db('hoonie_morning?state=eq.queued&ticket=eq.'+await digest(ticket)+'&created_at=gt.'+new Date(Date.now()-300000).toISOString(),{state:'sending',ticket:null});
 if(!row)return new Response(null,{status:403});
 day=row.report_day;
 const [owner]=await db('hoonie_telegram_owner?select=chat_id&test_sent_at=not.is.null');
 if(!owner)throw Error('owner');
 const p=row.payload,n=p.orders,fmt=(x:number)=>x.toLocaleString('ko-KR');
 const delta=p.amount==null||p.prior==null?'확인 필요':p.prior===0?'전주 0원':((p.amount/p.prior-1)*100).toFixed(1)+'%';
 const top=p.top||[],first=top[0]?.product;
 const online=['🛒 온라인 주문 · '+day+' 접수분',
 '유효 주문 '+n+'건 · 취소 '+p.canceled+'건',
 p.amount==null?'주문금액 확인 필요':'주문금액 '+fmt(p.amount)+'원'+(n?' · 객단가 '+fmt(Math.round(p.amount/n))+'원':''),
 '전주 같은 요일 '+p.prevCount+'건 → '+n+'건 · 금액 변화 '+delta,
 '30건 목표 '+(n/30*100).toFixed(1)+'%'+(n<30?' · '+(30-n)+'건 부족':' · 달성'),
 '', '첫 구매 '+p.fresh+'명 · 재구매 '+p.repeat+'명'+(p.unknown?' · 미분류 '+p.unknown+'건':''),
 '컴플레인 접수 '+p.claims+'건 · 현재 전체 미완료 '+p.pending+'건',
 '', '판매 수량 상위 5개 (옵션 합산)',
 ...top.map((t:any,i:number)=>(i+1)+'. '+t.product+' × '+t.qty),
 ...(top.length?[]:['집계할 상품 없음']),
 '', '오늘의 제안',
 first&&p.fresh===0?'첫 구매가 없었습니다. '+first+' 재고를 확인하고 원주 지역 홍보에 가격과 포장 단위를 함께 보여주세요.':first?'인기 상품 '+first+' 옆에 함께 장보기 좋은 소액 상품을 배치해 보세요.':'주문 가능 시간과 판매 중인 상품 노출부터 확인해 보세요.',
 p.pending?'오늘 미완료 컴플레인부터 검토할까요?':first?'오늘도 '+first+' 상품을 첫 화면에 소개할까요?':'오늘 입고 상품을 공지할까요?',
 '결정은 관리자 화면에서 직접 반영해 주세요. 자동 변경은 없습니다.',
 '', '한국시간 · 취소 제외 주문액(정산 전) · 고객 구분은 저장된 연락처별 주문 이력 기준'].join('\n');
 const combined=await withStore(online,{p_start:day,p_end:day,p_item:'',onlineAmount:p.amount},Deno.env.get('SUPABASE_URL')!,key);
 const channels=await addChannels(combined,p,day,Deno.env.get('SUPABASE_URL')!,key);
 const text=await Promise.race([appendMargin(channels,db,day),new Promise<string>(resolve=>setTimeout(()=>resolve(channels),3500))]);
 stage='delivery_unknown';
 const res=await fetch('https://api.telegram.org/bot'+token.trim()+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:owner.chat_id,text,protect_content:true,link_preview_options:{is_disabled:true}}),signal:AbortSignal.timeout(12000),redirect:'error'});
 const reply=await res.json();
 if(!reply.ok){stage='rejected';throw Error();}
 if(String(reply.result.chat.id)!==String(owner.chat_id))throw Error();
 stage='sent';
 await db('hoonie_morning?report_day=eq.'+day,{state:'sent',sent_at:new Date().toISOString(),payload:null});
 return out('sent');
 }catch{
 if(day&&stage!=='sent')await db('hoonie_morning?report_day=eq.'+day+'&state=eq.sending',{state:stage==='claim'?'setup_failed':stage}).catch(()=>{});
 return out(stage==='sent'?'check_log':'failed');
 }
});
