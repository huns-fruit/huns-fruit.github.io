#!/usr/bin/env python3
"""주문 보안 1단계 시험 — 로컬 PostgreSQL(가짜 Supabase)에서만 실행한다. 운영 DB 에 연결하지 않는다.

사용: python3 run_tests.py  (환경변수 PGHOST/PGPORT 로 시험 DB 지정, 기본 /var/tmp/hunspg:54329)
매번 새 시험 DB(sec_test)를 만들고 00_mock_supabase.sql → 001_order_security.sql 을 적용한 뒤 시험한다.
"""
import json, os, subprocess, sys, concurrent.futures as cf

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = os.environ.get("PGHOST", "/var/tmp/hunspg")
PORT = os.environ.get("PGPORT", "54329")
DB = "sec_test"
BASE = ["psql", "-h", HOST, "-p", PORT, "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At"]

def psql(sql, db=DB, check=True):
    r = subprocess.run(BASE + ["-d", db, "-c", sql], capture_output=True, text=True)
    if check and r.returncode:
        raise RuntimeError(r.stderr.strip())
    return r

def q(sql):
    return psql(sql).stdout.strip()

def as_role(role, sql, email=None, ip="203.0.113.10", ua="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", extra_headers=None, check=True):
    claims = {"role": role}
    if email: claims["email"] = email
    headers = {"user-agent": ua}
    if ip: headers["cf-connecting-ip"] = ip
    headers.update(extra_headers or {})
    pre = ("begin; set local role %s; select set_config('request.jwt.claims', %s, true); "
           "select set_config('request.headers', %s, true); " % (role, lit(json.dumps(claims)), lit(json.dumps(headers))))
    r = psql(pre + sql + "; commit;", check=check)
    return r

def lit(s):
    return "'" + s.replace("'", "''") + "'"

n_seq = [100000]
def order(phone="010-1234-5678", items=None, total=None, no=None, **kw):
    n_seq[0] += 1
    items = items if items is not None else [{"pid": "apple", "oi": None, "qty": 1, "price": 10000, "sum": 10000}]
    sub = sum(i["qty"] * i["price"] for i in items)
    o = {"no": no or "HN20261201-%06d" % n_seq[0], "name": "홍길동", "phone": phone, "mode": "pickup",
         "items": items, "sub": sub, "total": sub if total is None else total, "pay": "무통장입금"}
    o.update(kw)
    return o

def place(o, **kw):
    r = as_role("anon", "select place_order(%s::jsonb)" % lit(json.dumps(o, ensure_ascii=False)), **kw)
    lines = [l for l in r.stdout.strip().splitlines() if l.startswith("{")]
    return json.loads(lines[-1])

def backdate(seconds):
    """지난 기록을 과거로 옮겨 시간 흐름을 흉내 낸다 (기다리지 않고 시험하려고)"""
    psql("update order_security_log set at = at - make_interval(secs => %d)" % seconds)

def reset():
    psql("truncate order_security_log, sec_blocked_phones, sec_blocked_ips; delete from retail_orders; "
         "update sec_settings set enabled=true, phone_gap_sec=30, phone_max=3, phone_window_min=10, ip_max=5, "
         "ip_window_min=10, ip_mode='log', dup_window_min=10, price_mode='flag', notify_topic=null; "
         "update app_state set value = jsonb_set(value, '{items,apple,stock}', '5') #- '{items,pear,stock}' where key='retail_catalog';")

results = []
def test(name):
    def deco(fn):
        def run():
            reset()
            try:
                fn(); results.append((name, True, "")); print("  ✅", name)
            except AssertionError as e:
                results.append((name, False, str(e))); print("  ❌", name, "—", e)
            except Exception as e:
                results.append((name, False, repr(e))); print("  ❌", name, "— 오류:", e)
        tests.append(run)
        return fn
    return deco
tests = []

# ── 시험 항목 ────────────────────────────────────────────────────────────

@test("정상 주문 접수 · 입금/상태/시각은 서버가 정함")
def _():
    o = order(paid=True, paidAt="2026-01-01", status="done", at=1)
    r = place(o)
    assert r["ok"] and r["code"] == "ok", r
    d = json.loads(q("select data from retail_orders where id='%s'" % o["no"]))
    assert d["paid"] is False and "paidAt" not in d, d
    assert d["status"] == "received" and d["at"] > 1_700_000_000_000, d
    assert q("select status from retail_orders where id='%s'" % o["no"]) == "received"
    assert q("select result||'|'||ip||'|'||coalesce(ua,'') from order_security_log") .startswith("ok|203.0.113.10|Mozilla")

@test("네트워크 재시도(같은 주문번호)는 1건으로만 · 횟수에 안 셈")
def _():
    o = order()
    assert place(o)["code"] == "ok"
    for _ in range(3):
        r = place(o); assert r["ok"] and r["code"] == "retry", r
    assert q("select count(*) from retail_orders") == "1"
    assert q("select count(*) from order_security_log where result='ok'") == "1"

@test("다른 번호가 같은 주문번호를 쓰면 충돌로 거절")
def _():
    o = order(); place(o)
    r = place(dict(o, phone="010-9999-0000")); assert not r["ok"] and r["code"] == "conflict", r

@test("같은 번호 30초 이내 연속 주문 차단")
def _():
    assert place(order())["ok"]
    r = place(order(items=[{"pid": "pear", "qty": 1, "price": 20000}]))
    assert not r["ok"] and r["code"] == "too_fast", r
    backdate(31)
    assert place(order(items=[{"pid": "pear", "qty": 1, "price": 20000}]))["ok"]

@test("같은 번호 10분 3회까지 · 4번째 차단 · 10분 지나면 다시 가능")
def _():
    for k in range(3):
        assert place(order(items=[{"pid": "p%d" % k, "qty": 1, "price": 1000}]))["ok"]; backdate(40)
    r = place(order(items=[{"pid": "p9", "qty": 1, "price": 1000}])); assert r["code"] == "too_many", r
    backdate(600)
    assert place(order(items=[{"pid": "p8", "qty": 1, "price": 1000}]))["ok"]

@test("같은 내용 주문 중복 차단 (30초 지나도)")
def _():
    assert place(order())["ok"]; backdate(60)
    r = place(order()); assert r["code"] == "duplicate", r

@test("같은 IP 10분 5회 초과: 기본은 '기록만'(접수 + 의심 표시)")
def _():
    for k in range(5):
        assert place(order(phone="010-1000-%04d" % k))["ok"]
    r = place(order(phone="010-1000-0099")); assert r["ok"] and "ip_many" in r["flags"], r
    assert q("select suspect from order_security_log where phone='01010000099'") == "t"

@test("같은 IP 초과: '차단' 설정이면 차단")
def _():
    psql("update sec_settings set ip_mode='block'")
    for k in range(5):
        assert place(order(phone="010-1000-%04d" % k))["ok"]
    r = place(order(phone="010-1000-0099")); assert r["code"] == "too_many", r

@test("IP 는 손님이 보낸 X-Forwarded-For 가 아니라 cf-connecting-ip 를 씀")
def _():
    place(order(), extra_headers={"x-forwarded-for": "6.6.6.6"})
    assert q("select ip from order_security_log") == "203.0.113.10"

@test("IP: cf-connecting-ip 가 없으면 sb-forwarded-for, 그것도 없으면 x-forwarded-for 마지막 값 (첫 값=위조값은 무시)")
def _():
    place(order(), ip=None, extra_headers={"x-forwarded-for": "6.6.6.6,54.186.193.111", "sb-forwarded-for": "54.186.193.111"})
    backdate(60)
    place(order(phone="010-2000-0001"), ip=None, extra_headers={"x-forwarded-for": "6.6.6.6, 54.186.193.112"})
    backdate(60)
    place(order(phone="010-2000-0002"), ip=None, extra_headers={"x-forwarded-for": "6.6.6.6"})   # 혼자뿐이면 그 값(앞단이 붙인 값)
    assert q("select string_agg(coalesce(ip,'-'), ',' order by id) from order_security_log") == "54.186.193.111,54.186.193.112,6.6.6.6"

@test("차단 번호(사장님 표) 차단 + 기록 남음")
def _():
    psql("insert into sec_blocked_phones(phone, reason) values ('01012345678', '허위 주문')")
    r = place(order()); assert r["code"] == "blocked_phone", r
    assert q("select result||'|'||reason from order_security_log") == "blocked|차단 번호: 허위 주문"
    assert q("select count(*) from retail_orders") == "0"

@test("예전 차단 명단(공개 문서의 해시)도 서버에서 차단")
def _():
    r = place(order(phone="010-7777-8888")); assert r["code"] == "blocked_phone", r

@test("차단 IP 차단")
def _():
    psql("insert into sec_blocked_ips(ip, reason) values ('203.0.113.10', '스팸')")
    assert place(order())["code"] == "blocked_ip"

@test("보안 기능 끄면 제한 없이 접수 (기록은 남음)")
def _():
    psql("update sec_settings set enabled=false")
    assert place(order())["ok"]; assert place(order(items=[{"pid": "pear", "qty": 1, "price": 20000}]))["ok"]
    assert q("select count(*) from order_security_log") == "2"

@test("잘못된 요청은 실패로 기록")
def _():
    for bad in [order(no="HACK"), order(phone="12"), order(items=[]), order(total=-5),
                order(items=[{"pid": "apple", "qty": 0, "price": 1}]), order(mode="drone")]:
        r = place(bad); assert not r["ok"] and r["code"] == "invalid", (bad, r)
    r = place("not-an-object"); assert r["code"] == "invalid"
    assert q("select count(*) from order_security_log where result='fail'") == "7"
    assert q("select count(*) from retail_orders") == "0"

@test("금액 변조 의심 표시 (합계 불일치 · 사장님 가격보다 절반 넘게 쌈)")
def _():
    r = place(order(items=[{"pid": "apple", "qty": 2, "price": 100}], total=200)); assert r["ok"], r
    assert any(f.startswith("price_low:apple") for f in r["flags"]), r
    o = order(phone="010-2222-3333"); o["sub"] = 99999
    r = place(o); assert "sum_mismatch" in r["flags"], r
    d = json.loads(q("select data from retail_orders where id='%s'" % o["no"]))
    assert "sum_mismatch" in d["secFlags"], d

@test("재고: 서버 수량에서 줄임 · 부족하면 의심 표시")
def _():
    place(order(items=[{"pid": "apple", "qty": 2, "price": 10000}]))
    assert q("select value->'items'->'apple'->>'stock' from app_state where key='retail_catalog'") == "3"
    r = place(order(phone="010-5555-6666", items=[{"pid": "apple", "qty": 9, "price": 10000}]))
    assert r["ok"] and "stock_short:apple" in r["flags"], r
    assert q("select value->'items'->'apple'->>'stock' from app_state where key='retail_catalog'") == "0"
    assert q("select value->'items'->'pear'->>'price' from app_state where key='retail_catalog'") == "20000"   # 다른 값은 그대로

@test("재고: DB 에 수량이 없는 상품은 손님 화면 수량(stockHint)에서 줄임 · 저장 주문엔 안 남음")
def _():
    o = order(items=[{"pid": "pear", "oi": 0, "qty": 2, "price": 20000}], stockHint={"pear": 7, "apple": 999})
    r = place(o); assert r["ok"], r
    assert q("select value->'items'->'pear'->>'stock' from app_state where key='retail_catalog'") == "5"
    assert q("select value->'items'->'apple'->>'stock' from app_state where key='retail_catalog'") == "5"   # 주문에 없는 상품은 안 건드림
    assert q("select data ? 'stockHint' from retail_orders") == "f"
    backdate(60)
    # DB 에 수량이 생긴 뒤에는 손님이 큰 값을 보내도 무시
    r = place(order(items=[{"pid": "pear", "oi": 0, "qty": 1, "price": 20000}], stockHint={"pear": 500}))
    assert q("select value->'items'->'pear'->>'stock' from app_state where key='retail_catalog'") == "4"

@test("재고: 같은 상품이 두 줄이면 수량을 합쳐서 뺌")
def _():
    place(order(items=[{"pid": "apple", "oi": 0, "qty": 2, "price": 10000}, {"pid": "apple", "oi": 1, "qty": 2, "price": 10000}]))
    assert q("select value->'items'->'apple'->>'stock' from app_state where key='retail_catalog'") == "1"

@test("가격 점검은 옵션 없는 상품(oi=0)에도 적용")
def _():
    r = place(order(items=[{"pid": "pear", "oi": 0, "qty": 1, "price": 5000}]))
    assert "price_low:pear" in r["flags"], r

@test("동시 요청 20건(같은 번호)으로 제한 우회 불가 → 1건만 접수")
def _():
    os_ = [order(items=[{"pid": "x%d" % k, "qty": 1, "price": 1000}]) for k in range(20)]
    with cf.ThreadPoolExecutor(20) as ex:
        rs = list(ex.map(place, os_))
    oks = [r for r in rs if r["ok"]]
    assert len(oks) == 1, [r["code"] for r in rs]
    assert q("select count(*) from retail_orders") == "1"
    assert q("select count(*) from order_security_log") == "20"

@test("동시 재시도 10건(같은 주문번호) → 주문 1건, 나머지는 재시도")
def _():
    o = order()
    with cf.ThreadPoolExecutor(10) as ex:
        rs = list(ex.map(lambda _: place(o), range(10)))
    assert all(r["ok"] for r in rs), rs
    assert sorted(r["code"] for r in rs).count("ok") == 1
    assert q("select count(*) from retail_orders") == "1"

@test("주문 저장이 실패해도 실패 기록은 남음 (트랜잭션 분리)")
def _():
    psql("alter table retail_orders add constraint t_fail check (data->>'name' <> '실패손님')")
    try:
        r = place(order(name="실패손님")); assert r["code"] == "error", r
        assert q("select result from order_security_log") == "fail"
        assert "저장 실패" in q("select reason from order_security_log")
        assert q("select count(*) from retail_orders") == "0"
    finally:
        psql("alter table retail_orders drop constraint t_fail")

@test("손님(anon)은 기록·설정·차단표를 못 보고, 못 쓰고, 관리 함수도 못 부름")
def _():
    place(order())
    for sql in ["select * from order_security_log", "select * from sec_settings", "select * from sec_blocked_phones",
                "insert into order_security_log(kind,result) values ('order','ok')", "delete from order_security_log",
                "update sec_settings set enabled=false", "select sec_admin_set_settings('{\"enabled\":false}')",
                "select sec_admin_block('phone','01011112222','x')", "select sec_purge_logs()",
                "select sec_log('ok','x',null,null,null,null,null,null)", "select * from retail_orders"]:
        r = as_role("anon", sql, check=False)
        assert r.returncode != 0 and "permission denied" in r.stderr, (sql, r.stdout, r.stderr)

@test("사장님은 기록을 보고 설정·차단을 바꿈 · 조작 기록에 계정 남음")
def _():
    place(order())
    r = as_role("authenticated", "select count(*) from order_security_log", email="hhh3350@naver.com")
    assert r.stdout.strip().splitlines()[-1] == "1", r.stdout
    as_role("authenticated", "select sec_admin_set_settings('{\"phone_max\":5,\"ip_mode\":\"block\"}')", email="hhh3350@naver.com")
    assert q("select phone_max||ip_mode||updated_by from sec_settings") == "5blockhhh3350@naver.com"
    as_role("authenticated", "select sec_admin_block('phone','010-3333-4444','장난 주문')", email="admin@huns-fruit.kr")
    assert q("select reason||'|'||created_by from sec_blocked_phones") == "장난 주문|admin@huns-fruit.kr"
    assert place(order(phone="010-3333-4444"))["code"] == "blocked_phone"
    as_role("authenticated", "select sec_admin_unblock('phone','01033334444')", email="admin@huns-fruit.kr")
    backdate(60)
    assert place(order(phone="010-3333-4444", items=[{"pid": "pear", "qty": 1, "price": 20000}]))["ok"]
    acts = q("select string_agg(action||'@'||actor, ',' order by id) from order_security_log where kind='setting'")
    assert acts == "보안 설정 변경@hhh3350@naver.com,번호 차단@admin@huns-fruit.kr,번호 차단 해제@admin@huns-fruit.kr", acts

@test("직원은 기록 못 봄 · 설정 못 바꿈")
def _():
    place(order())
    r = as_role("authenticated", "select count(*) from order_security_log", email="daon1531@naver.com")
    assert r.stdout.strip().splitlines()[-1] == "0", r.stdout          # RLS 로 0건
    r = as_role("authenticated", "select sec_admin_set_settings('{\"enabled\":false}')", email="daon1531@naver.com", check=False)
    assert r.returncode != 0 and "사장님 계정만" in r.stderr, r.stderr

@test("직원: 진행 상태 변경은 되고, 취소·입금 확인·내용 수정·삭제는 DB 가 막음")
def _():
    o = order(); place(o); no = o["no"]
    upd = lambda expr: as_role("authenticated", "update retail_orders set %s where id='%s'" % (expr, no), email="daon1531@naver.com", check=False)
    assert upd("status='accepted', data=jsonb_set(data,'{status}','\"accepted\"')").returncode == 0
    for expr, msg in [("status='canceled'", "취소"), ("data=jsonb_set(data,'{paid}','true')", "입금"),
                      ("data=jsonb_set(data,'{total}','1')", "내용")]:
        r = upd(expr); assert r.returncode != 0 and (msg in r.stderr or "row-level security" in r.stderr), (expr, r.stderr)
    # 삭제: 운영 RLS 에 직원 삭제 정책이 없어 0건 삭제로 끝난다 (오류 없이 아무것도 안 지워짐)
    as_role("authenticated", "delete from retail_orders where id='%s'" % no, email="daon1531@naver.com", check=False)
    assert q("select count(*) from retail_orders where id='%s'" % no) == "1"
    assert q("select action||'@'||actor from order_security_log where kind='admin'") == "상태 변경 received→accepted@daon1531@naver.com"

@test("사장님 취소·입금 확인·수정·삭제 이력 기록 (인쇄 요청만 바뀐 건 기록 안 함)")
def _():
    o = order(); place(o); no = o["no"]
    A = lambda sql: as_role("authenticated", sql, email="hhh3350@naver.com")
    A("update retail_orders set data = data || '{\"printReq\":1}' where id='%s'" % no)
    A("update retail_orders set status='canceled', data = data || '{\"cancelReason\":\"입금 미확인\",\"status\":\"canceled\"}' where id='%s'" % no)
    A("update retail_orders set status='received', data = data || '{\"status\":\"received\",\"paid\":true}' where id='%s'" % no)
    A("update retail_orders set data = data || '{\"total\":5000}' where id='%s'" % no)
    A("delete from retail_orders where id='%s'" % no)
    acts = q("select string_agg(action, ' / ' order by id) from order_security_log where kind='admin'")
    assert acts == "주문 취소 (입금 미확인) / 취소 되돌리기 · 입금 확인 / 주문 내용 수정 / 주문 삭제", acts
    assert q("select count(distinct actor) from order_security_log where kind='admin'") == "1"
    assert q("select detail->'deleted'->>'no' from order_security_log where action='주문 삭제'") == no

@test("예전 화면(직접 INSERT) 주문: 입금 표시 위조 무력화 · 기록 · 차단 번호 거절")
def _():
    o = order(paid=True, status="done")
    as_role("anon", "insert into retail_orders(id,data,status,created_at) values (%s, %s::jsonb, 'done', '2000-01-01')"
            % (lit(o["no"]), lit(json.dumps(o, ensure_ascii=False))))
    d = json.loads(q("select data from retail_orders"))
    assert d["paid"] is False and d["status"] == "received" and "legacy" in d["secFlags"], d
    assert q("select status||'|'||(created_at > now() - interval '1 minute') from retail_orders") == "received|true"
    assert q("select result||'|'||array_to_string(flags,',') from order_security_log") == "ok|legacy"
    o2 = order(phone="010-7777-8888")
    r = as_role("anon", "insert into retail_orders(id,data) values (%s, %s::jsonb)" % (lit(o2["no"]), lit(json.dumps(o2))), check=False)
    assert r.returncode != 0 and "blocked" in r.stderr, r.stderr
    backdate(5)
    r = as_role("anon", "insert into retail_orders(id,data) values ('HN20261201-777777', %s::jsonb)" % lit(json.dumps(order())), check=False)
    assert r.returncode != 0 and "too fast" in r.stderr, r.stderr

@test("직원: 사장님 화면과 같은 '있으면 고치고 없으면 넣기' 방식으로 상태 변경 가능 · 취소는 막힘")
def _():
    o = order(); place(o); no = o["no"]
    d = json.loads(q("select data from retail_orders where id='%s'" % no))
    def upsert(status, email="daon1531@naver.com"):
        d2 = dict(d, status=status)
        return as_role("authenticated", "insert into retail_orders(id,data,status,created_at,updated_at) values (%s,%s::jsonb,%s,now(),now()) "
                       "on conflict (id) do update set data=excluded.data,status=excluded.status,created_at=excluded.created_at,updated_at=excluded.updated_at"
                       % (lit(no), lit(json.dumps(d2, ensure_ascii=False)), lit(status)), email=email, check=False)
    r = upsert("accepted"); assert r.returncode == 0, r.stderr
    r = upsert("delivering"); assert r.returncode == 0, r.stderr
    r = upsert("canceled"); assert r.returncode != 0 and ("취소" in r.stderr or "row-level security" in r.stderr), r.stderr
    # 직원이 없는 주문을 새로 넣는 것은 여전히 막힘
    r = as_role("authenticated", "insert into retail_orders(id,data,status) values ('HN20261201-999999','{}','received')", email="daon1531@naver.com", check=False)
    assert r.returncode != 0 and "새로 넣을 수 없" in r.stderr, r.stderr
    # 사장님 upsert 취소는 되고 기록됨
    r = upsert("canceled", email="hhh3350@naver.com"); assert r.returncode == 0, r.stderr
    acts = q("select string_agg(action||'@'||actor, ' / ' order by id) from order_security_log where kind='admin'")
    assert acts == "상태 변경 received→accepted@daon1531@naver.com / 상태 변경 accepted→delivering@daon1531@naver.com / 주문 취소@hhh3350@naver.com", acts

@test("예전 화면 재전송(같은 주문번호): '너무 빠름'이 아니라 중복(409)으로 끝나 '이미 접수됨'으로 처리")
def _():
    o = order()
    body = "insert into retail_orders(id,data) values (%s, %s::jsonb)" % (lit(o["no"]), lit(json.dumps(o, ensure_ascii=False)))
    as_role("anon", body)
    r = as_role("anon", body, check=False)
    assert r.returncode != 0 and "duplicate key" in r.stderr, r.stderr
    assert q("select count(*) from retail_orders") == "1"

@test("서버 알림: ntfy 형식(https://ntfy.sh/ + topic 본문) · 재시도 응답에도 알림 여부 전달")
def _():
    psql("create schema if not exists net; create table if not exists net.sent(url text, body jsonb, headers jsonb); truncate net.sent; "
         "create or replace function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as "
         "$$ insert into net.sent values (url, body, headers) returning 1::bigint $$;")
    try:
        o = order()
        r = place(o); assert r["ok"] and r["notified"] is False, r          # 주제가 없으면 서버는 안 보냄 → 손님 화면이 보냄
        assert place(o)["notified"] is False
        psql("update sec_settings set notify_topic='hoonie-test-topic-123'")
        backdate(60)
        o2 = order(items=[{"pid": "pear", "qty": 1, "price": 20000}])
        r = place(o2); assert r["notified"] is True, r
        sent = json.loads(q("select json_build_object('url',url,'body',body) from net.sent"))
        assert sent["url"] == "https://ntfy.sh/" and sent["body"]["topic"] == "hoonie-test-topic-123" and "새 주문" in sent["body"]["message"], sent
        assert place(o2)["notified"] is True                                  # 재시도: 서버가 이미 보냄 → 손님 화면은 안 보냄
        assert q("select count(*) from net.sent") == "1"
    finally:
        psql("drop schema net cascade")

@test("30일 지난 주문 기록 자동 삭제 · 조작 기록은 1년 보관 · 주문 데이터는 그대로")
def _():
    o = order(); place(o)
    psql("insert into order_security_log(kind,result,at) values ('admin','done', now() - interval '40 days'), "
         "('order','blocked', now() - interval '31 days'), ('setting','done', now() - interval '400 days')")
    assert q("select sec_purge_logs()") == "2"
    assert q("select string_agg(kind||result, ',' order by id) from order_security_log") == "orderok,admindone"
    assert q("select count(*) from retail_orders") == "1"

# ── 실행 ────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    psql("drop database if exists %s" % DB, db="postgres")
    psql("create database %s" % DB, db="postgres")
    for f in ["00_mock_supabase.sql", "../001_order_security.sql"]:
        r = subprocess.run(BASE + ["-d", DB, "-f", os.path.join(HERE, f)], capture_output=True, text=True)
        if r.returncode: print(r.stderr); sys.exit(1)
    print("시험 DB 준비 완료 — 시험 %d개" % len(tests))
    for t in tests: t()
    bad = [r for r in results if not r[1]]
    print("\n결과: %d개 통과 / %d개 실패" % (len(results) - len(bad), len(bad)))
    sys.exit(1 if bad else 0)
