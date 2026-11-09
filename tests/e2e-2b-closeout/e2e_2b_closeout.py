#!/usr/bin/env python3
"""DrawVox 2b CLOSEOUT live test. No secrets in this script.
Phases: A) request-code probe (email restored)  B) retained user e2e (old jobs)
C) fresh user full e2e + negatives + daily limit.
Prints a step log; exits nonzero on failure.
NOTE: this VM's path to api.drawvox.com drops connections often, usually
AFTER the server already processed the request. So: GETs retry; POSTs are
never blind-retried (verify re-plants, creates reconcile via D1, error-path
POSTs retry because a failed request creates nothing)."""
import hashlib
import json
import mimetypes
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = "https://api.drawvox.com"
ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"
CF = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
RETAINED_EMAIL = "e2e-2b@drawvox.dev"
RETAINED_UID = "b2ae1cf2-c2ca-48cf-b84c-8fe958e16a26"
FRESH_EMAIL = "e2e-2b-closeout@drawvox.dev"
PROBE_EMAIL = "probe-closeout@drawvox.dev"
CODE = "123456"
FRONT = os.path.expanduser("~/workspace/apimart-test/out_084_girl.png")
SIDE = os.path.expanduser("~/workspace/apimart-test/out_108_girl.png")
OUTDIR = os.path.expanduser("~/workspace")

COOKIE = ""


def call(method, path, body=None, headers=None, raw=None, content_type=None):
    url = BASE + path
    data = raw
    hdrs = dict(headers or {})
    hdrs.setdefault(
        "User-Agent",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    )
    if body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    elif content_type:
        hdrs["Content-Type"] = content_type
    if COOKIE:
        hdrs["Cookie"] = COOKIE
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    # GETs are safe to retry. POSTs are NOT retried: drops usually happen
    # after the server already processed the request, so a blind retry would
    # double-charge / double-create. Callers reconcile POSTs via D1.
    attempts = 3 if method == "GET" else 1
    last_exc = None
    for attempt in range(attempts):
        try:
            with urllib.request.build_opener().open(req, timeout=120) as resp:
                return resp.status, resp.read(), resp.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers
        except Exception as e:  # transient transport drop (RemoteDisconnected etc.)
            last_exc = e
            print(f"transport {method} {path} attempt {attempt + 1}: {type(e).__name__}", flush=True)
            time.sleep(5)
    raise last_exc


def jbody(raw):
    try:
        return json.loads(raw.decode())
    except Exception:
        return {"_raw": raw[:300].decode(errors="replace")}


def expect(name, cond, detail=""):
    print(f"[{'OK ' if cond else 'FAIL'}] {name} {detail}", flush=True)
    if not cond:
        raise SystemExit(f"FAILED: {name} {detail}")


def d1(sql, params=None):
    body = json.dumps({"sql": sql, "params": params or []})
    out = subprocess.run(
        ["python3", CF, "POST",
         f"/accounts/{ACCT}/d1/database/{DB}/query", body],
        capture_output=True, text=True, timeout=120)
    text = out.stdout
    d = json.loads(text[text.find("{"):])
    if not d.get("success"):
        raise RuntimeError(f"D1 failed: {sql[:120]} -> {d}")
    return d["result"][0]


def d1_rows(sql, params=None):
    return d1(sql, params).get("results", [])


def plant_code(email):
    # remove stale unconsumed codes for this test email, then plant 123456
    d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL", [email])
    code_hash = hashlib.sha256(f"{CODE}:{email}".encode()).hexdigest()
    now = int(time.time() * 1000)
    d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
       "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
       [str(uuid.uuid4()), email, code_hash, now, now + 10 * 60 * 1000])
    print(f"planted code for {email}")


def login(email):
    global COOKIE
    # A verify whose response is lost usually already consumed the code and
    # created the session server-side; re-plant a fresh code and try again.
    for attempt in range(3):
        plant_code(email)
        try:
            s, raw, hdrs = call("POST", "/api/auth/verify", {"email": email, "code": CODE})
        except Exception as e:
            print(f"login verify transport error, re-planting (attempt {attempt + 1}): {e}", flush=True)
            continue
        d = jbody(raw)
        expect(f"verify {email} 200", s == 200, f"status={s} {d}")
        set_cookie = hdrs.get("Set-Cookie", "")
        COOKIE = set_cookie.split(";")[0]
        expect("session cookie set", COOKIE.startswith("dv_session="))
        return d["user"]["id"]
    raise SystemExit(f"FAILED: verify {email} after 3 attempts")


def post_or_reconcile(path, body, table, where_sql, where_params, label):
    """POST once; if the response is lost to a transport drop, check D1 for
    the row the server already created instead of double-creating."""
    try:
        s, raw, _ = call("POST", path, body)
        return s, jbody(raw)
    except Exception as e:
        print(f"{label}: transport error on POST, reconciling via D1: {e}", flush=True)
    rows = d1_rows(where_sql, where_params)
    if rows:
        print(f"{label}: found already-created row in D1: {rows[0]}", flush=True)
        if table == "jobs":
            s, raw, _ = call("GET", f"/api/jobs/{rows[0]['id']}")
            d = jbody(raw)
            s2, raw2, _ = call("GET", "/api/billing/balance")
            bal = jbody(raw2).get("balance")
            return 201, {"job": d.get("job"), "balance": bal}
        if table == "characters":
            s, raw, _ = call("GET", "/api/billing/balance")
            d = jbody(raw)
            return 201, {"character": {"id": rows[0]["id"]}, "balance": d.get("balance")}
    # genuinely not created: retry the POST once
    s, raw, _ = call("POST", path, body)
    return s, jbody(raw)


def post_expect_error(path, body, label):
    """POSTs that must fail server-side (429/400/402): safe to retry on a
    transport drop because a failed request creates nothing."""
    last = None
    for attempt in range(3):
        try:
            s, raw, _ = call("POST", path, body)
            return s, jbody(raw)
        except Exception as e:
            last = e
            print(f"{label}: transport error, retrying (attempt {attempt + 1}): {e}", flush=True)
            time.sleep(5)
    raise last


def multipart(path, field="file", filename=None, extra=None):
    boundary = "----e2e" + uuid.uuid4().hex
    filename = filename or os.path.basename(path)
    mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
    with open(path, "rb") as fh:
        content = fh.read()
    parts = []
    for k, v in (extra or {}).items():
        parts.append(("--" + boundary).encode())
        parts.append(f'Content-Disposition: form-data; name="{k}"'.encode())
        parts.append(b"")
        parts.append(v.encode())
    parts.append(("--" + boundary).encode())
    parts.append(
        f'Content-Disposition: form-data; name="{field}"; filename="{filename}"'.encode()
    )
    parts.append(f"Content-Type: {mime}".encode())
    parts.append(b"")
    parts.append(content)
    parts.append(("--" + boundary + "--").encode())
    return b"\r\n".join(parts), f"multipart/form-data; boundary={boundary}"


def curl_download(path, out_file):
    """Download via curl (resilient to the flaky urllib path on big bodies)."""
    for attempt in range(3):
        r = subprocess.run(
            ["curl", "-s", "-S", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-o", out_file, "-w", "%{http_code} %{size_download}",
             "-H", f"Cookie: {COOKIE}",
             "-H", "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                   "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
             BASE + path],
            capture_output=True, text=True, timeout=300)
        print(f"curl {path} attempt {attempt + 1}: {r.stdout.strip()} err={r.stderr.strip()[:200]}",
              flush=True)
        if r.returncode == 0:
            code, size = r.stdout.strip().split()
            if code == "200" and int(size) > 10000:
                with open(out_file, "rb") as fh:
                    head = fh.read(8)
                if head == b"\x89PNG\r\n\x1a\n":
                    return int(size)
        time.sleep(5)
    raise RuntimeError(f"curl download failed: {path}")


def poll_jobs(job_ids, label, timeout_min=12):
    deadline = time.time() + timeout_min * 60
    states = {}
    while time.time() < deadline:
        done = True
        for jid in job_ids:
            s, raw, _ = call("GET", f"/api/jobs/{jid}")
            d = jbody(raw)
            job = d.get("job", {})
            states[jid] = (job.get("status"), job.get("stage"), job.get("error"),
                           job.get("created_at"), job.get("finished_at"))
            print(f"poll {label} {jid[:8]} status={job.get('status')} "
                  f"stage={job.get('stage')} error={job.get('error')}", flush=True)
            if job.get("status") not in ("done", "failed"):
                done = False
        if done:
            break
        time.sleep(30)
    return states


def main():
    global COOKIE
    # ---- Phase A: request-code must not 503 anymore ----
    s, d = None, {}
    for attempt in range(4):
        try:
            s, raw, _ = call("POST", "/api/auth/request-code", {"email": PROBE_EMAIL})
        except Exception as e:
            print(f"A request-code transport error, retrying (attempt {attempt + 1}): {e}", flush=True)
            time.sleep(10)
            continue
        d = jbody(raw)
        if s == 200:
            break
        if s == 429:
            wait = (d.get("retry_after_sec") or 60) + 5
            print(f"A request-code 429, waiting {wait}s (attempt {attempt + 1})", flush=True)
            time.sleep(wait)
            continue
        break
    expect("A request-code 200 (email restored)", s == 200, f"status={s} {d}")

    # ---- Phase B: retained user, old jobs ----
    uid = login(RETAINED_EMAIL)
    expect("B retained uid matches", uid == RETAINED_UID, uid)
    s, raw, _ = call("GET", "/api/billing/balance")
    d = jbody(raw)
    print("B retained balance:", d.get("balance"), "ledger:", len(d.get("ledger", [])))
    s, raw, _ = call("GET", "/api/jobs")
    d = jbody(raw)
    jobs = {j["id"]: j for j in d.get("jobs", [])}
    print("B retained jobs:", [(k[:8], v["status"], v["stage"]) for k, v in jobs.items()])
    job1 = next(j for j in jobs.values() if j["style_id"] == "FD-010")
    job2 = next(j for j in jobs.values() if j["style_id"] == "FD-026")
    expect("B job1 (FD-010 one-stage) done", job1["status"] == "done", str(job1))
    states = poll_jobs([job2["id"]], "B-job2", timeout_min=12)
    expect("B job2 (FD-026 two-stage) done", states[job2["id"]][0] == "done",
           str(states[job2["id"]]))
    t1 = (states[job2["id"]][4] - states[job2["id"]][3]) / 1000 if states[job2["id"]][4] else None
    print(f"B job2 created->finished: {t1}s (includes ~7.5min key-missing queue time)")
    s, raw, _ = call("GET", "/api/outputs")
    d = jbody(raw)
    expect("B outputs == 2", s == 200 and len(d.get("outputs", [])) == 2, f"status={s} {d}")
    for jid in (job1["id"], job2["id"]):
        out = next(o for o in d["outputs"] if o["job_id"] == jid)
        size = curl_download(f"/api/files/{out['r2_key']}", f"{OUTDIR}/e2e_closeout_{jid[:8]}.png")
        expect(f"B files download {jid[:8]} 200 PNG", size > 10000, f"bytes={size}")
        print(f"B downloaded {jid[:8]}: {size} bytes")

    # ---- Phase C: fresh user full e2e ----
    COOKIE = ""
    fuid = login(FRESH_EMAIL)
    print("C fresh uid:", fuid)
    s, raw, _ = call("GET", "/api/billing/balance")
    d = jbody(raw)
    expect("C balance 30 after register", s == 200 and d.get("balance") == 30, str(d))
    s, d = post_or_reconcile(
        "/api/characters", {"name": "E2E Closeout"}, "characters",
        "SELECT id FROM characters WHERE user_id = ? AND name = 'E2E Closeout' ORDER BY created_at DESC LIMIT 1",
        [fuid], "C create character")
    expect("C create character 201", s == 201, f"status={s} {d}")
    expect("C balance 20 after character", d.get("balance") == 20, str(d))
    char_id = d["character"]["id"]
    for slot, path in (("front", FRONT), ("side", SIDE)):
        data, ctype = multipart(path, extra={"slot": slot})
        # photo upload is an upsert: safe to retry on a transport drop
        for attempt in range(3):
            try:
                s, raw, _ = call("POST", f"/api/characters/{char_id}/photos", raw=data, content_type=ctype)
                break
            except Exception as e:
                print(f"C upload {slot} transport error, retrying: {e}", flush=True)
                time.sleep(5)
        expect(f"C upload {slot} 201", s == 201, f"status={s} {jbody(raw)}")
    now_ms = int(time.time() * 1000)
    s, d = post_or_reconcile(
        "/api/jobs", {
            "character_id": char_id, "style_id": "FD-010", "pose_id": "P002",
            "outfit_id": "own-clothes", "tier": "standard",
        }, "jobs",
        "SELECT id FROM jobs WHERE user_id = ? AND style_id = 'FD-010' AND created_at > ? ORDER BY created_at DESC LIMIT 1",
        [fuid, now_ms - 180000], "C job1 create")
    expect("C job1 create 201", s == 201, f"status={s} {d}")
    expect("C job1 balance 18", d.get("balance") == 18, str(d))
    job1c = d["job"]["id"]
    now_ms = int(time.time() * 1000)
    s, d = post_or_reconcile(
        "/api/jobs", {
            "character_id": char_id, "style_id": "FD-026",
            "outfit_id": "style-decides", "tier": "standard",
        }, "jobs",
        "SELECT id FROM jobs WHERE user_id = ? AND style_id = 'FD-026' AND created_at > ? ORDER BY created_at DESC LIMIT 1",
        [fuid, now_ms - 180000], "C job2 create")
    expect("C job2 create 201", s == 201, f"status={s} {d}")
    expect("C job2 balance 14", d.get("balance") == 14, str(d))
    job2c = d["job"]["id"]
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "tier": "standard",
    }, "C job3 429")
    expect("C job3 -> 429 too_many_jobs", s == 429 and d.get("error") == "too_many_jobs",
           f"status={s} {d}")
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "NOPE", "tier": "standard",
    }, "C invalid_style")
    expect("C invalid_style -> 400", s == 400 and d.get("error") == "invalid_style",
           f"status={s} {d}")
    states = poll_jobs([job1c, job2c], "C", timeout_min=12)
    expect("C job1 done", states[job1c][0] == "done", str(states[job1c]))
    expect("C job2 done", states[job2c][0] == "done", str(states[job2c]))
    for jid, tag in ((job1c, "job1"), (job2c, "job2")):
        c, f = states[jid][3], states[jid][4]
        print(f"C {tag} created->finished: {(f - c) / 1000:.0f}s")
    s, raw, _ = call("GET", "/api/outputs")
    d = jbody(raw)
    expect("C outputs == 2", s == 200 and len(d.get("outputs", [])) == 2, f"status={s} {d}")
    out1 = next(o for o in d["outputs"] if o["job_id"] == job1c)
    size = curl_download(f"/api/files/{out1['r2_key']}", f"{OUTDIR}/e2e_closeout_fresh_job1.png")
    expect("C files download job1 200 PNG", size > 10000, f"bytes={size}")
    print(f"C downloaded job1: {size} bytes")
    s, raw, _ = call("GET", "/api/files/users/00000000-0000-0000-0000-000000000000/outputs/x.png")
    expect("C files foreign uid -> 403", s == 403, f"status={s}")
    s, raw, _ = call("GET", f"/api/files/users/{fuid}/outputs/nope.png")
    expect("C files missing key -> 404", s == 404, f"status={s}")
    s, raw, _ = call("GET", "/api/jobs/00000000-0000-0000-0000-000000000000")
    expect("C unknown job -> 404", s == 404, f"status={s} {jbody(raw)}")
    s, d = post_or_reconcile(
        "/api/characters", {"name": "E2E Empty"}, "characters",
        "SELECT id FROM characters WHERE user_id = ? AND name = 'E2E Empty' ORDER BY created_at DESC LIMIT 1",
        [fuid], "C char2 create")
    expect("C char2 create 201", s == 201, f"status={s} {d}")
    expect("C balance 4 after char2", d.get("balance") == 4, str(d))
    char2 = d["character"]["id"]
    s, d = post_expect_error("/api/jobs", {
        "character_id": char2, "style_id": "FD-010", "tier": "standard",
    }, "C char2 job 400")
    expect("C char2 job -> 400 character_incomplete", s == 400 and d.get("error") == "character_incomplete",
           f"status={s} {d}")
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "tier": "hd",
    }, "C hd job 402")
    expect("C hd job -> 402 insufficient_points", s == 402 and d.get("error") == "insufficient_points",
           f"status={s} {d}")
    # daily limit: seed 48 failed jobs today, then POST must 429 daily_limit
    now = int(time.time() * 1000)
    stmts = [{
        "sql": "INSERT INTO jobs (id, user_id, character_id, style_id, pose_id, outfit_id, tier, framing, stage_count, status, points_cost, recipe_version, created_at, updated_at) "
               "VALUES (?, ?, ?, 'FD-010', NULL, NULL, 'standard', 'upper', 1, 'failed', 2, 'daily-limit-test', ?, ?)",
        "params": [f"daily-test-{i:02d}", fuid, char_id, now, now],
    } for i in range(48)]
    body = json.dumps(stmts)
    out = subprocess.run(["python3", CF, "POST",
                          f"/accounts/{ACCT}/d1/database/{DB}/query", body],
                         capture_output=True, text=True, timeout=180)
    dd = json.loads(out.stdout[out.stdout.find("{"):])
    expect("C daily-limit seed 48 rows", dd.get("success") is True, str(dd)[:300])
    s, dd = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "tier": "standard",
    }, "C daily limit")
    expect("C daily limit -> 429 daily_limit", s == 429 and dd.get("error") == "daily_limit",
           f"status={s} {dd}")
    d1("DELETE FROM jobs WHERE recipe_version = 'daily-limit-test'")
    print("C daily-limit seed rows deleted")
    s, raw, _ = call("GET", "/api/billing/balance")
    d = jbody(raw)
    print("C final balance:", d.get("balance"))
    print("E2E_CLOSEOUT_ALL_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
