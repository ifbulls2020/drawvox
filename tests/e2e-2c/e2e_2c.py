#!/usr/bin/env python3
"""DrawVox 2c live test: Overview + Create wired to the real API.
Verifies the DEPLOYED dashboard assets, then replicates exactly the requests
the dashboard page makes (catalog, balance, jobs, outputs, files) with a
fresh test account, submits a real one-stage job through the Create flow,
and checks the Overview data matches. No secrets in this script.
Same transport notes as the 2b harness: GETs retry; POSTs are never
blind-retried (reconciled via D1)."""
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
EMAIL = "e2e-2c@drawvox.dev"
CODE = "123456"
FRONT = os.path.expanduser("~/workspace/apimart-test/out_084_girl.png")
SIDE = os.path.expanduser("~/workspace/apimart-test/out_108_girl.png")
OUTDIR = os.path.expanduser("~/workspace")

COOKIE = ""


def call(method, path, body=None, headers=None, raw=None, content_type=None, base=None):
    url = (base or BASE) + path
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
    if COOKIE and (base or BASE) == BASE:
        hdrs["Cookie"] = COOKIE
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
    d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL", [email])
    code_hash = hashlib.sha256(f"{CODE}:{email}".encode()).hexdigest()
    now = int(time.time() * 1000)
    d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
       "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
       [str(uuid.uuid4()), email, code_hash, now, now + 10 * 60 * 1000])
    print(f"planted code for {email}")


def login(email):
    global COOKIE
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
    s, raw, _ = call("POST", path, body)
    return s, jbody(raw)


def post_expect_error(path, body, label):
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


def poll_job(job_id, timeout_min=12):
    deadline = time.time() + timeout_min * 60
    while time.time() < deadline:
        s, raw, _ = call("GET", f"/api/jobs/{job_id}")
        d = jbody(raw)
        job = d.get("job", {})
        print(f"poll {job_id[:8]} status={job.get('status')} stage={job.get('stage')} "
              f"error={job.get('error')}", flush=True)
        if job.get("status") in ("done", "failed"):
            return job
        time.sleep(30)
    raise SystemExit(f"FAILED: job {job_id} did not finish in {timeout_min} min")


def curl_get(path, base):
    """Fetch a static asset via curl (resilient to the flaky urllib path)."""
    for attempt in range(5):
        r = subprocess.run(
            ["curl", "-s", "-S", "-L", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-w", "\n%{http_code}",
             "-H", "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                   "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
             base + path],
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
    """Authenticated GET via curl (the catalog is big and urllib keeps
    hitting IncompleteRead on this flaky path). Returns (status, parsed)."""
    for attempt in range(5):
        r = subprocess.run(
            ["curl", "-s", "-S", "-L", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-w", "\n%{http_code}",
             "-H", f"Cookie: {COOKIE}",
             "-H", "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                   "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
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


def main():
    # ---- Phase 0: deployed dashboard assets are the new build ----
    s, js_raw = curl_get("/dashboard.js", SITE)
    js = js_raw.decode()
    expect("0 deployed dashboard.js 200", s == 200, f"status={s}")
    expect("0 dashboard.js calls live catalog", "/api/catalog" in js, "")
    expect("0 dashboard.js calls live balance", "/api/billing/balance" in js, "")
    expect("0 dashboard.js calls live jobs", "/api/jobs" in js, "")
    expect("0 dashboard.js calls live outputs", "/api/outputs" in js, "")
    expect("0 dashboard.js loads images via API file_url", "file_url" in js, "")
    expect("0 dashboard.js reads stage_count", "stage_count" in js, "")
    expect("0 dashboard.js has no mock style ids", "s092" not in js and "s108" not in js, "")
    expect("0 dashboard.js has no mock pose names", "Front stand" not in js and "Hands in pockets" not in js, "")
    expect("0 dashboard.js has no mock OUTPUTS", "const OUTPUTS" not in js, "")
    s, html_raw = curl_get("/dashboard.html", SITE)
    html = html_raw.decode()
    expect("0 deployed dashboard.html 200", s == 200, f"status={s}")
    for el in ("statBalance", "statChars", "statImages", "statJobs", "creditsPill",
               "activeJobBody", "createMsg", "liveBadge"):
        expect(f"0 dashboard.html has #{el}", f'id="{el}"' in html, "")
    expect("0 overview stats not hardcoded 120/2/18/1",
           '<div class="stat-num">120</div>' not in html and '<div class="stat-num">18</div>' not in html, "")

    # ---- Phase 1: fresh user + character (same as the page's Characters flow) ----
    # Re-runs resume: if the run-1 character already exists (front+side),
    # reuse it instead of creating a second one.
    uid = login(EMAIL)
    print("1 uid:", uid)
    s, raw, _ = call("GET", "/api/characters")
    d = jbody(raw)
    existing = next((c for c in d.get("characters", []) if c["name"] == "E2E 2c"
                     and c.get("slots", {}).get("front") and c.get("slots", {}).get("side")), None)
    if existing:
        char_id = existing["id"]
        print("1 resuming with existing character:", char_id)
        s, raw, _ = call("GET", "/api/billing/balance")
        d = jbody(raw)
        expect("1 balance 20 on resume", s == 200 and d.get("balance") == 20, str(d))
    else:
        s, raw, _ = call("GET", "/api/billing/balance")
        d = jbody(raw)
        expect("1 balance 30 after register (beta grant)", s == 200 and d.get("balance") == 30, str(d))
        s, d = post_or_reconcile(
            "/api/characters", {"name": "E2E 2c"}, "characters",
            "SELECT id FROM characters WHERE user_id = ? AND name = 'E2E 2c' ORDER BY created_at DESC LIMIT 1",
            [uid], "1 create character")
        expect("1 create character 201", s == 201, f"status={s} {d}")
        expect("1 balance 20 after character", d.get("balance") == 20, str(d))
        char_id = d["character"]["id"]
        for slot, path in (("front", FRONT), ("side", SIDE)):
            data, ctype = multipart(path, extra={"slot": slot})
            for attempt in range(3):
                try:
                    s, raw, _ = call("POST", f"/api/characters/{char_id}/photos", raw=data, content_type=ctype)
                    break
                except Exception as e:
                    print(f"1 upload {slot} transport error, retrying: {e}", flush=True)
                    time.sleep(5)
            expect(f"1 upload {slot} 201", s == 201, f"status={s} {jbody(raw)}")

    # ---- Phase 2: Create flow — exactly the requests the page makes ----
    # (catalog via curl: urllib keeps hitting IncompleteRead on this path)
    s, cat = curl_api_get("/api/catalog")
    expect("2 catalog 200", s == 200, f"status={s}")
    styles = cat.get("styles", [])
    expect("2 catalog has 10 styles", len(styles) == 10, f"n={len(styles)}")
    expect("2 all styles carry stage_count", all(isinstance(x.get("stage_count"), int) for x in styles), "")
    expect("2 no style carries legacy 'stages' field",
           all("stages" not in x for x in styles), "")
    expect("2 FD-010 is one-stage, FD-026 two-stage",
           next(x for x in styles if x["id"] == "FD-010")["stage_count"] == 1 and
           next(x for x in styles if x["id"] == "FD-026")["stage_count"] == 2, "")
    expect("2 styles have refImage urls",
           all(x.get("refImage", "").startswith("https://") for x in styles), "")
    groups = cat.get("pose_groups", {})
    n_poses = sum(len(v) for v in groups.values())
    expect("2 catalog has 20 poses in 5 groups",
           len(groups) == 5 and n_poses == 20, f"groups={list(groups)} n={n_poses}")
    expect("2 poses have image urls",
           all(p.get("image", "").startswith("https://") for v in groups.values() for p in v), "")
    expect("2 catalog has 2 outfit defaults + 12 slots",
           len(cat.get("outfit_defaults", [])) == 2 and len(cat.get("outfit_slots", [])) == 12, "")
    # cost preview math the page shows: one-stage standard = 2
    s, raw, _ = call("GET", "/api/billing/balance")
    d = jbody(raw)
    expect("2 balance 20 before job", d.get("balance") == 20, str(d))
    # invalid pose id (page only ever sends catalog ids) -> 400
    s, d = post_expect_error("/api/jobs", {
        "character_id": char_id, "style_id": "FD-010", "pose_id": "NOPE",
        "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
    }, "2 invalid pose")
    expect("2 invalid_pose -> 400", s == 400 and d.get("error") == "invalid_pose",
           f"status={s} {d}")
    # the exact body the Create page sends for FD-010 + P002, standard, bust
    now_ms = int(time.time() * 1000)
    s, d = post_or_reconcile(
        "/api/jobs", {
            "character_id": char_id, "style_id": "FD-010", "pose_id": "P002",
            "outfit_id": "own-clothes", "tier": "standard", "framing": "upper",
        }, "jobs",
        "SELECT id FROM jobs WHERE user_id = ? AND style_id = 'FD-010' AND created_at > ? ORDER BY created_at DESC LIMIT 1",
        [uid, now_ms - 180000], "2 job create")
    expect("2 job create 201 (Create submit)", s == 201, f"status={s} {d}")
    expect("2 job cost 2 (one-stage standard)", d["job"]["points_cost"] == 2, str(d))
    expect("2 balance 18 after job", d.get("balance") == 18, str(d))
    job_id = d["job"]["id"]

    # ---- Phase 3: job completes; outputs + file download (Overview's data) ----
    job = poll_job(job_id)
    expect("3 job done", job["status"] == "done", str(job))
    print(f"3 job created->finished: {(job['finished_at'] - job['created_at']) / 1000:.0f}s")
    s, raw, _ = call("GET", "/api/outputs")
    d = jbody(raw)
    expect("3 outputs == 1", s == 200 and len(d.get("outputs", [])) == 1, f"status={s} {d}")
    out = d["outputs"][0]
    expect("3 output belongs to the job", out["job_id"] == job_id, str(out))
    size = curl_download(f"/api/files/{out['r2_key']}", f"{OUTDIR}/e2e_2c_job.png")
    expect("3 files download 200 PNG", size > 10000, f"bytes={size}")
    print(f"3 downloaded output: {size} bytes")

    # ---- Phase 4: Overview data — exactly what renderOverview() reads ----
    s, raw, _ = call("GET", "/api/billing/balance")
    d = jbody(raw)
    expect("4 overview balance 18", d.get("balance") == 18, str(d))
    s, raw, _ = call("GET", "/api/jobs")
    d = jbody(raw)
    jobs = d.get("jobs", [])
    expect("4 overview jobs == 1", len(jobs) == 1, f"n={len(jobs)}")
    expect("4 overview job done with output",
           jobs[0]["status"] == "done" and jobs[0].get("output", {}).get("file_url"), str(jobs[0]))
    expect("4 overview 0 jobs in progress",
           not [j for j in jobs if j["status"] in ("queued", "running")], "")
    s, raw, _ = call("GET", "/api/characters")
    d = jbody(raw)
    expect("4 overview 1 character", len(d.get("characters", [])) == 1, str(d))
    print("E2E_2C_ALL_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
