#!/usr/bin/env python3
"""웹푸시 DB 시험 — 로컬 PostgreSQL(가짜 Supabase)에서만. 운영 DB 에 연결하지 않는다.
사용: python3 db/push/test/run_push_tests.py   (PGHOST/PGPORT, 기본 /var/tmp/hunspg:54329)
"""
import json, os, subprocess, sys, concurrent.futures as cf

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
HOST = os.environ.get("PGHOST", "/var/tmp/hunspg"); PORT = os.environ.get("PGPORT", "54329")
DB = "push_test"
BASE = ["psql", "-h", HOST, "-p", PORT, "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At"]

def psql(sql, db=DB, check=True):
    r = subprocess.run(BASE + ["-d", db, "-c", sql], capture_output=True, text=True)
    if check and r.returncode: raise RuntimeError(r.stderr.strip())
    return r
def q(sql): return psql(sql).stdout.strip()
def lit(s): return "'" + s.replace("'", "''") + "'"
def as_role(role, sql, email=None, ip="203.0.113.10", check=True):
    claims = {"role": role}
    if email: claims["email"] = email
    headers = {"user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/120", "cf-connecting-ip": ip}
    pre = ("begin; set local role %s; select set_config('request.jwt.claims', %s, true); select set_config('request.headers', %s, true); "
           % (role, lit(json.dumps(claims)), lit(json.dumps(headers))))
    return psql(pre + sql + "; commit;", check=check)
def last_json(r):
    return json.loads([l for l in r.stdout.strip().splitlines() if l.startswith("{")][-1])
ADMIN, STAFF = "hhh3350@naver.com", "daon1531@naver.com"
K1 = "B" + "x" * 86          # p256dh 모양 (87자)
K2 = "a" * 22                # auth 모양
n = [0]
def sub(platform="android", consent=True, ep=None, ip="203.0.113.10"):
    n[0] += 1
    p = {"endpoint": ep or "https://fcm.googleapis.com/fcm/send/test-%d" % n[0], "keys": {"p256dh": K1, "auth": K2},
         "platform": platform, "consent": consent}
    return last_json(as_role("anon", "select push_subscribe(%s::jsonb)" % lit(json.dumps(p)), ip=ip)), p["endpoint"]
def create(title="딸기 특가", body="오늘 딸기 9,900원", url="/#deals", kind="ad", target="all", when=None, force=False, email=ADMIN, check=True):
    sql = "select push_create_send(%s,%s,%s,%s,%s,%s,%s)" % (lit(title), lit(body), lit(url), lit(kind), lit(target),
                                                              ("%s::timestamptz" % lit(when)) if when else "null", "true" if force else "false")
    r = as_role("authenticated", sql, email=email, check=check)
    return last_json(r) if r.returncode == 0 else r
def svc(sql): return as_role("service_role", sql)
def day(): psql("update push_config set night_from=21, night_to=8")
def night(): psql("update push_config set night_from=0, night_to=0")   # 0~0 → 언제나 '야간 아님'? 아래에서 따로 설정
def force_night():
    h = int(q("select extract(hour from now() at time zone 'Asia/Seoul')"))
    psql("update push_config set night_from=%d, night_to=%d" % (h, (h + 1) % 24))
def force_day():
    h = int(q("select extract(hour from now() at time zone 'Asia/Seoul')"))
    psql("update push_config set night_from=%d, night_to=%d" % ((h + 2) % 24, (h + 3) % 24))

def reset():
    psql("truncate push_deliveries, push_sends, push_consent_log, push_subscriptions cascade; "
         "update push_config set vapid_public_key='BPUBLICKEYTEST', function_url='https://x.functions.supabase.co/push-send'")
    force_day()

results, tests = [], []
def test(name):
    def deco(fn):
        def run():
            reset()
            try: fn(); results.append(True); print("  ✅", name)
            except AssertionError as e: results.append(False); print("  ❌", name, "—", e)
            except Exception as e: results.append(False); print("  ❌", name, "— 오류:", e)
        tests.append(run); return fn
    return deco

@test("구독: 동의 없으면 거절 · 모르는 푸시 주소 거절 · 정상 저장 + 동의 기록")
def _():
    assert sub(consent=False)[0]["code"] == "no_consent"
    assert sub(ep="https://evil.example.com/push/1")[0]["code"] == "bad_endpoint"
    r, ep = sub(platform="ios", ep="https://web.push.apple.com/QAbc123"); assert r["ok"], r
    assert q("select platform||'|'||active||'|'||consent_ad||'|'||ip from push_subscriptions") == "ios|true|true|203.0.113.10"
    assert q("select action||'|'||length(endpoint_hash) from push_consent_log") == "opt_in|64"
    assert q("select count(*) from push_consent_log where endpoint_hash like '%apple%'") == "0"   # 주소 원문은 안 남김

@test("같은 기기 다시 신청 → 1건 유지 · 해지 → 꺼짐 + 해지 기록 · 다시 신청하면 켜짐")
def _():
    r, ep = sub(); sub(ep=ep)
    assert q("select count(*) from push_subscriptions") == "1"
    as_role("anon", "select push_unsubscribe(%s)" % lit(ep))
    assert q("select active||'|'||consent_ad||'|'||inactive_reason from push_subscriptions") == "false|false|opt_out"
    sub(ep=ep)
    assert q("select active from push_subscriptions") == "t"
    assert q("select string_agg(action, ',' order by id) from push_consent_log") == "opt_in,opt_in,opt_out,opt_in"

@test("같은 IP 1시간 30번 넘는 신청은 거절 (명단 부풀리기 방지)")
def _():
    for k in range(30): assert sub(ip="198.51.100.9")[0]["ok"]
    assert sub(ip="198.51.100.9")[0]["code"] == "too_many"

@test("손님·직원은 구독 원문·동의 기록·발송 표를 못 봄, 공개키만 받음")
def _():
    sub()
    for role, email in [("anon", None), ("authenticated", STAFF)]:
        for t in ["push_subscriptions", "push_consent_log", "push_deliveries"]:
            r = as_role(role, "select * from %s" % t, email=email, check=False)
            assert r.returncode != 0 and "permission denied" in r.stderr, (role, t, r.stderr)
    r = as_role("authenticated", "select count(*) from push_sends", email=STAFF)
    assert r.stdout.strip().splitlines()[-1] == "0"
    r = as_role("anon", "select push_public_key()"); assert "BPUBLICKEYTEST" in r.stdout
    r = as_role("anon", "select * from push_config", check=False); assert r.returncode != 0

@test("사장님만 발송 만들기·통계 (직원·손님 거절)")
def _():
    r = create(email=STAFF, check=False); assert r.returncode != 0 and "사장님 계정만" in r.stderr
    r = as_role("anon", "select push_create_send('a','b','/','ad','all',null,false)", check=False); assert r.returncode != 0
    r = as_role("authenticated", "select push_stats()", email=STAFF, check=False); assert r.returncode != 0
    assert create()["ok"]

@test("광고: 제목 앞 (광고) 자동 · 두 번 안 붙음 · 안내(info)는 안 붙음")
def _():
    assert create(title="딸기 특가")["title"] == "(광고) 딸기 특가"
    assert create(title="(광고) 귤 특가", body="다른 내용")["title"] == "(광고) 귤 특가"
    assert create(title="오늘 휴무 안내", body="가게 사정", kind="info")["title"] == "오늘 휴무 안내"

@test("야간(밤 9시~아침 8시) 광고 전체 발송·예약 거절 · 테스트 발송과 안내는 가능")
def _():
    force_night()
    r = create(); assert r["code"] == "night", r
    assert create(target="test")["ok"]
    assert create(kind="info", title="안내", body="휴무")["ok"]
    force_day()
    r = q("select push_is_night('2026-12-02 22:30+09'::timestamptz)||','||push_is_night('2026-12-02 07:59+09'::timestamptz)||','||push_is_night('2026-12-02 08:00+09'::timestamptz)")
    psql("update push_config set night_from=21, night_to=8")
    r = q("select push_is_night('2026-12-02 22:30+09'::timestamptz)||','||push_is_night('2026-12-02 07:59+09'::timestamptz)||','||push_is_night('2026-12-02 08:00+09'::timestamptz)||','||push_is_night('2026-12-02 20:59+09'::timestamptz)")
    assert r == "true,true,false,false", r
    r = create(when="2026-12-30 23:00+09"); assert r["code"] == "night", r
    assert create(when="2026-12-30 10:00+09")["ok"]

@test("중복 발송 방지: 30분 안 같은 알림 거절 · 확인 후 강제 가능 · 지난 시간 예약 거절")
def _():
    assert create()["ok"]
    assert create()["code"] == "duplicate"
    assert create(force=True)["ok"]
    assert create(when="2020-01-01 10:00+09")["code"] == "past"

@test("클릭 주소는 이 사이트 안 경로만 (다른 사이트로 못 보냄)")
def _():
    for u, want in [("https://evil.com", "/"), ("//evil.com/x", "/"), ("javascript:alert(1)", "/"), ("/#deals", "/#deals"), ("/#cat-fruit", "/#cat-fruit"), ("", "/")]:
        r = create(url=u, title="t" + u, force=True); sid = r["id"]
        assert q("select url from push_sends where id=%d" % sid) == want, (u, want)

@test("발송 시작은 한 번만 (동시에 5번 눌러도 1번만 '발송 중')")
def _():
    sid = create()["id"]
    def go(_):
        return last_json(as_role("authenticated", "select push_begin_send(%d)" % sid, email=ADMIN))
    with cf.ThreadPoolExecutor(5) as ex: rs = list(ex.map(go, range(5)))
    assert sum(1 for r in rs if r["ok"]) == 1, rs
    assert q("select status from push_sends where id=%d" % sid) == "sending"

@test("보낼 대상: 전체=동의한 손님(테스트 기기·해지 제외) · 테스트=사장님 기기만")
def _():
    _, a = sub(); _, b = sub(platform="ios"); _, c = sub(); _, t = sub()
    as_role("anon", "select push_unsubscribe(%s)" % lit(c))
    r = last_json(as_role("authenticated", "select push_register_test_device(%s)" % lit(t), email=ADMIN)); assert r["ok"]
    sid = create()["id"]; tid = create(target="test")["id"]
    got = q("select string_agg(endpoint, ',' order by endpoint) from push_targets(%d)" % sid)
    assert got == ",".join(sorted([a, b])), got
    assert q("select string_agg(endpoint, ',') from push_targets(%d)" % tid) == t

@test("결과 기록: 성공·만료(404/410)·실패 처리, 같은 기기 중복 기록 없음, 끝나면 합계")
def _():
    _, a = sub(); _, b = sub(); _, c = sub()
    sid = create()["id"]
    ids = dict(x.split("|") for x in q("select endpoint||'|'||id from push_subscriptions").splitlines())
    res = [{"id": ids[a], "status": "ok", "http_status": 201}, {"id": ids[b], "status": "gone", "http_status": 410},
           {"id": ids[c], "status": "fail", "http_status": 500, "error": "server"}]
    svc("select push_record(%d, %s::jsonb)" % (sid, lit(json.dumps(res))))
    svc("select push_record(%d, %s::jsonb)" % (sid, lit(json.dumps(res[:1]))))       # 다시 와도 무시
    assert q("select count(*) from push_deliveries") == "3"
    assert q("select count(*) from push_targets(%d)" % sid) == "0"                   # 다시 돌아도 보낼 곳 없음
    assert q("select active||'|'||inactive_reason from push_subscriptions where endpoint=%s" % lit(b)) == "false|expired"
    assert q("select fail_count from push_subscriptions where endpoint=%s" % lit(c)) == "1"
    assert q("select count(*) from push_consent_log where action='expired'") == "1"
    svc("select push_finish(%d)" % sid)
    assert q("select status||'|'||total||'|'||success||'|'||fail from push_sends where id=%d" % sid) == "done|3|1|2"

@test("실패 5번 연속인 기기는 자동으로 끔")
def _():
    _, a = sub(); sid0 = None
    i = q("select id from push_subscriptions")
    for k in range(5):
        sid = create(title="t%d" % k, force=True)["id"]
        svc("select push_record(%d, %s::jsonb)" % (sid, lit(json.dumps([{"id": i, "status": "fail", "http_status": 500}]))))
    assert q("select active||'|'||inactive_reason from push_subscriptions") == "false|failing"

@test("클릭 통계: 발송·기기마다 한 번만 셈")
def _():
    _, a = sub(); i = q("select id from push_subscriptions"); sid = create()["id"]
    svc("select push_record(%d, %s::jsonb)" % (sid, lit(json.dumps([{"id": i, "status": "ok"}]))))
    for _ in range(3): as_role("anon", "select push_click(%d, %s)" % (sid, lit(a)))
    as_role("anon", "select push_click(%d, 'https://fcm.googleapis.com/unknown')" % sid)
    assert q("select clicks from push_sends where id=%d" % sid) == "1"

@test("예약 발송: 시간 된 것만 한 번 가져감(동시 실행해도 1번) · 야간이 된 광고 예약은 실패 처리")
def _():
    a = create(when="2026-12-30 10:00+09")["id"]; b = create(title="b", when="2026-12-30 11:00+09")["id"]
    psql("update push_sends set scheduled_at = now() - interval '1 minute' where id=%d" % a)
    def go(_): return as_role("service_role", "select id from push_claim_due()").stdout.split()
    with cf.ThreadPoolExecutor(4) as ex: rs = list(ex.map(go, range(4)))
    got = [x for r in rs for x in r if x.isdigit()]
    assert got == [str(a)], rs
    assert q("select status from push_sends where id=%d" % b) == "scheduled"
    psql("update push_sends set scheduled_at = now() - interval '1 minute', status='scheduled' where id=%d" % b)
    force_night(); svc("select push_claim_due()")
    assert q("select status||'|'||error from push_sends where id=%d" % b) == "failed|야간 광고 제한 시간"

@test("예약 깨우기(pg_cron): 시간 된 예약이 있을 때만 비밀 헤더로 Edge Function 호출")
def _():
    psql("truncate net.sent")
    psql("select push_cron_tick()"); assert q("select count(*) from net.sent") == "0"
    a = create(when="2026-12-30 10:00+09")["id"]
    psql("update push_sends set scheduled_at = now() - interval '1 minute' where id=%d" % a)
    psql("select push_cron_tick()")
    s = json.loads(q("select json_build_object('url',url,'h',headers) from net.sent"))
    assert s["url"] == "https://x.functions.supabase.co/push-send" and s["h"]["x-cron-secret"] == "cron-secret-test", s

@test("손님·사장님은 발송 함수 전용 기능(대상 목록·결과 기록·예약 가져가기)을 못 부름")
def _():
    for role, email in [("anon", None), ("authenticated", ADMIN)]:
        for f in ["push_targets(1)", "push_claim_due()", "push_record(1,'[]')", "push_finish(1)", "push_cron_tick()", "push_cleanup()"]:
            r = as_role(role, "select %s" % f, email=email, check=False)
            assert r.returncode != 0 and "permission denied" in r.stderr, (role, f, r.stderr)

@test("정리: 꺼진 지 30일 넘은 구독 원문 삭제 · 동의 기록은 남김")
def _():
    _, a = sub(); _, b = sub()
    as_role("anon", "select push_unsubscribe(%s)" % lit(a))
    psql("update push_subscriptions set unsubscribed_at = now() - interval '31 days' where endpoint=%s" % lit(a))
    assert q("select push_cleanup()") == "1"
    assert q("select count(*) from push_subscriptions") == "1"
    assert q("select count(*) from push_consent_log") == "3"

@test("통계: 기기별 수 · 테스트 기기 제외 · 재동의 필요 수")
def _():
    sub(platform="ios"); sub(platform="ios"); sub(platform="android"); _, t = sub(platform="desktop")
    as_role("authenticated", "select push_register_test_device(%s)" % lit(t), email=ADMIN)
    psql("update push_subscriptions set consent_at = now() - interval '2 years' where platform='android'")
    s = last_json(as_role("authenticated", "select push_stats()", email=ADMIN))
    assert (s["total"], s["ios"], s["android"], s["desktop"], s["test"], s["reconfirm_due"]) == (3, 2, 1, 0, 1, 1), s

if __name__ == "__main__":
    psql("drop database if exists %s" % DB, db="postgres"); psql("create database %s" % DB, db="postgres")
    for f in [os.path.join(ROOT, "security/test/00_mock_supabase.sql"), os.path.join(ROOT, "security/001_order_security.sql")]:
        r = subprocess.run(BASE + ["-d", DB, "-f", f], capture_output=True, text=True)
        if r.returncode: print(r.stderr); sys.exit(1)
    # 가짜 Vault · pg_net (운영 Supabase 에는 진짜가 있다)
    psql("create schema vault; create table vault.decrypted_secrets(name text, decrypted_secret text); "
         "insert into vault.decrypted_secrets values ('push_cron_secret','cron-secret-test'); "
         "create schema net; create table net.sent(url text, body jsonb, headers jsonb); "
         "create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as "
         "$$ insert into net.sent values (url, body, headers) returning 1::bigint $$;")
    r = subprocess.run(BASE + ["-d", DB, "-f", os.path.join(ROOT, "push/003_web_push.sql")], capture_output=True, text=True)
    if r.returncode: print(r.stderr); sys.exit(1)
    print("시험 DB 준비 완료 — 시험 %d개" % len(tests))
    for t in tests: t()
    bad = results.count(False)
    print("\n결과: %d개 통과 / %d개 실패" % (len(results) - bad, bad)); sys.exit(1 if bad else 0)
