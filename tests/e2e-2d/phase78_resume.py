#!/usr/bin/env python3
"""2d Phase 7 (corrected) + Phase 8 resume (standalone).

The main e2e_2d.py run stopped at Phase 7 on its own wrong expectation:
it asked for /api/files/users/nope/output.png and expected 404, but the
Worker correctly returns 403 for any key outside the caller's own
users/<uid>/ prefix (getFile checks the prefix before R2, leaking no
existence info); 404 is only for a missing object under the OWN prefix.
This script resumes from that point with the corrected checks, then runs
the Phase 8 Overview checks (ledger reason is "create_character", also
corrected in e2e_2d.py). Run after e2e_2d.py exits, before cleanup_2d.py."""
import hashlib
import json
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
EMAIL_A = "e2e-2d@drawvox.dev"
EMAIL_B = "e2e-2d-b@drawvox.dev"
CODE = "123456"
UID_A = "8e76af44-15bf-4127-a910-a3b81904c135"
JOB2 = "6ea1a300-27f7-4fb1-b15e-078272d5460f"
OUT2_KEY = f"users/{UID_A}/outputs/{JOB2}.png"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")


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
    d = json.loads(out.stdout[out.stdout.find("{"):])
    if not d.get("success"):
        raise RuntimeError(f"D1 failed: {sql[:120]} -> {d}")
    return d["result"][0]


def login(email):
    """Plant a code, verify, return (uid, cookie) — raw request so we
    capture Set-Cookie. Re-plants the code on every attempt: a dropped
    response may mean the server already consumed the code, so retrying
    the same code would 400."""
    for attempt in range(3):
        d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL",
           [email])
        code_hash = hashlib.sha256(f"{CODE}:{email}".encode()).hexdigest()
        now = int(time.time() * 1000)
        d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
           "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
           [str(uuid.uuid4()), email, code_hash, now, now + 10 * 60 * 1000])
        req = urllib.request.Request(
            BASE + "/api/auth/verify",
            data=json.dumps({"email": email, "code": CODE}).encode(),
            method="POST",
            headers={"Content-Type": "application/json", "User-Agent": UA})
        try:
            with urllib.request.build_opener().open(req, timeout=120) as resp:
                cookie = resp.headers.get("Set-Cookie", "").split(";")[0]
                d = json.loads(resp.read() or b"{}")
                expect(f"login {email} 200", resp.status == 200, str(d))
                expect("session cookie set", cookie.startswith("dv_session="))
                return d["user"]["id"], cookie
        except urllib.error.HTTPError as e:
            print(f"verify {email} HTTPError {e.code} (attempt {attempt + 1})",
                  flush=True)
            time.sleep(5)
        except Exception as e:
            print(f"verify {email} transport attempt {attempt + 1}: {e}",
                  flush=True)
            time.sleep(5)
    raise SystemExit(f"FAILED: login {email}")


def call(method, path, cookie, body=None):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    hdrs = {"User-Agent": UA}
    if data is not None:
        hdrs["Content-Type"] = "application/json"
    if cookie:
        hdrs["Cookie"] = cookie
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    for attempt in range(3):
        try:
            with urllib.request.build_opener().open(req, timeout=120) as resp:
                raw = resp.read()
                try:
                    return resp.status, json.loads(raw or b"{}")
                except Exception:
                    return resp.status, {"_raw": raw[:200]}
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")
        except Exception as e:
            print(f"transport {method} {path} attempt {attempt + 1}: {type(e).__name__}",
                  flush=True)
            time.sleep(5)
    raise SystemExit(f"FAILED: transport {method} {path}")


def main():
    uid_a, cookie_a = login(EMAIL_A)
    expect("7 resume login A same uid", uid_a == UID_A, f"{uid_a} vs {UID_A}")

    # ---- Phase 7 (corrected): file-access negatives ----
    s, d = call("GET", "/api/files/users/nope/output.png", cookie_a)
    expect("7 foreign-prefix file -> 403 forbidden (no existence leak)",
           s == 403 and d.get("error") == "forbidden", f"status={s} {d}")
    s, d = call("GET", f"/api/files/users/{UID_A}/outputs/does-not-exist.png",
                cookie_a)
    expect("7 own-prefix missing file -> 404",
           s == 404 and d.get("error") == "not_found", f"status={s} {d}")
    uid_b, cookie_b = login(EMAIL_B)
    print("7 uid B:", uid_b)
    s, d = call("GET", f"/api/files/{OUT2_KEY}", cookie_b)
    expect("7 cross-user file -> 403 forbidden",
           s == 403 and d.get("error") == "forbidden", f"status={s} {d}")
    s, d = call("GET", f"/api/jobs/{JOB2}", cookie_b)
    expect("7 cross-user job -> 404 (no existence leak)",
           s == 404, f"status={s} {d}")

    # ---- Phase 8: Overview data — joint regression, final state ----
    uid_a2, cookie_a = login(EMAIL_A)
    expect("8 re-login A same uid", uid_a2 == UID_A, f"{uid_a2} vs {UID_A}")
    s, d = call("GET", "/api/billing/balance", cookie_a)
    expect("8 overview balance 0", d.get("balance") == 0, f"bal={d.get('balance')}")
    reasons = [(r["reason"], r["delta"], r["balance_after"])
               for r in d.get("ledger", [])]
    print("8 ledger (newest first):", reasons)
    expect("8 ledger trail matches (newest first)",
           reasons == [("create_character", -10, 0), ("generate", -2, 10),
                       ("generate", -2, 12), ("generate", -4, 14),
                       ("generate", -2, 18), ("create_character", -10, 20),
                       ("beta_grant", 30, 30)], str(reasons))
    s, d = call("GET", "/api/jobs", cookie_a)
    jobs = d.get("jobs", [])
    expect("8 overview jobs == 4, all done with outputs",
           len(jobs) == 4 and all(j["status"] == "done" and
                                  j.get("output", {}).get("file_url")
                                  for j in jobs), f"n={len(jobs)}")
    expect("8 overview 0 jobs in progress",
           not [j for j in jobs if j["status"] in ("queued", "running")], "")
    s, d = call("GET", "/api/outputs", cookie_a)
    expect("8 overview outputs == 4", len(d.get("outputs", [])) == 4,
           f"n={len(d.get('outputs', []))}")
    s, d = call("GET", "/api/characters", cookie_a)
    expect("8 overview 2 characters", len(d.get("characters", [])) == 2, str(d))
    # characters list is newest first: [0] = photo-less char 2, [1] = char 1
    expect("8 char 2 not anchored, char 1 anchor_ready",
           d["characters"][0].get("anchor_ready") is False and
           d["characters"][1].get("anchor_ready") is True, str(d))
    print("PHASE78_RESUME_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
