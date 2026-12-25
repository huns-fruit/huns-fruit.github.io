-- 3일간의 고객 문의 초안 점검 전용. 응답·주문·고객 연락처와 전용 링크는 조회하지 않는다.
select id as ticket, created_at at time zone 'Asia/Seoul' as received_kst, category,
       order_no is not null as has_order,
       regexp_replace(regexp_replace(regexp_replace(message,
          '(https?://|www\.)[^[:space:]]+', '[링크]', 'gi'),
          '[^[:space:]@]+@[^[:space:]@]+', '[이메일]', 'g'),
          'HN[0-9]{8}-[0-9]{6}|[0-9]([ .-]?[0-9]){6,}', '[번호]', 'gi') as question
from retail_private.retail_inquiries
where reply is null
  and created_at >= timestamptz '2026-12-25 11:34:50+09'
  and created_at < timestamptz '2026-12-28 11:34:50+09'
  and created_at <= now()
order by created_at,id;
