const s = v=>String(v??'').trim();
const h=v=>s(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const units=new Set(['개','박스','팩','망','봉','봉지','세트','통','송이','판','단','묶음']);
const printPhone=v=>{
  const digits=s(v).replace(/[\s-]/g,'');
  if(!/^\d{9,11}$/.test(digits))throw new Error('연락처 확인 필요');
  if(/^01\d{9}$/.test(digits))return digits.replace(/^(\d{3})(\d{4})(\d{4})$/,'$1-$2-$3');
  return s(v);
};
export function packSlip(order){
  if(order?.mode!=='parcel'||order.status==='canceled')throw new Error('포장표 출력 대상 아님');
  if(!Array.isArray(order.items)||!order.items.length||!s(order.name)||!s(order.addr))throw new Error('품목 또는 받는 분 정보 확인 필요');
  const phone=printPhone(order.phone);
  const labels=order.items.map(item=>{
    if(!s(item?.name)||!Number.isSafeInteger(item.qty)||item.qty<1||item.qty>999)throw new Error('품목 또는 개수 확인 필요');
    const raw=s(item.unit), opt=s(item.opt), explicit=s(item.packUnit);
    const m=raw.match(/(?:^|\s*[·/]\s*)1\s*(박스|봉지|묶음|세트|송이|팩|개|망|봉|통|판|단)$/);
    const unit=units.has(explicit)?explicit:m?.[1]||'';
    const spec=m?raw.slice(0,m.index).trim():raw;
    const detail=[...new Set([spec,opt].filter(p=>p&&p!==raw.match(/^1\s*\S+$/)?.[0]&&!s(item.name).includes(p)))].join(' · ');
    return '<div class="product"><div class="pname">'+h(item.name)+(detail?'<span class="pack-detail">'+h(detail)+'</span>':'')+'</div><strong class="qty">'+item.qty+h(unit)+'</strong></div>';
  }).join('');
  const postal=s(order.postal);
  const addr=(/^\d{5}$/.test(postal)?'('+postal+') ':'')+s(order.addr);
  return '<article class="pack-slip"><h1>택배 포장표</h1>'
    +'<div class="item-title"><span>품명</span><span>개수</span></div>'+labels
    +'<section class="recipient"><div class="who"><div><span>고객명</span><b data-field="name">'+h(order.name)+'</b></div>'
    +'<div><span>연락처</span><b data-field="phone">'+h(phone)+'</b></div></div>'
    +'<div class="address"><span>주소</span><b data-field="addr">'+h(addr)+'</b></div></section></article>';
}
export const css=`
*{box-sizing:border-box}html,body{margin:0;padding:0;color:#111;background:#fff;font-family:"Noto Sans CJK KR","Malgun Gothic",sans-serif}
.pack-slip{width:76mm;padding:0 1mm;margin:0 auto;break-inside:avoid}
.pack-slip h1{text-align:center;font-weight:900;font-size:31px;line-height:1.12;letter-spacing:-.9px;border:3px solid #111;border-inline-width:8px;margin:0 0 4mm;padding:3mm 0 3.6mm}
.item-title,.product{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2mm;align-items:baseline}
.item-title{border-bottom:2px solid #111;font-size:12px;font-weight:800;padding:0 0 1.1mm}
.product{border-bottom:1px solid #222;padding:2mm 0;break-inside:avoid}.pname{font-weight:800;font-size:19px;line-height:1.26;overflow-wrap:anywhere;word-break:keep-all}.pack-detail{display:block;font-size:16px;margin-top:.6mm}
.qty{font-size:26px;font-weight:900;line-height:1.1;white-space:nowrap}
.recipient{margin-top:4mm;border-top:2px solid #111;padding-top:2mm}
.who,.address{margin-bottom:2.6mm}.who{display:grid;grid-template-columns:1fr 1.2fr;gap:3mm}
.recipient span{display:block;font-weight:700;font-size:12px}.recipient b{display:block;font-size:17px;font-weight:800;line-height:1.39;overflow-wrap:anywhere;word-break:keep-all}
.address{border-top:1px dotted #222;padding-top:1.8mm}.address b{font-size:17px}
`;
export const doc = order => '<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>'+css+'</style></head><body>'+packSlip(order)+'</body></html>';
