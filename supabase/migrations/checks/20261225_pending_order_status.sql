-- 미답변 문의에 기재된 주문만 대조. 주문번호 및 고객 정보는 반환하지 않음.
select q.created_at at time zone 'Asia/Seoul' as received_kst,
 dense_rank() over(order by q.order_no) as order_group, o.status, o.data->>'mode' as mode
from retail_private.retail_inquiries q
left join public.retail_orders o on o.id=q.order_no
where q.reply is null and q.order_no is not null
 and q.created_at >= now()-interval '30 days' and q.created_at<=now()
order by q.created_at;
