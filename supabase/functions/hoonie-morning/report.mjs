const fmt=n=>Math.round(n).toLocaleString('ko-KR')
const money=n=>fmt(n)+'원'
const pct=(n,d)=>d>0?(100*n/d).toFixed(1)+'%':'계산 불가'
const delta=(n,d)=>d>0?(n>d?'+':'')+pct(n-d,d):'기준값 없음'
const shift=(date,n)=>new Date(Date.parse(date)+86400000*n).toISOString().slice(0,10)
const sum=(rows,k)=>rows.reduce((s,r)=>s+r[k],0)
const avg=r=>r.receipts>0?r.sales/r.receipts:null
export function storeReport(rows,start,end,item='',now=Date.now()){
 const today=new Date(now+32400000).toISOString().slice(0,10)
 const last=end<today?end:shift(today,-1)
 const subset=rows.filter(r=>r.day>=start&&r.day<=last)
 const title='🍎 단구점 POS · '+start+(start===end?'':' ~ '+end)
 const lines=[title]
 const latest=rows.filter(r=>r.day<=last).sort((a,b)=>b.day.localeCompare(a.day))[0]
 if(end>=today)lines.push('오늘 POS는 마감 후 다음 날 수집합니다.')
 if(!subset.length){
  lines.push(start<=last?'해당 기간 POS 미수집 · 0원으로 처리하지 않았습니다.':'실시간 매장 매출은 확인할 수 없습니다.')
  if(latest)lines.push('최근 확인일 '+latest.day+' · '+money(latest.sales))
  return lines.join('\n')
 }
 const count=(Date.parse(last)-Date.parse(start))/86400000+1
 const total=sum(subset,'sales'),bills=sum(subset,'receipts'),discount=sum(subset,'discount')
 const complete=count===subset.length
 lines.push((complete?(last===end?'매출 ':'어제까지 매출 '):'일부 집계 '+subset.length+'/'+count+'일 · ')+money(total),
 '전표 '+fmt(bills)+'건'+(bills>0?' · 건당 '+money(total/bills):''),
 '할인 '+money(discount)+' · 카드 비중 '+pct(sum(subset,'card'),total))
 if(!complete)lines.push('누락일이 있어 전체 기간 합계와 증감률은 보류합니다.')
 if(count>1&&complete){
  const offset=count<=7?7:count
  const before=rows.filter(x=>x.day>=shift(start,-offset)&&x.day<=shift(last,-offset))
  if(before.length===count){
   const oldSales=sum(before,'sales'),oldBills=sum(before,'receipts')
   lines.push(shift(start,-offset)+' ~ '+shift(last,-offset)+' 대비 매출 '+delta(total,oldSales)+' · 전표 '+delta(bills,oldBills))
  }else lines.push('비교 기간 자료 부족 · 증감률 보류')
 }
 if(count===1){
  const r=subset[0]
  for(const [label,offset] of [['전일',-1],['전주 같은 요일',-7]]){
   const prev=rows.find(x=>x.day===shift(start,offset))
   if(!prev){lines.push(label+' 자료 없음');continue}
   lines.push(label+' 대비 '+delta(total,prev.sales)+' · 전표 '+delta(bills,prev.receipts)+(avg(prev)>0&&avg(r)!=null?' · 건당 '+delta(avg(r),avg(prev)):''))
   if(offset===-7&&avg(prev)>0&&avg(r)!=null&&total!==prev.sales){
    const volume=(bills-prev.receipts)*avg(prev)
    const ticket=total-prev.sales-volume
    const part=Math.abs(volume)>Math.abs(ticket)?'전표 수':'전표당 금액'
    lines.push('전주와의 매출 차이 '+money(Math.abs(total-prev.sales))+' · '+part+' 변화의 영향이 더 큽니다.')
   }
  }
  const month=rows.filter(x=>x.day>=start.slice(0,8)+'01'&&x.day<=start)
  if(month.length===Number(start.slice(-2)))lines.push('월 누적 '+money(sum(month,'sales')))
 }
 const hourTotals=new Map(), products=new Map()
 for(const r of subset){
  for(const [h,v] of Object.entries(r.hours||{}))hourTotals.set(h,(hourTotals.get(h)||0)+v)
  for(const p of r.products||[]){
   if(item&&!p.name.replace(/\s/g,'').includes(item))continue
   const x=products.get(p.name)||{name:p.name,qty:0,amount:0}
   x.qty+=p.qty;x.amount+=p.amount;products.set(p.name,x)
  }
 }
 if(hourTotals.size&&subset.every(r=>Object.keys(r.hours||{}).length&&Object.values(r.hours).reduce((a,b)=>a+b,0)===r.sales)){
  const [h,v]=[...hourTotals].sort((a,b)=>b[1]-a[1])[0]
  lines.push('매출 집중 시간 '+h+'시대 · '+money(v)+' ('+pct(v,total)+')')
 }
 const top=[...products.values()].sort((a,b)=>b.amount-a.amount).slice(0,3)
 if(top.length){
  lines.push('확인된 상품만 집계 · 일부 품목/일자 누락 가능')
  for(const p of top)lines.push(p.name+' × '+fmt(p.qty)+' · '+money(p.amount)+(count===1?' ('+pct(p.amount,total)+')':''))
  if(count===1&&total>0&&top[0].amount>=total*0.25)lines.push(top[0].name+' 매출 비중이 25% 이상입니다. 진열 재고와 남은 물량을 먼저 확인하세요.')
 }else if(item)lines.push(item+' POS 판매량 미확인 · 판매 0으로 단정할 수 없습니다.')
 lines.push('온라인 주문이 POS에 포함될 수 있어 합산하지 않습니다. 순수 오프라인 금액은 미확정입니다.')
 return lines.join('\n')
}
export async function withStore(online,p,base,key,now=Date.now()){
 const start=p.p_start,end=p.p_end
 try{
  const from=[shift(start,-31),start.slice(0,8)+'01'].sort()[0]
  const res=await fetch(base+'/rest/v1/hoonie_pos_daily?select=*&branch=eq.dangu&terminal=eq.POS10&day=gte.'+from+'&day=lte.'+end+'&order=day.asc',
   {headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(3000)})
  if(!res.ok)throw Error()
  const rows=await res.json()
  const daily=rows.find(r=>r.day===start)
  let ratio=''
  if(start===end&&daily?.sales>0&&Number.isFinite(p.onlineAmount)){
   ratio=p.onlineAmount<=daily.sales?'\nPOS 대비 온라인 접수액 '+pct(p.onlineAmount,daily.sales)+' · 접수일과 결제일 차이 가능':'\n온라인 접수액이 POS보다 큽니다. 결제일과 입력 누락을 확인하세요.'
  }
  return storeReport(rows,start,end,p.p_item,now)+ratio+'\n\n'+online
 }catch{return '단구점 POS 조회 지연 · 온라인 자료만 표시합니다.\n\n'+online}
}
