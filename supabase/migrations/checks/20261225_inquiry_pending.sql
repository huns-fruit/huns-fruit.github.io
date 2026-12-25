-- 관리자 문의함과 같은 30일 미답변 조회. 주문·연락처·답변 링크 제외.
select created_at at time zone 'Asia/Seoul' as received_kst, category,
       order_no is not null as has_order,
       regexp_replace(regexp_replace(regexp_replace(message,
          '(https?://|www\.)[^[:space:]]+', '[링크]', 'gi'),
          '[^[:space:]@]+@[^[:space:]@]+', '[이메일]', 'g'),
          'HN[0-9]{8}-[0-9]{6}|[0-9]([ .-]?[0-9]){6,}', '[번호]', 'gi') as question
from retail_private.retail_inquiries
where reply is null
  and created_at >= now()-interval '30 days'
  and created_at <= now()
order by created_at,id;
