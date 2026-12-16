import {nextDay as shift,recommend} from './operations.mjs'
const won=x=>Math.round(x).toLocaleString('ko-KR')+'원'
const norm=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/\s/g,'')
const table='hoonie_chat_events'
export function topic(text){
 const q=norm(text)
 if(/거래처.*(비교|단가|저렴)|매입단가비교|최저매입가/.test(q))return 'vendor'
 if(/수익성|이익순위|마진순위|많이남는/.test(q))return 'profit'
 if(/판매부진|할인추천|행사추천|할인검토/.test(q))return 'slow'
 if(/판매급증|품절위험|품절예방/.test(q))return 'fast'
 if(/매출예측|매출전망|날씨|예상매출/.test(q))return 'weather'
 if(/상품.*순위|매출순위|시간대|요일별|매출분석|인기상품/.test(q))return 'trend'
 return ''
}
export function suppliers(book,end){
 const groups=new Map(),seen=new Set(),from=shift(end,-29)
 for(const t of book){
 if(!t.dated||!t.date||!norm(t.vendor)||!t.id||seen.has(t.id)||t.date<from||t.date>end)continue
 seen.add(t.id)
 for(const r of t.rows){
 const identity=r.productId?'sku:'+r.productId:r.ruleId&&/\d+(?:\.\d+)?\s*(?:kg|g|ml|팩|구|입|과|박스|봉|단)/i.test(r.name)?'name:'+norm(r.name):null
 if(!r.ok||!identity||!r.unit||!Number.isSafeInteger(r.qty)||!Number.isSafeInteger(r.sum)||r.qty<=0||r.sum<=0)continue
 const key=JSON.stringify([t.date,identity,norm(r.unit)])
 const g=groups.get(key)||{day:t.date,name:r.name,unit:r.unit,v:new Map()}
 const k=norm(t.vendor),a=g.v.get(k)||{name:t.vendor,q:0,total:0}
 a.q+=r.qty;a.total+=r.sum;g.v.set(k,a);groups.set(key,g)
 }}
 const list=[]
 for(const g of groups.values()){
 if(g.v.size<2)continue
 const vs=[...g.v.values()].sort((a,b)=>a.total/a.q-b.total/b.q)
 const min=vs[0].total/vs[0].q
 const delta=vs.reduce((s,x)=>s+x.total-x.q*min,0)
 list.push({day:g.day,delta,text:g.day+' '+g.name+' / '+g.unit+'당 '+vs.map(x=>x.name+' '+won(x.total/x.q)+' ('+x.q+g.unit+')').join(' · ')+' / 최저 단가 가정 차액 '+won(delta)})
 }
 return list.sort((a,b)=>b.day.localeCompare(a.day)||b.delta-a.delta)
}
export function profitability(items){
 return items.map(x=>({...x,profit:x.amount-x.cost})).sort((a,b)=>b.profit-a.profit).map((x,i)=>(i+1)+'. '+x.name+' · '+x.qty+x.unit+' / 매출 '+won(x.amount)+' / 원가 '+won(x.cost)+' / 이익 '+won(x.profit)+' ('+(x.profit*100/x.amount).toFixed(1)+'%)')
}
function detail(r){
 return Array.isArray(r.products)&&r.products.length>0&&r.products.every(p=>p.name&&Number.isSafeInteger(p.qty)&&Number.isSafeInteger(p.amount))&&new Set(r.products.map(p=>p.name)).size===r.products.length&&r.products.reduce((s,p)=>s+p.amount,0)===r.sales
}
export function trends(rows,end){
 const endRow=rows.find(r=>r.day===end)
 const top=endRow&&detail(endRow)?[...endRow.products].sort((a,b)=>b.amount-a.amount).slice(0,5).map(p=>p.name+' '+won(p.amount)):[]
 const hrs=Object.entries(endRow?.hours||{})
 const peak=hrs.length&&hrs.every(([h,n])=>/^([0-9]|1[0-9]|2[0-3])$/.test(h)&&Number.isSafeInteger(n))&&hrs.reduce((s,[h,n])=>s+n,0)===endRow.sales?hrs.sort((a,b)=>b[1]-a[1])[0]:null
 const recent=rows.filter(r=>r.day>=shift(end,-27)&&r.day<=end)
 const week=Array.from('월화수목금토일',(name,i)=>{
 const rs=recent.filter(r=>new Date(r.day).getUTCDay()===(i+1)%7)
 return rs.length?name+' '+won(rs.reduce((a,r)=>a+r.sales,0)/rs.length)+'('+rs.length+'일)':''
 }).filter(Boolean)
 return [end+' 상품 매출 · '+(top.join(' / ')||'상세 미확인'),'최고 시간대 · '+(peak?peak[0]+'시대 '+won(peak[1]):'미확인'),'최근 28일 요일별 일평균 · '+(week.join(' / ')||'자료 없음')]
}
function slowItems(source,end){
 const byDay=new Map(source.map(r=>[r.day,r.products]))
 const groups=new Map()
 let pairs=0
 for(let i=0;i<7;i++){
 const now=byDay.get(shift(end,-i)),before=byDay.get(shift(end,-i-7))
 if(!now?.length||!before?.length)continue
 pairs++
 const prior=new Map(before.map(p=>[p.name,p]))
 for(const p of now){
 const q=prior.get(p.name)
 if(!q||q.qty<=0||p.qty<0||q.amount<=0||p.amount<0)continue
 const g=groups.get(p.name)||{name:p.name,days:0,a:0,b:0}
 g.days++;g.a+=p.qty;g.b+=q.qty;groups.set(p.name,g)
 }
 }
 const comparable=[...groups.values()].filter(g=>g.days>=3)
 const hits=comparable.filter(g=>g.a*5<=g.b*4).sort((x,y)=>x.a/x.b-y.a/y.b)
 const fast=comparable.filter(g=>g.a*10>=g.b*13&&g.a-g.b>=5).sort((x,y)=>(y.a-y.b)-(x.a-x.b))
 return {pairs,hits,count:comparable.length,fast}
}
const special=new Set('2026-12-25 2027-01-01 2027-02-06 2027-02-07 2027-02-08 2027-02-09 2027-03-01 2027-05-01 2027-05-03 2027-05-05 2027-05-13 2027-06-06 2027-07-17 2027-07-19 2027-08-15 2027-08-16 2027-09-14 2027-09-15 2027-09-16 2027-10-03 2027-10-04 2027-10-09 2027-10-11 2027-12-25 2027-12-27'.split(' '))
const median=a=>{const x=a.slice().sort((a,b)=>a-b);return Math.round((x[Math.floor((x.length-1)/2)]+x[Math.floor(x.length/2)])/2)}
function project(target,data){
 const weekday=new Date(target).getUTCDay()
 const samples=data.filter(r=>r.day<shift(target,-1)&&r.day>=shift(target,-56)&&new Date(r.day).getUTCDay()===weekday&&!special.has(r.day))
 if(samples.length<2||special.has(target))return null
 return {base:median(samples.map(x=>x.sales)),samples}
}

const wxId=d=>-60000000000-Number(d.replaceAll('-',''))
export async function storeWeather(db,values,today,stamp){
 for(const x of values||[]){
 if(![today,shift(today,1)].includes(x.day)||![x.low,x.high,x.rain,x.issued].every(Number.isFinite)||x.low>x.high||x.low< -80||x.high>70||x.rain<0||x.rain>2000||x.issued>stamp||stamp-x.issued>36*3600000)continue
 const id=wxId(x.day),state='mgr_weather'
 const path=table+'?update_id=eq.'+id+'&state=eq.'+state
 const [prior]=await db(path+'&select=ticket')
 if(prior&&JSON.parse(prior.ticket).issued>=x.issued)continue
 const ticket=JSON.stringify({day:x.day,issued:x.issued,low:x.low,high:x.high,rain:x.rain})
 if(prior)await db(path+'&ticket=eq.'+encodeURIComponent(prior.ticket),'PATCH',{ticket})
 else await db(table,'POST',{update_id:id,state,ticket})
 }
}
function forecast(rows,target,events){
 const wx=events.filter(x=>x.state==='mgr_weather').map(x=>JSON.parse(x.ticket)).find(x=>x.day===target)
 const v=project(target,rows)
 return [target+' '+(special.has(target)?'공휴일 · 예측 보류':v?'예상 매출 '+won(v.base)+' (동일 요일 '+v.samples.length+'일 중앙값)':'요일 자료 부족')+(special.has(shift(target,1))?' · 공휴일 전날':''),
 wx?'단구동 08~20시 '+wx.low+'~'+wx.high+'℃ · 강수 '+wx.rain+'mm · MET Norway '+new Date(wx.issued+32400000).toISOString().slice(5,16).replace('T',' ')+' 발표':'해당 날짜 예보 미수집']
}
export async function insights(db,book,end,sales,kind='',brief=false){
 const today=shift(end,1),tomorrow=shift(end,2)
 if(kind==='vendor')return vendorText(book,today,8)
 const codes=Array.from({length:7},(_,i)=>shift(end,-i).replaceAll('-',''))
 const [daily,details,events]=await Promise.all([
 db('hoonie_pos_daily?branch=eq.dangu&terminal=eq.POS10&day=gte.'+shift(end,-56)+'&day=lte.'+end+'&select=day,sales&order=day.asc'),
 db('hoonie_pos_daily?branch=eq.dangu&terminal=eq.POS10&day=gte.'+shift(end,-13)+'&day=lte.'+end+'&select=day,sales,products,hours&order=day.asc'),
 db(table+'?state=in.(mgr_weather,'+codes.flatMap(c=>['pos_link_'+c,'stock_'+c]).join(',')+')&select=state,update_id,ticket&limit=1000')])
 if(events.length>=1000)throw Error('incomplete')
 const rows=daily.map(r=>details.find(x=>x.day===r.day)||r)
 const trend=trends(rows,end)
 if(kind==='trend')return trend.join('\n')
 const weather=[...forecast(rows,today,events),...forecast(rows,tomorrow,events)]
 if(kind==='weather')return weather.join('\n')+'\n강수는 참고용 · 수량 자동 조정 없음 · https://www.met.no/'
 const ranked=[],history=[]
 for(const d of codes){
 const day=d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6)
 if(!book.some(t=>t.date===day))continue
 const local=async path=>path.startsWith('hoonie_pos_daily')?details.filter(r=>r.day===day):events.filter(r=>path.includes('state=eq.'+r.state+'&'))
 await sales(local,book,day,'',true,history,day===end?ranked:null)
 }
 const profit=profitability(ranked)
 const profitText=end+' 추정 매출총이익 순위 · 판매 확인분만\n'+(profit.slice(0,kind?15:brief?1:4).join('\n')||'확인된 판매 연결 없음 · 판매연결 '+codes[0])
 if(kind==='profit')return profitText
 const {fast,hits,count}=slowItems(details.filter(detail),end)
 const names=a=>a.slice(0,kind?12:3).map(g=>g.name+' '+g.b+'→'+g.a+'개 ('+g.days+'일)').join(' / ')||(count?'해당 없음':'비교일 부족')
 const risk=[],offers=[]
 const priced=hits.length?await db(table+'?update_id=eq.'+(-30000000000-Number(codes[0]))+'&state=eq.margin_prices&select=ticket').catch(()=>[]):[]
 const snap=priced.length?JSON.parse(priced[0].ticket):null
 for(const x of history.filter(r=>r.day===end)){
 const r=recommend(history,x.group,end,x.incoming)
 if(r.reason){risk.push(x.name+' · '+r.reason);continue}
 if(r.qty>0)risk.push(x.name+' 예상 부족 '+r.qty+x.unit+' (추가 매입 추천량에 포함)')
 else if(r.left<r.demand)risk.push(x.name+' 입고 시각 확인')
 if(hits.some(g=>g.name===x.posName)&&r.left>r.demand){
 const prices=snap?.day===end?snap.prices.filter(p=>JSON.stringify([p.productId||norm(p.name),p.unit||''])===x.moneyKey):[]
 const price=prices.length===1?prices[0].price:0
 const offer=Math.ceil(Math.max(x.avg/.8,price*.95)/100)*100
 const check=price>offer?'전일 수집가 '+won(price)+' 기준 검토가 '+won(offer)+' (마진 20% 이상 · 할인 5% 이내, 품절 이력·규격·현재가 재확인 필요)':'단가 또는 할인 여유 확인 필요'
 offers.push(x.name+' · 예상 초과 '+(r.left-r.demand)+x.unit+' · '+check)
 }
 }
 const fastText='판매 급증 · '+names(fast)+'\n품절 점검 · '+(risk.slice(0,kind?8:2).join(' / ')||(history.some(x=>x.day===end)?'예상 부족 없음':'재고 확인 필요'))
 const slowText='판매 부진 · '+names(hits)+'\n'+(offers.join('\n')||'행사 후보 미확정 · 자동 할인 없음')
 if(kind==='fast')return fastText
 if(kind==='slow')return slowText+'\n같은 요일 3일 이상 비교 · PC 장부에서 목표 마진별 할인 검토'
 const sections=[trend.slice(0,brief?2:3).join('\n'),profitText,vendorText(book,brief?end:today,brief?1:4),fastText,slowText,weather.slice(0,brief?2:4).join('\n')]
 return sections.join('\n\n')
}
function vendorText(book,end,n){
 const list=suppliers(book,end)
 return '거래처 단가 · '+end+'까지 30일\n'+(list.length?list.slice(0,n).map(x=>x.text).join('\n')+'\n운송료·품질 차이 제외, 최저가로 전량 매입 가정':'매입일·상품·단위가 같은 두 거래처의 확인 자료 없음')
}
