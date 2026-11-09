#!/usr/bin/env python3
"""DrawVox 2b closeout: daily-limit negative case (standalone).
Seeds 48 failed jobs for the fresh closeout user via ONE multi-VALUES
INSERT (the D1 /query endpoint rejects a bare JSON array for batch),
then POST /api/jobs must 429 daily_limit. Cleans up the seed rows and
prints the final balance."""
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

import datetime
BASE = "https://api.drawvox.com"
ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"
CF = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
EMAIL = "e2e-2b-closeout@drawvox.dev"
CODE = "123456"
CHAR_ID = "4647030e-73fd-4523-9e26-f09261a973bd"
FUID = "8dd69fc9-29db-462f-b95f-84fc2b4ff3eb"
COOKIE = ""


def call(method, path, body=None):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    hdrs = {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    }
    if COOKIE:
        hdrs["Cookie"] = COOKIE
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    attempts = 3 if method == "GET" else 1
    last = None
    for attempt in range(attempts):
        try:
            with urllib.request.build_opener().open(req, timeout=120) as resp:
                return resp.status, json.loads(resp.read() or b"{}"), resp.headers
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}"), e.headers
        except Exception as e:
            last = e
            print(f"transport {method} {path} attempt {attempt + 1}: {type(e).__name__}", flush=True)
            time.sleep(5)
    raise last


def d1(sql, params=None):
    body = json.dumps({"sql": sql, "params": params or []})
    out = subprocess.run(
        ["python3", CF, "POST",
         f"/accounts/{ACCT}/d1/database/{DB}/query", body],
        capture_output=True, text=True, timeout=180)
    d = json.loads(out.stdout[out.stdout.find("{"):])
    if not d.get("success"):
        raise RuntimeError(f"D1 failed: {sql[:100]} -> {d}")
    return d["result"][0]


def expect(name, cond, detail=""):
    print(f"[{'OK ' if cond else 'FAIL'}] {name} {detail}", flush=True)
    if not cond:
        raise SystemExit(f"FAILED: {name} {detail}")


def main():
    global COOKIE
    # login fresh user (plant code, verify, capture cookie)
    d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL", [EMAIL])
    code_hash = hashlib.sha256(f"{CODE}:{EMAIL}".encode()).hexdigest()
    now = int(time.time() * 1000)
    d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
       "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
       [str(uuid.uuid4()), EMAIL, code_hash, now, now + 10 * 60 * 1000])
    for attempt in range(3):
        try:
            s, d, hdrs = call("POST", "/api/auth/verify", {"email": EMAIL, "code": CODE})
            break
        except Exception as e:
            print(f"verify transport error, re-planting: {e}", flush=True)
            d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL", [EMAIL])
            d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
               "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
               [str(uuid.uuid4()), EMAIL, code_hash, now, now + 10 * 60 * 1000])
    expect("login fresh user 200", s == 200, f"status={s} {d}")
    expect("fresh uid matches", d["user"]["id"] == FUID, d["user"]["id"])
    COOKIE = hdrs.get("Set-Cookie", "").split(";")[0]
    expect("session cookie set", COOKIE.startswith("dv_session="))

    # seed 48 failed jobs today (2 real jobs exist already -> 50 total).
    # Inline literals: D1 caps bound variables (~100/query), 48 rows x 5
    # params would exceed it. All values are fixed constants, no injection.
    tuples = ", ".join(
        f"('daily-test-{i:02d}', '{FUID}', '{CHAR_ID}', 'FD-010', NULL, NULL, "
        f"'standard', 'upper', 1, 'failed', 2, 'daily-limit-test', {now}, {now})"
        for i in range(48))
    res = d1(
        "INSERT INTO jobs (id, user_id, character_id, style_id, pose_id, outfit_id, "
        "tier, framing, stage_count, status, points_cost, recipe_version, created_at, "
        f"updated_at) VALUES {tuples}")
    expect("daily-limit seed 48 rows", res.get("meta", {}).get("changes") == 48,
           str(res.get("meta")))
    day_start = int(datetime.datetime.now(datetime.timezone.utc)
                    .replace(hour=0, minute=0, second=0, microsecond=0)
                    .timestamp() * 1000)
    rows = d1("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND created_at >= ?",
              [FUID, day_start])
    print("jobs today for fresh user (expect 50):", rows["results"][0]["n"])
    expect("50 jobs today", rows["results"][0]["n"] == 50, str(rows["results"]))

    # the POST must fail daily_limit (balance 4 >= 2, no active jobs, so the
    # daily check is the one that fires); safe to retry on transport drops
    s = d = None
    for attempt in range(3):
        try:
            s, d, _ = call("POST", "/api/jobs", {
                "character_id": CHAR_ID, "style_id": "FD-010", "tier": "standard",
            })
            break
        except Exception as e:
            print(f"daily-limit POST transport error, retrying: {e}", flush=True)
            time.sleep(5)
    expect("daily limit -> 429 daily_limit", s == 429 and d.get("error") == "daily_limit",
           f"status={s} {d}")

    d1("DELETE FROM jobs WHERE recipe_version = 'daily-limit-test'")
    print("daily-limit seed rows deleted")
    s, d, _ = call("GET", "/api/billing/balance")
    print("C final balance:", d.get("balance"))
    print("DAILY_LIMIT_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
