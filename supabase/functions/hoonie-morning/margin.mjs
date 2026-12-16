import {topic,insights} from './insights.mjs'
import {operations,isOps,recommend,nextDay} from './operations.mjs'
import {mapped} from './product-link.mjs'
const norm=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'').toLowerCase()
const won=n=>Math.round(n).toLocaleString('ko-KR')+'원'
const date=t=>new Date(t+32400000).toISOString().slice(0,10)
const id=d=>-30000000000-Number(d.replaceAll('-',''))
const table='hoonie_chat_events'
const pct=n=>n.toFixed(2)+'%'
const moneyKey=r=>JSON.stringify([r.productId||norm(r.name),r.unit||''])
export function stockSummary(open,waste,g,p){
 if(![open,waste,g.qty,p.qty].every(n=>Number.isSafeInteger(n)&&n>=0))return null
 const available=open+g.qty,left=available-p.qty-waste
 if(left<0||available===0)return null
 return '기초 '+open+' + 매입 '+g.qty+' − 판매 '+p.qty+' − 폐기 '+waste+' = 예상 잔여 '+left+g.unit+' · 판매 소진율 '+pct(100*p.qty/available)
}
async function inventory(db,valid,confirmed,compact,cmd){
 const state='stock_'+compact
 const data=new Map()
 const input=cmd.match(/^재고입력(\d{8})([a-f0-9]{8})기초(\d{1,7})폐기(\d{1,7})(?:입고(\d{1,7}))?$/)
 const active=valid.filter(x=>confirmed.get(x.id)===x.signature)
 if(cmd.startsWith('재고입력')){
 if(!input)return {error:'재고입력 날짜 확인코드 기초 수량 폐기 수량 순서로 보내 주세요.'}
 const x=active.find(v=>v.code===input[2])
 if(!x||input[1]!==compact)return {error:'그날 판매 확인을 먼저 완료해 주세요. 판매연결 '+compact}
 const open=Number(input[3]),waste=Number(input[4])
 if(!stockSummary(open,waste,x.g,x.p))return {error:'판매와 폐기 합계가 기초재고와 매입 합계를 초과합니다. 저장하지 않았습니다.'}
 const id=x.id-400000000000000
 const ticket=JSON.stringify({signature:x.signature,open,waste,incoming:input[5]==null?null:Number(input[5])})
 const path=table+'?update_id=eq.'+id+'&state=eq.'+state
 const [old]=await db(path+'&select=ticket')
 if(old?.ticket!==ticket){
 const saved=old?await db(path+'&ticket=eq.'+encodeURIComponent(old.ticket),'PATCH',{ticket}):await db(table,'POST',{update_id:id,state,ticket})
 if(!saved.length)return {error:'저장 충돌 · 재고조회 '+compact+' 후 다시 확인해 주세요.'}
 }
 active.sort((a,b)=>Number(b===x)-Number(a===x))
 valid.sort((a,b)=>Number(b===x)-Number(a===x))
 }
 if(active.length){
 const rows=await db(table+'?state=eq.'+state+'&select=ticket')
 for(const r of rows){
 try{const v=JSON.parse(r.ticket);data.set(v.signature,v)}catch{}
 }
 }
 return {data,input}
}
const posCommand=/^(?:재고입력|재고조회|어제재고|판매확인|판매취소|판매연결|(?:오늘|어제)?(?:포스|pos)?(?:매출총이익|판매이익|실판매마진|판매마진))/i
const digestSale=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('')
export async function sales(db,book,day,cmd='',brief=false,history=null,ranked=null){
 const compact=day.replaceAll('-','')
 const change=cmd.match(/^판매(확인|취소)(\d{8})([a-f0-9]{8})$/i)
 const [row]=await db('hoonie_pos_daily?branch=eq.dangu&terminal=eq.POS10&day=eq.'+day+'&select=day,sales,products')
 const items=row?.products
 const title='📊 '+day+' POS 추정 매출총이익'
 if(row?.day!==day||!Array.isArray(items)||!items.length)return title+' · 상품별 판매자료 미수집'
 if(items.some(p=>!p.name||!Number.isSafeInteger(p.qty)||!Number.isSafeInteger(p.amount))||new Set(items.map(p=>norm(p.name))).size!==items.length||items.reduce((s,p)=>s+p.amount,0)!==row.sales)return title+' · 품목 합계 또는 중복 확인 필요'
 const {groups}=aggregate(book,day)
 if(!groups.length)return title+' · 같은 날 확인된 매입 없음'
 const pairs=[]
 for(const p of items){
 if(p.qty<=0||p.amount<=0)continue
 const name=norm(p.name)
 const candidates=groups.filter(g=>g.aliases.some(a=>a===name||(name.length>=2&&a.includes(name))||(name==='귤'&&a.includes('귤'))))
 if(candidates.length!==1)continue
 const g=candidates[0]
 if(g.unit==='단위'||g.qty<p.qty)continue
 const signature=await digestSale(JSON.stringify([day,name,p.qty,p.amount,g.group,g.name,g.qty,g.total]))
 const id=-1000000000000-parseInt((await digestSale(day+'|'+name)).slice(0,12),16)
 pairs.push({p,g,signature,id,code:signature.slice(0,8)})
 }
 const valid=pairs.filter(x=>pairs.filter(y=>y.g===x.g||y.code===x.code).length===1)
 if(!valid.length)return title+' · 단일 규격과 수량을 대조할 수 없어 계산 보류'
 const state='pos_link_'+compact
 const confirmed=new Map((await db(table+'?state=eq.'+state+'&select=update_id,ticket')).map(r=>[r.update_id,r.ticket]))
 let note=''
 if(change){
 const x=valid.find(v=>v.code===change[3].toLowerCase())
 if(change[2]!==compact||!x)return '확인 코드가 만료됐거나 자료가 바뀌었습니다. 판매연결 '+compact+' 조회 후 다시 확인해 주세요.'
 const old=confirmed.get(x.id)
 if(change[1]==='취소'&&old!==x.signature)return '현재 확인된 연결이 없습니다.'
 const next=change[1]==='확인'?x.signature:'off'
 if(old!==next){
 const saved=old===undefined?await db(table,'POST',{update_id:x.id,state,ticket:next}):await db(table+'?update_id=eq.'+x.id+'&state=eq.'+state+'&ticket=eq.'+old,'PATCH',{ticket:next})
 if(!saved.length)return '저장 상태가 변경됐습니다. 판매연결 '+compact+' 조회 후 다시 확인해 주세요.'
 confirmed.set(x.id,next)
 }
 note=day+' '+x.p.name+' 판매 연결 '+change[1]+' 완료 · 이날만 적용'
 valid.sort((a,b)=>Number(b===x)-Number(a===x))
 }
 let total=0,cost=0,count=0
 const details=[],pending=[],stocks=[]
 const inv=await inventory(db,valid,confirmed,compact,cmd).catch(()=>({error:'재고 기록 조회 지연 · 재고조회 '+compact+' 로 확인해 주세요.'}))
 if(inv.error&&cmd.startsWith('재고입력'))return inv.error
 if(inv.input)note=day+' '+valid[0].p.name+' 기초재고·폐기 일계 저장 완료 (재입력 시 덮어쓰기)'

 for(const {p,g,id,signature,code} of valid){
 const key=compact+' '+code
 const info=p.name+' '+p.qty+'개 '+won(p.amount)+' ↔ '+label(g)+' '+p.qty+g.unit
 if(confirmed.get(id)!==signature){pending.push(info+'\n판매확인 '+key);continue}
 const c=g.total*p.qty/g.qty
 if(ranked)ranked.push({name:g.name,qty:p.qty,unit:g.unit,amount:p.amount,cost:c})
 total+=p.amount;cost+=c;count++
 const v=inv.data?.get(signature)
 const summary=v&&stockSummary(v.open,v.waste,g,p)
 if(history&&summary&&g.comparable)history.push({day,posName:p.name,avg:g.avg,moneyKey:g.k,group:g.group,name:g.name,unit:g.unit,sold:p.qty,waste:v.waste,left:v.open+g.qty-p.qty-v.waste,incoming:v.incoming,confirmed:true})
 const guide='재고입력 '+key+' 기초 [수량] 폐기 [수량] 입고 [다음날 예정량]'
 stocks.push(p.name+' · '+(summary||'기초·폐기 미입력'))
 details.push(info+'\n원가 '+won(c)+' · 이익 '+won(p.amount-c)+' ('+pct(100*(1-c/p.amount))+')\n판매취소 '+key+'\n'+(summary?summary+' · 입고 예정 '+(v.incoming??'미확인'):'잔여 재고 미확정')+'\n'+guide)
 }
 const lines=[note,title,count?'확인 '+count+'/'+items.length+'품목 · 매출 '+won(total)+' · 이익 '+won(total-cost)+' ('+pct(100*(1-cost/total))+')':'연결 확인 전 · 이익 계산 보류']
 if(inv.error)lines.push(inv.error)
 if(brief&&stocks.length)lines.push(...stocks.slice(0,2))
 if(!brief&&count)lines.push('기초는 매입 전 수량, 폐기는 하루 전체 수량입니다. 없으면 0을 입력하세요.')
 const search=cmd.match(/^(?:판매연결|재고조회)\d{8}(.+)$/)?.[1]
 const show=arr=>search?arr.filter(v=>norm(v).includes(search)):arr
 if(!brief)lines.push(...show(details).slice(0,5))
 if(show(pending).length)lines.push('전량 같은 규격이고 판매 1개가 매입 1단위일 때만 아래 명령을 보내세요. 혼합 판매는 제외합니다.',...show(pending).slice(0,brief?2:8))
 if(!brief&&(pending.length>8||details.length>5))lines.push('품명 검색 · 판매연결 '+compact+' 품명')
 if(brief&&pending.length)lines.push('판매 확인 후 기초재고와 폐기를 입력하면 잔여 재고를 계산합니다.')
 if(brief&&pending.length>2)lines.push('더 보기 · 판매연결 '+compact)
 lines.push('확인 품목만 당일 평균 매입원가 적용 · 온라인 중복 합산 없음')
 return fitReply(lines.filter(Boolean).join('\n'))
}
export function isMargin(s){return !!topic(s)||isOps(s)||posCommand.test(norm(s))||/(?:판매가(?:격)?|가격|판가)추천|추천(?:판매가|가격|가)|적정판매가|얼마에팔까|마진|이익률|이윤|매입총액|총매입|매입액|매입금액|매입얼마|얼마.*남[아는겨]|얼마.*팔아|남기려면|남길려면/.test(norm(s))}
export async function storePrices(payload,db){
 const {day,ts,prices}=payload||{}
 if(!Number.isSafeInteger(ts)||ts>Date.now()+60000||date(ts)!==day||!Array.isArray(prices)||prices.length>350||!prices.every(x=>typeof x.name==='string'&&x.name.length<100&&Number.isSafeInteger(x.price)&&x.price>0&&x.price<100000000))return 400
 const key=id(day),ticket=JSON.stringify({day,ts,prices})
 const made=await db(table,'POST',{update_id:key,state:'margin_prices',ticket})
 if(!made.length){
 const path=table+'?update_id=eq.'+key+'&state=eq.margin_prices'
 const [row]=await db(path+'&select=ticket')
 if(!row||JSON.parse(row.ticket).ts>ts)return 409
 await db(path,'PATCH',{ticket})
 }
 return 200
}
export function aggregate(book,day,prices=[]){
 const g=new Map(),seen=new Set()
 let pending=0,undated=false
 for(const t of book){
 if(t.date!==day||seen.has(t.id))continue
 seen.add(t.id)
 for(const r of t.rows){
 if(!r.ok||!Number.isSafeInteger(r.qty)||r.qty<1||!Number.isSafeInteger(r.sum)||r.sum<=0){if(r.why!=='제외')pending++;continue}
 if(!t.dated)undated=true
 const k=moneyKey(r),group=k+JSON.stringify(r.productId?'':norm(t.vendor)||t.id)
 const row=g.get(group)||{group,comparable:!!(r.unit&&(r.productId||norm(t.vendor))),name:r.name,unit:r.unit||'단위',vendor:r.productId?'':t.vendor,aliases:[],qty:0,total:0,k}
 row.qty+=r.qty;row.total+=r.sum
 row.aliases.push(norm(r.originalName),norm(r.name))
 g.set(group,row)
 }}
 const groups=[...g.values()].sort((a,b)=>b.total-a.total)
 for(const x of groups){
 x.avg=x.total/x.qty
 const matches=prices.filter(r=>moneyKey(r)===x.k)
 if(matches.length===1&&matches[0].price>0)x.price=matches[0].price
 }
 return {groups,pending,undated,total:groups.reduce((s,r)=>s+r.total,0)}
}
const priceFor=(x,p)=>Math.ceil((x.total*10000)/(x.qty*(10000-Math.round(p*100))))
function suggested(x,targets,brief){
 const rows=targets.map(p=>{
 const recommended=Math.ceil(priceFor(x,p)/100)*100
 const diff=recommended-x.price
 const change=brief||!x.price?'':diff<=0?' (수집가로 충족)':' (+'+won(diff)+')'
 return p+'% '+won(recommended)+change
 })
 return (brief||!x.price?'추천가 (100원 올림)':'추천가 (100원 올림 · 당일 수집가 대비)')+(brief?' ':'\n')+rows.join(brief?' · ':'\n')
}
function metrics(x,price){
 const revenue=price*x.qty,profit=revenue-x.total
 return {profit,rate:100*profit/revenue}
}
function label(x){return (x.vendor?x.vendor+' · ':'')+x.name}
// Compare confirmed quantities at today's selling price to isolate cost changes.
export function costWarnings(book,day,list){
 const remaining=new Map(list.filter(x=>x.price&&x.comparable).map(x=>[x.group,x]))
 const alerts=[]
 const days=[...new Set(book.map(t=>t.date).filter(d=>d&&d<day))].sort().reverse()
 for(const d of days){
 if(!remaining.size)break
 for(const prev of aggregate(book,d).groups){
 const x=remaining.get(prev.group)
 if(!x)continue
 remaining.delete(prev.group)
 const delta=x.avg-prev.avg
 if(delta<0.5)continue
 const impact=100*delta/x.price
 if(impact<0.005)continue
 alerts.push({impact,text:label(x)+' · '+d+' 대비 '+x.unit+'당 '+won(prev.avg)+' → '+won(x.avg)+' · 마진율 '+impact.toFixed(2)+'%p 하락'})
 }}
 return alerts.sort((a,b)=>b.impact-a.impact).map(a=>a.text)
}
export function render(book,day,prices,options={}){
 const {groups,pending,undated,total}=aggregate(book,day,prices)
 const {query='',target,threshold,override,brief}=options
 const title='🧾 '+day+' 매입'+(undated?' (접수일 포함)':'')
 if(!groups.length)return title+' · '+(pending?'미확인 '+pending+'줄 · 원가 확인 필요':'확인된 매입 기록 없음')
 const lines=[title+' · '+won(total)+(pending?' · 확인 대기 '+pending+'줄 제외':'')]
 if(options.totalOnly)return lines[0]
 let list=groups.filter(x=>!query||x.aliases.some(s=>s.includes(query)))
 if(!list.length)return title+' · 해당 품목의 확인된 매입이 없습니다.'
 if(override&&list.length!==1)return '판매가를 적용할 품목을 규격까지 지정해 주세요.'
 const missing=list.filter(x=>!x.price).length
 if(threshold!=null){
 lines.push('예상 마진율 '+threshold+'% 이하')
 list=list.filter(x=>x.price&&metrics(x,x.price).rate<=threshold+1e-8)
 if(!list.length)lines.push('판매가 확인분 중 해당 없음')
 if(missing)lines.push('판매가 미확인 '+missing+'개 제외')
 }
 if(!override&&target==null){
 const alerts=costWarnings(book,day,list)
 if(alerts.length){
 const cap=brief?2:5
 lines.push('⚠️ 원가 상승 '+alerts.length+'건 · 당일 판매가 고정 시',...alerts.slice(0,cap))
 if(alerts.length>cap)lines.push('외 '+(alerts.length-cap)+'건 · 품명으로 조회하세요.')
 }
 }
 const limit=brief?3:options.recommend?5:8
 for(const x of list.slice(0,limit)){
 const price=override||x.price
 lines.push(label(x)+' · '+x.qty+x.unit+' · 평균 원가 '+won(x.avg))
 if(!brief)lines.push('매입 합계 '+won(x.total))
 if(target!=null)lines.push('목표 '+target+'% 최소 판매가 '+won(priceFor(x,target)))
 if(price){
 const {profit,rate}=metrics(x,price)
 lines.push((override?'가정 판매가 ':'당일 수집가 ')+won(price)+' · 예상 마진 '+pct(rate))
 lines.push('단위당 '+won(profit/x.qty)+' · 전량 판매 시 '+won(profit))
 }else if(target==null)lines.push('당일 판매가 미확인 · 마진 보류')
 if((brief||options.recommend)&&!override&&threshold==null)lines.push(suggested(x,target==null?[20,25,30]:[target],brief))
 }
 if(list.length>limit)lines.push('외 '+(list.length-limit)+'개 · 품명으로 조회하세요.')
 lines.push('매입원가만 차감한 예상치입니다. 실제 판매이익은 아닙니다.')
 return lines.join('\n')
}
export function intent(s,now=Date.now()){
 const str=norm(s).replace(/,/g,'')
 const iso=str.match(/20\d\d-\d\d-\d\d/)?.[0]
 const md=str.match(/(\d{1,2})월(\d{1,2})일/)
 const day=iso||(md?date(now).slice(0,4)+'-'+md[1].padStart(2,'0')+'-'+md[2].padStart(2,'0'):str.includes('그제')?date(now-172800000):str.includes('어제')?date(now-86400000):str.includes('오늘')?date(now):null)
 const rate=str.match(/(\d+(?:\.\d+)?)\s*(?:%|퍼센트|프로|퍼)/)
 const value=str.match(/(\d+)원/)
 const threshold=rate&&/이하/.test(str)?+rate[1]:null
 const target=rate&&threshold==null?+rate[1]:null
 const recommend=/추천|적정판매가|얼마에팔까/.test(str)
 const query=str.replace(/판매가격|적정판매가|판가|추천가|추천|팔까|목표|20\d\d-\d\d-\d\d|\d+월\d+일|오늘|어제|그제|[?!.~]|얼마나|얼마|가격|어느정도|총매입금액|원가대비|내려면|원하려면|맞추려면|남기려면|마진율|마진|이익률|이윤|매출총이익|예상이익|총매입액|총매입|매입총액|매입금액|매입액|매입|총액|총|전체|알려줘|보여줘|계산해줘|조회|상품|품목|이하|남기려면|남길려면|남아요|남아|팔아야|팔면|판매가|몇퍼센트|몇프로|몇퍼|몇|어떻게|되나요|되지|일까|이야|인가요|해줘|야|예상|좀|\d+(?:\.\d+)?(?:%|퍼센트|프로|퍼)|\d+원/g,'').replace(/(?:으로|에서|은|는|이|가|을|를|에|로|도|해|줘|지|요|야)+$/g,'')
 return {day,query,recommend,target,threshold,override:value?Number(value[1]):null,totalOnly:!query&&/총매입|매입총액|매입액|매입금액|매입얼마/.test(str)}
}
async function readBook(db){
 const book=[]
 for(let offset=0;offset<5000;offset+=500){
 const batch=await db(table+'?state=like.cost_book_*&select=ticket&order=started.desc,update_id.desc&limit=500&offset='+offset)
 book.push(...batch.map(x=>mapped(JSON.parse(x.ticket))))
 if(batch.length<500)break
 if(offset===4500)throw Error('incomplete')
 }
 return book
}
export async function margin(db,s,reportDay=null,now=Date.now()){
 const last=reportDay||date(now-86400000)
 const plan=/^(내일)?매입추천/.test(norm(s))
 if(!reportDay&&isOps(s)&&!plan&&!/^(종합보고|경영보고)/.test(norm(s)))return operations(db,s,last)
 const opt=reportDay?{day:reportDay,brief:true}:intent(s,now)
 if(opt.target>=100||opt.override===0||opt.override>99999999)return '판매가는 양수, 목표 마진율은 100% 미만으로 입력해 주세요.'
 const book=await readBook(db)
 if(!reportDay&&topic(s))return fitReply(await insights(db,book,last,sales,topic(s)),3800)
 const cmd=norm(s)
 if(!reportDay&&isOps(s)){
 const forecast=await purchasePlan(db,book,last)
 if(plan)return forecast
 const summary=await insights(db,book,last,sales).catch(()=>'상세 분석 조회 지연')
 return fitReply((await operations(db,s,last))+'\n'+forecast+'\n\n'+summary,3850)
 }
 if(!reportDay&&posCommand.test(cmd)){
 const digits=cmd.match(/\d{8}/)?.[0]
 if(/^판매(확인|취소)/.test(cmd)&&!/^판매(확인|취소)\d{8}[a-f0-9]{8}$/.test(cmd))return '보고에 표시된 날짜와 확인 코드를 함께 보내 주세요.'
 const d=digits?digits.slice(0,4)+'-'+digits.slice(4,6)+'-'+digits.slice(6):opt.day||date(now-86400000)
 if(!Number.isFinite(Date.parse(d))||date(Date.parse(d))!==d||d>=date(now))return '마감된 날짜만 조회할 수 있습니다. 예시 “판매연결 20261215”'
 return sales(db,book,d,cmd)
 }
 const relevant=book.filter(t=>t.date<=date(now)&&t.rows.some(r=>!opt.query||[r.name,r.originalName].some(n=>norm(n).includes(opt.query))))
 const day=opt.day||relevant.map(t=>t.date).sort().at(-1)
 if(!day)return '해당 품목의 매입 기록을 찾지 못했습니다. 예시 “귤 마진”, “오늘 매입 총액”.'
 const [price]=await db(table+'?update_id=eq.'+id(day)+'&state=eq.margin_prices&select=ticket')
 const snap=price?JSON.parse(price.ticket):null
 const result=render(book,day,snap?.day===day?snap.prices:[],opt)
 if(reportDay&&book.some(t=>t.date===day)){
 try{const [sold,plan]=await Promise.all([sales(db,book,day,'',true),purchasePlan(db,book,day).catch(()=>'')]);return result+'\n\n'+sold+(plan?'\n'+plan.split('\n').slice(0,2).join('\n'):'')}catch{return result+'\nPOS 판매 연결 조회 지연'}
 }
 return (!opt.day?'최근 매입 기준\n':'')+result
}
export async function purchasePlan(db,book,day){
 const history=[]
 const days=Array.from({length:7},(_,i)=>nextDay(day,-i)).filter(d=>book.some(t=>t.date===d))
 if(!days.length)return '매입 추천 보류 · 최근 7일 매입 기록 없음'
 const codes=days.map(d=>d.replaceAll('-',''))
 const [pos,events]=await Promise.all([db('hoonie_pos_daily?branch=eq.dangu&terminal=eq.POS10&day=gte.'+nextDay(day,-6)+'&day=lte.'+day+'&select=day,sales,products'),db(table+'?state=in.('+codes.flatMap(c=>['pos_link_'+c,'stock_'+c]).join(',')+')&select=state,update_id,ticket&limit=1000')])
 if(events.length>=1000)return '매입 추천 보류 · 기록 범위 확인 필요'
 for(const d of days){
 const local=async path=>path.startsWith('hoonie_pos_daily')?pos.filter(r=>r.day===d):events.filter(r=>path.includes('state=eq.'+r.state+'&'))
 await sales(local,book,d,'',true,history)
 }
 const latest=history.filter(x=>x.day===day)
 if(!latest.length)return '매입 추천 보류 · '+day+' 판매 연결과 기초재고·폐기를 확인하세요.'
 return latest.slice(0,8).map(x=>{
 const r=recommend(history,x.group,day,x.incoming)
 if(r.reason)return x.name+' · '+r.reason
 const excess=r.left+r.incoming-r.demand
 return r.day+' '+r.name+' · 판매 예상 '+r.demand+x.unit+' / 재고 '+r.left+' / 입고 '+r.incoming+' → 추가 매입 '+r.qty+x.unit+(excess>0?' ⚠ 예상 판매량보다 '+excess+x.unit+' 많음':'')
 }).join('\n')
}
export function fitReply(value,max=3900){
 const text=String(value)
 if(text.length<=max)return text
 const note='\n일부 생략 · 날짜나 품목을 지정해 조회하세요.'
 const prefix=text.slice(0,max-note.length)
 const i=prefix.lastIndexOf('\n')
 return (i>prefix.length/2?prefix.slice(0,i):prefix.replace(/[\uD800-\uDBFF]$/,'') )+note
}
export async function appendMargin(text,db,day,budget=3200){
 const memo=new Map()
 function read(path){
 if(!memo.has(path))memo.set(path,Promise.resolve().then(()=>db(path)))
 return memo.get(path)
 }
 let timer
 const cutoff=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),budget)})
 const limited=async(task,label)=>{
 const result=await Promise.race([task.catch(()=>null),cutoff])
 return result||label+' 조회 지연'
 }
 try{
 const [extra,ops,analysis]=await Promise.all([
 limited(margin(read,'',day),'매입 통계'),
 limited(operations(read,'종합보고',day,true),'경영 보고'),
 limited(readBook(read).then(book=>insights(read,book,day,sales,'',true)),'상세 분석')
 ])
 const parts=[extra,ops,...analysis.split('\n\n')]
 const full=[text,...parts].join('\n\n')
 if(full.length<=4000)return full
 const note='\n\n일부 항목 생략 · 점장에게 “종합보고” 또는 “판매연결 '+day.replaceAll('-','')+'”로 조회하세요.'
 if(text.length+note.length>4000&&text.length<=4096-note.length)return text+note
 let out=fitReply(text,4000-note.length)
 for(const part of parts)if(out.length+part.length+2+note.length<=4000)out+='\n\n'+part
 return out+note
 }catch{return fitReply(text+'\n매입 통계 조회 지연 · 기존 보고 유지',4000)}
 finally{clearTimeout(timer)}
}
