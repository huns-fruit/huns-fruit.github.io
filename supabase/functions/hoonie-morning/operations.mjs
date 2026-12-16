export function nextDay(day,n=1){
 return new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
}
export function recommend(history,group,day,incoming){
 const hold=reason=>({reason})
 const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000
 const rows=history.filter(r=>r.group===group&&r.confirmed===true&&r.day<=day&&r.day>=nextDay(day,-6))
 if(!group||!rows.some(r=>r.day===day))return hold('전날 판매와 마감 재고를 먼저 확인하세요.')
 if(new Set(rows.map(r=>r.day)).size!==rows.length)return hold('같은 날짜에 중복 기록이 있습니다.')
 const end=rows.find(r=>r.day===day)
 if(!end.unit||rows.some(r=>!valid(r.sold)||!valid(r.left)||!valid(r.waste)||r.unit!==end.unit||nextDay(r.day,0)!==r.day))return hold('판매·폐기·재고 수량과 규격을 확인하세요.')
 if(!valid(incoming))return hold('입고 예정 수량을 입력하세요. 없으면 0입니다.')
 const usable=rows.filter(r=>r.left>0)
 if(usable.length<3)return hold('최근 7일 중 마감 재고가 남은 날이 '+usable.length+'일입니다. 최소 3일 필요합니다.')
 const sorted=usable.map(r=>r.sold).sort((a,b)=>a-b)
 const mid=Math.floor(sorted.length/2)
 const demand=Math.ceil((sorted[mid]+sorted[sorted.length-1-mid])/2)
 return {day:nextDay(day),name:end.name,unit:end.unit,demand,left:end.left,incoming,qty:Math.max(0,demand-end.left-incoming),days:usable.length,empty:rows.length-usable.length,waste:rows.reduce((s,r)=>s+r.waste,0)}
}
const table='hoonie_chat_events'
const won=n=>n.toLocaleString('ko-KR')+'원'
const help=['점장 사용법 · 숫자는 원 단위','고정비 YYYYMM 임대료 기타월고정비','일비용 YYYYMMDD 판매원가 폐기원가 인건비 기타','공백으로 구분하며 없으면 0입니다. 판매원가는 판매분만, 기타는 고정비 제외입니다. 같은 날짜 재입력은 교체됩니다.','판매연결 YYYYMMDD → 판매확인 후 재고입력 안내를 따르세요. 입고는 다음 날 예정량입니다.','종합보고 / 주간손익 / 월간손익 / 매입추천 / 재고조회 YYYYMMDD'].join('\n')
export const isOps=s=>/^(점장사용법|고정비|일비용|종합보고|경영보고|일간손익|어제손익|주간손익|월간손익|매입추천|내일매입추천|이번달손익|이번주손익|손익조회)/.test(String(s).replace(/\s/g,''))
export async function operations(db,s,day,brief=false){
 const text=s.trim().replace(/\s+/g,' ')
 const cmd=text.replaceAll(' ','')
 if(cmd==='점장사용법')return help
 if(/^(고정비|일비용)/.test(cmd)){
 if(brief)return help
 const m=text.match(/^(고정비|일비용) (\d{6}|\d{8}) (.+)$/)
 if(!m)return help
 const fixed=m[1]==='고정비',key=m[2],nums=m[3].split(' ')
 if(key.length!==(fixed?6:8)||nums.length!==(fixed?2:4)||nums.some(n=>! /^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})$/.test(n)))return help
 const date=key.slice(0,4)+'-'+key.slice(4,6)+'-'+(fixed?'01':key.slice(6))
 if(!Number.isFinite(Date.parse(date))||nextDay(date,0)!==date||date>(fixed?nextDay(day):day))return '날짜를 확인하세요. 일비용은 마감일까지만 입력합니다.'
 const values=nums.map(n=>Number(n.replaceAll(',','')))
 const id=-50000000000-Number(key),state=fixed?'mgr_fixed':'mgr_daily'
 const path=table+'?state=eq.'+state+'&update_id=eq.'+id
 const [old]=await db(path+'&select=ticket')
 const ticket=JSON.stringify({date,values})
 if(old?.ticket!==ticket){
 const saved=old?await db(path+'&ticket=eq.'+encodeURIComponent(old.ticket),'PATCH',{ticket}):await db(table,'POST',{update_id:id,state,ticket})
 if(!saved.length)return '기록이 변경됐습니다. 입력값을 다시 확인해 주세요.'
 }
 return key+' '+m[1]+' 저장 · '+(fixed?['임대료','기타 월 고정비']:['판매원가','폐기원가','인건비','기타']).map((n,i)=>n+' '+won(values[i])).join(' / ')+(fixed?' · 해당 월부터 반복 적용':'')
 }
 const monthly=/월간|이번달/.test(cmd),weekly=/주간|이번주/.test(cmd)
 const start=monthly?day.slice(0,7)+'-01':weekly?nextDay(day,-((new Date(day).getUTCDay()+6)%7)):day
 const [pos,events]=await Promise.all([db('hoonie_pos_daily?branch=eq.dangu&terminal=eq.POS10&day=gte.'+nextDay(start,-7)+'&day=lte.'+day+'&select=day,sales&order=day.asc'),db(table+'?state=in.(mgr_fixed,mgr_daily)&select=state,ticket&order=update_id.desc&limit=1000')])
 if(events.length>=1000)throw Error('incomplete')
 const data=events.map(r=>({...JSON.parse(r.ticket),state:r.state}))
 const fixed=data.filter(r=>r.state==='mgr_fixed').sort((a,b)=>b.date.localeCompare(a.date))
 const rows=pos.filter(r=>r.day>=start&&r.day<=day)
 const expected=(Date.parse(day)-Date.parse(start))/86400000+1
 const lines=['📋 '+(start===day?day:start+' ~ '+day)+' 경영 보고']
 let total=0,profit=0,complete=0
 const warnings=[]
 for(const r of rows){
 total+=r.sales
 const prev=pos.find(x=>x.day===nextDay(r.day,-7))
 if(prev?.sales>0&&r.sales<=prev.sales*.8)warnings.push('⚠ '+r.day+' 전주 대비 매출 '+(100-100*r.sales/prev.sales).toFixed(1)+'% 감소')
 const base=fixed.find(x=>x.date<=r.day),cost=data.find(x=>x.state==='mgr_daily'&&x.date===r.day)
 if(!base||!cost)continue
 const n=Number(r.day.slice(-2)),days=new Date(Date.UTC(+r.day.slice(0,4),+r.day.slice(5,7),0)).getUTCDate()
 const v=base.values[0]+base.values[1]
 const income=r.sales-cost.values.reduce((a,b)=>a+b,0)-(Math.round(v*n/days)-Math.round(v*(n-1)/days))
 profit+=income;complete++
 if(income<0)warnings.push('⚠ '+r.day+' 추정 영업손실 '+won(-income))
 }
 lines.push('POS '+rows.length+'/'+expected+'일 · '+(rows.length?'수집 매출 '+won(total):'미수집'))
 lines.push(complete===expected?'추정 영업이익 '+won(profit):'영업이익 미확정 · 매출과 비용 확인 '+complete+'/'+expected+'일')
 lines.push(...warnings.slice(0,10))
 if(!brief&&complete<expected)lines.push('비용 입력 안내는 “점장 사용법”')
 return lines.join('\n')
}

