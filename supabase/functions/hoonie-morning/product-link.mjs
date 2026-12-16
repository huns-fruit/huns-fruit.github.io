export const sku='tangerine-home-2l'
export const normalize=s=>String(s??'').normalize('NFKC').replace(/\s+/g,'').toLowerCase()
export function link(row){
 const k=normalize(row.name)
 if(k!=='귤2l'&&k!=='행사용감귤5kg')return row
 return {...row,originalName:row.originalName||row.name,name:'행사용 감귤 5kg',productId:sku,unit:'박스'}
}
export function mapped(t){return {...t,rows:t.rows.map(link)}}
export function matches(r,q){
 const s=normalize(q)
 return [r.name,r.originalName,r.productId===sku?'귤 2L':''].some(n=>normalize(n).includes(s))
}
