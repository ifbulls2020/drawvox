#!/usr/bin/env python3
"""DrawVox Phase 2 step 2d live test: two-stage styles fully through the
pipeline + concurrency/daily limits + joint regression over 2a/2b/2c.

Fresh test user A (e2e-2d@drawvox.dev) runs the whole chain through the
Create flow's exact request bodies; a second test user B only proves
cross-user isolation (403/404). No secrets in this script (test logins
plant their own codes via D1; APIMart/Cloudflare credentials stay in the
vault / Worker secrets).

Balance trail for user A (beta grant 30):
  30 -> 20 (character) -> 18 (one-stage 2) -> 14 (two-stage 4)
  -> 12 (concurrency job 1) -> 10 (concurrency job 2)
  -> 0 (second character, photo-less, for the 400/402 cases)

Daily limit: a full 50-real-job burn would cost ~50 APIMart generations
and 100 points the beta grant cannot cover, so the boundary is tested the
same honest way 2b did it: verify the counter really counts the 4 real
jobs first (D1 COUNT), seed 46 failed jobs to reach 50, expect 429
daily_limit on the next POST, then delete the seed rows and verify the
count is back to 4. The enforcement code path is genuinely exercised;
only the history rows are seeded, and this is reported as such.

Transport notes (from 2b/2c): GETs retry; POSTs are never blind-retried
(reconciled via D1); large downloads and the big catalog use curl."""
import datetime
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
SITE = "https://drawvox.com"
ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"
CF = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
EMAIL_A = "e2e-2d@drawvox.dev"
EMAIL_B = "e2e-2d-b@drawvox.dev"
CODE = "123456"
FRONT = os.path.expanduser("~/workspace/apimart-test/out_084_girl.png")
SIDE = os.path.expanduser("~/workspace/apimart-test/out_108_girl.png")
OUTDIR = os.path.expanduser("~/workspace")
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

COOKIE = ""


def call(method, path, body=None, headers=None, raw=None, content_type=None,
         base=None, cookie=None):
    url = (base or BASE) + path
    data = raw
    hdrs = dict(headers or {})
    hdrs.setdefault("User-Agent", UA)
    if body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    elif content_type:
        hdrs["Content-Type"] = content_type
    ck = cookie if cookie is not None else COOKIE
    if ck and (base or BASE) == BASE:
        hdrs["Cookie"] = ck
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    attempts = 3 if method == "GET" else 1
    last_exc = None
    for attempt in range(attempts):
        try:
            with urllib.request.build_opener().open(req, timeout=120) as resp:
                return resp.status, resp.read(), resp.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers
        except Exception as e:
            last_exc = e
            print(f"transport {method} {path} attempt {attempt + 1}: "
                  f"{type(e).__name__}", flush=True)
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
        capture_output=True, text=True, timeout=180)
    text = out.stdout
    d = json.loads(text[text.find("{"):])
    if not d.get("success"):
        raise RuntimeError(f"D1 failed: {sql[:120]} -> {d}")
    return d["result"][0]


def d1_rows(sql, params=None):
    return d1(sql, params).get("results", [])


def plant_code(email):
    d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL", [email])
    code_hash = hashlib.sha256(f"{CODE}:{email}".encode()).hexdigest()
    now = int(time.time() * 1000)
    d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
       "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
       [str(uuid.uuid4()), email, code_hash, now, now + 10 * 60 * 1000])


def login(email):
    global COOKIE
    for attempt in range(3):
        plant_code(email)
        try:
            s, raw, hdrs = call("POST", "/api/auth/verify",
                                {"email": email, "code": CODE})
        except Exception as e:
            print(f"login verify transport error, re-planting "
                  f"(attempt {attempt + 1}): {e}", flush=True)
            continue
        d = jbody(raw)
        expect(f"verify {email} 200", s == 200, f"status={s} {d}")
        set_cookie = hdrs.get("Set-Cookie", "")
        ck = set_cookie.split(";")[0]
        expect("session cookie set", ck.startswith("dv_session="))
        return d["user"]["id"], ck
    raise SystemExit(f"FAILED: verify {email} after 3 attempts")


def balance():
    s, raw, _ = call("GET", "/api/billing/balance")
    d = jbody(raw)
    expect("balance GET 200", s == 200, f"status={s} {d}")
    return d.get("balance"), d


def post_or_reconcile(path, body, table, where_sql, where_params, label):
    try:
        s, raw, _ = call("POST", path, body)
        return s, jbody(raw)
    except Exception as e:
        print(f"{label}: transport error on POST, reconciling via D1: {e}",
              flush=True)
    rows = d1_rows(where_sql, where_params)
    if rows:
        print(f"{label}: found already-created row in D1: {rows[0]}", flush=True)
        if table == "jobs":
            s, raw, _ = call("GET", f"/api/jobs/{rows[0]['id']}")
            d = jbody(raw)
            bal, _ = balance()
            return 201, {"job": d.get("job"), "balance": bal}
        if table == "characters":
            bal, _ = balance()
            return 201, {"character": {"id": rows[0]["id"]}, "balance": bal}
    s, raw, _ = call("POST", path, body)
    return s, jbody(raw)


def post_expect_error(path, body, label, cookie=None):
    last = None
    for attempt in range(3):
        try:
            s, raw, _ = call("POST", path, body, cookie=cookie)
            return s, jbody(raw)
        except Exception as e:
            last = e
            print(f"{label}: transport error, retrying (attempt {attempt + 1}): {e}",
                  flush=True)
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
    for attempt in range(3):
        r = subprocess.run(
            ["curl", "-s", "-S", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-o", out_file, "-w", "%{http_code} %{size_download}",
             "-H", f"Cookie: {COOKIE}", "-H", f"User-Agent: {UA}",
             BASE + path],
            capture_output=True, text=True, timeout=300)
        print(f"curl {path} attempt {attempt + 1}: {r.stdout.strip()} "
              f"err={r.stderr.strip()[:200]}", flush=True)
        if r.returncode == 0:
            code, size = r.stdout.strip().split()
            if code == "200" and int(size) > 10000:
                with open(out_file, "rb") as fh:
                    head = fh.read(8)
                if head == b"\x89PNG\r\n\x1a\n":
                    return int(size)
        time.sleep(5)
    raise RuntimeError(f"curl download failed: {path}")


def curl_get(path, base):
    """Fetch a static asset via curl (resilient to the flaky urllib path)."""
    for attempt in range(5):
        r = subprocess.run(
            ["curl", "-s", "-S", "-L", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-w", "\n%{http_code}",
             "-H", f"User-Agent: {UA}", base + path],
            capture_output=True, text=True, timeout=120)
        out = r.stdout
        if r.returncode == 0 and "\n" in out:
            body, code = out.rsplit("\n", 1)
            if code.strip() == "200" and body:
                return 200, body.encode()
        print(f"curl GET {path} attempt {attempt + 1}: rc={r.returncode} "
              f"err={r.stderr.strip()[:150]}", flush=True)
        time.sleep(5)
    raise RuntimeError(f"curl GET failed: {path}")


def curl_api_get(path):
    """Authenticated GET via curl (big responses; urllib hits IncompleteRead)."""
    for attempt in range(5):
        r = subprocess.run(
            ["curl", "-s", "-S", "-L", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-w", "\n%{http_code}",
             "-H", f"Cookie: {COOKIE}", "-H", f"User-Agent: {UA}",
             BASE + path],
            capture_output=True, text=True, timeout=120)
        out = r.stdout
        if r.returncode == 0 and "\n" in out:
            body, code = out.rsplit("\n", 1)
            if code.strip() == "200" and body:
                try:
                    return 200, json.loads(body)
                except Exception:
                    pass
        print(f"curl GET {path} attempt {attempt + 1}: rc={r.returncode} "
              f"err={r.stderr.strip()[:150]}", flush=True)
        time.sleep(5)
    raise RuntimeError(f"curl GET failed: {path}")


def poll_job(job_id, timeout_min=15):
    """Poll until done/failed; record every (status, stage) transition."""
    seen = []
    deadline = time.time() + timeout_min * 60
    while time.time() < deadline:
        s, raw, _ = call("GET", f"/api/jobs/{job_id}")
        d = jbody(raw)
        job = d.get("job", {})
        key = (job.get("status"), job.get("stage"))
        if not seen or seen[-1] != key:
            seen.append(key)
            print(f"poll {job_id[:8]} status={key[0]} stage={key[1]} "
                  f"error={job.get('error')}", flush=True)
        if job.get("status") in ("done", "failed"):
            return job, seen
        time.sleep(30)
    raise SystemExit(f"FAILED: job {job_id} did not finish in {timeout_min} min")


def create_job(char_id, style_id, label):
    now_ms = int(time.time() * 1000)
    s, d = post_or_reconcile(
        "/api/jobs", {
            "character_id": char_id, "style_id": style_id, "pose_id": "P002",
            "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
        }, "jobs",
        "SELECT id FROM jobs WHERE user_id = ? AND style_id = ? AND created_at > ? "
        "ORDER BY created_at DESC LIMIT 1",
        [UID_A, style_id, now_ms - 180000], label)
    return s, d


def main():
    global COOKIE, UID_A
    # ---- Phase 0: deployed dashboard shows two-stage cost/tag correctly ----
    s, js_raw = curl_get("/dashboard.js", SITE)
    js = js_raw.decode()
    expect("0 deployed dashboard.js 200", s == 200, f"status={s}")
    expect("0 dashboard.js reads stage_count", "stage_count" in js, "")
    expect("0 dashboard.js has two-stage tag", "two-stage" in js, "")
    expect("0 dashboard.js cost adds extraStage for two-stage",
           "extraStage" in js and "stage_count" in js, "")
    expect("0 dashboard.js never reads a legacy .stages field",
           ".stages" not in js and "style.stages" not in js
           and "s.stages" not in js, "")
    # (the word "stages" legitimately appears in a comment, a CSS class
    # "tag stages", and a local var holding style.stage_count — none of
    # those reads a legacy field from the catalog.)

    # ---- Phase 1: fresh user A + character + photos (2a regression) ----
    UID_A, COOKIE = login(EMAIL_A)
    print("1 uid A:", UID_A)
    bal, _ = balance()
    expect("1 balance 30 after register (beta grant)", bal == 30, f"bal={bal}")
    s, d = post_or_reconcile(
        "/api/characters", {"name": "E2E 2d"}, "characters",
        "SELECT id FROM characters WHERE user_id = ? AND name = 'E2E 2d' "
        "ORDER BY created_at DESC LIMIT 1",
        [UID_A], "1 create character")
    expect("1 create character 201", s == 201, f"status={s} {d}")
    expect("1 balance 20 after character", d.get("balance") == 20, str(d))
    char_id = d["character"]["id"]
    for slot, path in (("front", FRONT), ("side", SIDE)):
        data, ctype = multipart(path, extra={"slot": slot})
        for attempt in range(3):
            try:
                s, raw, _ = call("POST", f"/api/characters/{char_id}/photos",
                                 raw=data, content_type=ctype)
                break
            except Exception as e:
                print(f"1 upload {slot} transport error, retrying: {e}", flush=True)
                time.sleep(5)
        expect(f"1 upload {slot} 201", s == 201, f"status={s} {jbody(raw)}")
    s, raw, _ = call("GET", "/api/characters")
    d = jbody(raw)
    expect("1 character has front+side slots",
           d["characters"][0]["slots"].get("front") and
           d["characters"][0]["slots"].get("side"), str(d))

    # ---- Phase 2: one-stage job (2b regression, Create exact body) ----
    s, d = create_job(char_id, "FD-010", "2 one-stage job")
    expect("2 one-stage job 201", s == 201, f"status={s} {d}")
    expect("2 one-stage cost 2", d["job"]["points_cost"] == 2, str(d))
    expect("2 balance 18 after one-stage", d.get("balance") == 18, str(d))
    job1 = d["job"]["id"]
    job, _ = poll_job(job1)
    expect("2 one-stage job done", job["status"] == "done", str(job))
    print(f"2 one-stage created->finished: "
          f"{(job['finished_at'] - job['created_at']) / 1000:.0f}s")
    s, raw, _ = call("GET", "/api/outputs")
    d = jbody(raw)
    expect("2 outputs == 1 after one-stage", len(d.get("outputs", [])) == 1,
           f"status={s} {d}")
    size = curl_download(f"/api/files/{d['outputs'][0]['r2_key']}",
                         f"{OUTDIR}/e2e_2d_job1.png")
    expect("2 one-stage output PNG downloads", size > 10000, f"bytes={size}")
    print(f"2 one-stage output: {size} bytes")

    # ---- Phase 3: two-stage job FD-026 through the full chain ----
    s, cat = curl_api_get("/api/catalog")
    styles = cat.get("styles", [])
    expect("3 FD-026 is two-stage in live catalog",
           next(x for x in styles if x["id"] == "FD-026")["stage_count"] == 2, "")
    s, d = create_job(char_id, "FD-026", "3 two-stage job")
    expect("3 two-stage job 201 (Create exact body)", s == 201, f"status={s} {d}")
    expect("3 two-stage cost 4 (2 + extra stage 2)",
           d["job"]["points_cost"] == 4, str(d))
    expect("3 two-stage stage_count 2", d["job"]["stage_count"] == 2, str(d))
    expect("3 balance 14 after two-stage", d.get("balance") == 14, str(d))
    job2 = d["job"]["id"]
    job, transitions = poll_job(job2, timeout_min=15)
    print("3 two-stage transitions:", transitions)
    expect("3 two-stage went through stage 2",
           ("queued", 2) in transitions or ("running", 2) in transitions
           or job.get("stage") == 2, str(transitions))
    expect("3 two-stage job done", job["status"] == "done", str(job))
    print(f"3 two-stage created->finished: "
          f"{(job['finished_at'] - job['created_at']) / 1000:.0f}s")
    # the stage-1 flare anchor must be stored on the character
    s, raw, _ = call("GET", "/api/characters")
    d = jbody(raw)
    expect("3 character anchor_ready after two-stage",
           d["characters"][0].get("anchor_ready") is True, str(d))
    s, raw, _ = call("GET", "/api/outputs")
    d = jbody(raw)
    outs = d.get("outputs", [])
    expect("3 outputs == 2 after two-stage", len(outs) == 2, f"n={len(outs)}")
    out2 = next(o for o in outs if o["job_id"] == job2)
    size2 = curl_download(f"/api/files/{out2['r2_key']}",
                          f"{OUTDIR}/e2e_2d_job2.png")
    expect("3 two-stage output PNG downloads", size2 > 10000, f"bytes={size2}")
    print(f"3 two-stage output: {size2} bytes")

    # ---- Phase 4: concurrency — 2 active, 3rd -> 429 too_many_jobs ----
    s, d = create_job(char_id, "FD-010", "4 concurrency job 1")
    expect("4 concurrency job 1 201", s == 201, f"status={s} {d}")
    expect("4 balance 12 after job 1", d.get("balance") == 12, str(d))
    job_c1 = d["job"]["id"]
    s, d = create_job(char_id, "FD-010", "4 concurrency job 2")
    expect("4 concurrency job 2 201", s == 201, f"status={s} {d}")
    expect("4 balance 10 after job 2", d.get("balance") == 10, str(d))
    job_c2 = d["job"]["id"]
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "pose_id": "P002",
        "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
    }, "4 third simultaneous job")
    expect("4 third job -> 429 too_many_jobs",
           s == 429 and d.get("error") == "too_many_jobs", f"status={s} {d}")
    bal, _ = balance()
    expect("4 rejected job charged nothing (balance still 10)", bal == 10,
           f"bal={bal}")
    job, _ = poll_job(job_c1)
    expect("4 concurrency job 1 done", job["status"] == "done", str(job))
    job, _ = poll_job(job_c2)
    expect("4 concurrency job 2 done", job["status"] == "done", str(job))
    print("4 both concurrency jobs completed")

    # ---- Phase 5: daily limit — counter counts the 4 real jobs, seed to 50 ----
    day_start = int(datetime.datetime.now(datetime.timezone.utc)
                    .replace(hour=0, minute=0, second=0, microsecond=0)
                    .timestamp() * 1000)
    rows = d1_rows("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? "
                   "AND created_at >= ?", [UID_A, day_start])
    real_today = rows[0]["n"]
    expect("5 counter counts 4 real jobs today", real_today == 4,
           f"n={real_today}")
    now = int(time.time() * 1000)
    tuples = ", ".join(
        f"('daily-2d-{i:02d}', '{UID_A}', '{char_id}', 'FD-010', NULL, NULL, "
        f"'standard', 'upper', 1, 'failed', 2, 'daily-limit-test-2d', {now}, {now})"
        for i in range(46))
    res = d1(
        "INSERT INTO jobs (id, user_id, character_id, style_id, pose_id, outfit_id, "
        "tier, framing, stage_count, status, points_cost, recipe_version, created_at, "
        f"updated_at) VALUES {tuples}")
    expect("5 daily-limit seed 46 rows", res.get("meta", {}).get("changes") == 46,
           str(res.get("meta")))
    rows = d1_rows("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? "
                   "AND created_at >= ?", [UID_A, day_start])
    expect("5 jobs today now 50 (4 real + 46 seeded)", rows[0]["n"] == 50,
           f"n={rows[0]['n']}")
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "pose_id": "P002",
        "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
    }, "5 51st job today")
    expect("5 51st job -> 429 daily_limit",
           s == 429 and d.get("error") == "daily_limit", f"status={s} {d}")
    d1("DELETE FROM jobs WHERE recipe_version = 'daily-limit-test-2d'")
    rows = d1_rows("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? "
                   "AND created_at >= ?", [UID_A, day_start])
    expect("5 seed rows deleted, back to 4 real jobs", rows[0]["n"] == 4,
           f"n={rows[0]['n']}")
    print("5 daily-limit seed cleaned up")

    # ---- Phase 6: drain balance, then 400/402 negatives ----
    s, d = post_or_reconcile(
        "/api/characters", {"name": "E2E 2d no-photo"}, "characters",
        "SELECT id FROM characters WHERE user_id = ? AND name = 'E2E 2d no-photo' "
        "ORDER BY created_at DESC LIMIT 1",
        [UID_A], "6 create photo-less character")
    expect("6 second character 201", s == 201, f"status={s} {d}")
    expect("6 balance 0 after second character", d.get("balance") == 0, str(d))
    char2 = d["character"]["id"]
    s, d = post_expect_error("/api/jobs", {
        "character_id": char2, "style_id": "FD-010", "pose_id": "P002",
        "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
    }, "6 incomplete character job")
    expect("6 character_incomplete -> 400",
           s == 400 and d.get("error") == "character_incomplete",
           f"status={s} {d}")
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "pose_id": "P002",
        "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
    }, "6 zero-balance job")
    expect("6 insufficient_points -> 402",
           s == 402 and d.get("error") == "insufficient_points",
           f"status={s} {d}")
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "NOPE", "pose_id": "P002",
        "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
    }, "6 invalid style job")
    expect("6 invalid_style -> 400",
           s == 400 and d.get("error") == "invalid_style", f"status={s} {d}")

    # ---- Phase 7: auth / isolation negatives (401/403/404) ----
    s, raw, _ = call("GET", "/api/billing/balance", cookie="")
    expect("7 no cookie -> 401 unauthorized",
           s == 401 and jbody(raw).get("error") == "unauthorized",
           f"status={s} {jbody(raw)}")
    s, raw, _ = call("GET", "/api/jobs/does-not-exist")
    expect("7 unknown job -> 404",
           s == 404, f"status={s} {jbody(raw)}")
    s, raw, _ = call("GET", "/api/files/users/nope/output.png")
    expect("7 foreign-prefix file -> 403 forbidden (no existence leak)",
           s == 403 and jbody(raw).get("error") == "forbidden",
           f"status={s} {jbody(raw)}")
    s, raw, _ = call("GET", f"/api/files/users/{UID_A}/outputs/does-not-exist.png")
    expect("7 own-prefix missing file -> 404",
           s == 404 and jbody(raw).get("error") == "not_found",
           f"status={s} {jbody(raw)}")
    uid_b, cookie_b = login(EMAIL_B)
    print("7 uid B:", uid_b)
    s, raw, _ = call("GET", f"/api/files/{out2['r2_key']}", cookie=cookie_b)
    expect("7 cross-user file -> 403 forbidden",
           s == 403 and jbody(raw).get("error") == "forbidden",
           f"status={s} {jbody(raw)}")
    s, raw, _ = call("GET", f"/api/jobs/{job2}", cookie=cookie_b)
    expect("7 cross-user job -> 404 (no existence leak)",
           s == 404, f"status={s} {jbody(raw)}")

    # ---- Phase 8: Overview data — joint regression, final state ----
    # login() overwrites the global COOKIE; re-login as A after B's login.
    UID_A2, COOKIE = login(EMAIL_A)
    expect("8 re-login A same uid", UID_A2 == UID_A, f"{UID_A2} vs {UID_A}")
    bal, d = balance()
    expect("8 overview balance 0", bal == 0, f"bal={bal}")
    reasons = [(r["reason"], r["delta"], r["balance_after"])
               for r in d.get("ledger", [])]
    print("8 ledger (newest first):", reasons)
    expect("8 ledger trail matches (newest first)",
           reasons == [("create_character", -10, 0), ("generate", -2, 10),
                       ("generate", -2, 12), ("generate", -4, 14),
                       ("generate", -2, 18), ("create_character", -10, 20),
                       ("beta_grant", 30, 30)], str(reasons))
    s, raw, _ = call("GET", "/api/jobs")
    d = jbody(raw)
    jobs = d.get("jobs", [])
    expect("8 overview jobs == 4, all done with outputs",
           len(jobs) == 4 and all(j["status"] == "done" and
                                  j.get("output", {}).get("file_url")
                                  for j in jobs), f"n={len(jobs)} {jobs}")
    expect("8 overview 0 jobs in progress",
           not [j for j in jobs if j["status"] in ("queued", "running")], "")
    s, raw, _ = call("GET", "/api/outputs")
    d = jbody(raw)
    expect("8 overview outputs == 4", len(d.get("outputs", [])) == 4,
           f"n={len(d.get('outputs', []))}")
    s, raw, _ = call("GET", "/api/characters")
    d = jbody(raw)
    expect("8 overview 2 characters", len(d.get("characters", [])) == 2, str(d))
    # characters list is newest first: [0] = photo-less char 2, [1] = char 1
    expect("8 char 2 not anchored, char 1 anchor_ready",
           d["characters"][0].get("anchor_ready") is False and
           d["characters"][1].get("anchor_ready") is True, str(d))
    print("E2E_2D_ALL_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
