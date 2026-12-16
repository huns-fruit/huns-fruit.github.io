const names={threads:'쓰레드',soso:'소소마켓',daangn:'당근'}
const num=n=>Number(n).toLocaleString('ko-KR')
export function summarize(rows,p){
 const lines=['📣 홍보 링크 실적 · 소매몰 주문 중']
 if(!Array.isArray(rows)||!rows.length)return lines[0]+'\n유입 기록 없음 · 측정 시작 여부와 링크 확인 필요'
 let count=0
 for(const [key,name] of Object.entries(names)){
  const r=rows.find(x=>x.channel===key)
  if(!r){lines.push(name+' · 링크 유입 미확인');continue}
  if(!Number.isSafeInteger(r.visits)||r.visits<1||r.buyers>r.visits||r.buyers>r.orders)throw Error('invalid')
  count+=r.orders
  lines.push(name+' · 방문 '+num(r.visits)+'회 → 주문 '+num(r.orders)+'건 · '+(r.amount==null?'금액 확인 필요':num(r.amount)+'원')+' · 전환 '+(100*r.buyers/r.visits).toFixed(1)+'%')
 }
 if(count>p.orders)throw Error('inconsistent')
 lines.push('출처 미확인 주문 '+num(p.orders-count)+'건 · 당일 같은 탭의 마지막 홍보 링크 기준')
 lines.push('전환은 주문한 방문 비율입니다. 매장 방문 효과는 포함하지 않습니다.')
 const missed=rows.filter(x=>x.visits>=10&&!x.orders).sort((a,b)=>b.visits-a.visits)[0]
 if(missed)lines.push(names[missed.channel]+' 링크에서 주문이 없었습니다. 소개한 상품의 품절 여부와 배달 조건을 확인해 주세요.')
 return lines.join('\n')
}
export async function addChannels(text,p,day,base,key){
 try{
 const response=await fetch(base+'/rest/v1/rpc/hoonie_channel_day',{method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},body:JSON.stringify({p_day:day}),signal:AbortSignal.timeout(2500)})
 if(!response.ok)throw Error()
 const extra=summarize(await response.json(),p)
 return text.length+extra.length<4000?text+'\n\n'+extra:text
 }catch{return text.length<3950?text+'\n\n📣 홍보 통계 조회 지연 · 기존 보고 유지':text}
}
