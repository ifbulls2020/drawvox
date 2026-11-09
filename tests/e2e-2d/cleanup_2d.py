#!/usr/bin/env python3
"""DrawVox 2d cleanup. Deletes ALL test data, verifies baselines.
Keeps Perez's own 2 auth_codes rows (ifbulls2017@gmail.com). No secrets here.
Also removes any leftover daily-limit seed rows by recipe_version, in case
the harness died mid-run (they belong to the test user, deleted with it)."""
import json
import os
import subprocess
import sys
import urllib.parse

ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"
BUCKET = "drawvox-assets"
CF = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
TEST_EMAILS = ["e2e-2d@drawvox.dev", "e2e-2d-b@drawvox.dev"]


def cf(method, path, body=None):
    args = ["python3", CF, method, path]
    if body is not None:
        args.append(body if isinstance(body, str) else json.dumps(body))
    out = subprocess.run(args, capture_output=True, text=True, timeout=120)
    text = out.stdout
    d = json.loads(text[text.find("{"):])
    if not d.get("success"):
        raise RuntimeError(f"CF {method} {path} failed: {d}")
    return d


def d1(sql, params=None):
    return cf("POST", f"/accounts/{ACCT}/d1/database/{DB}/query",
              {"sql": sql, "params": params or []})["result"][0]


def d1_rows(sql, params=None):
    return d1(sql, params).get("results", [])


def r2_keys():
    listed = cf("GET", f"/accounts/{ACCT}/r2/buckets/{BUCKET}/objects?prefix=users%2F&per_page=1000")
    res = listed.get("result", [])
    objs = res if isinstance(res, list) else res.get("objects", [])
    return [o["key"] for o in objs]


def main():
    uids = [r["id"] for r in d1_rows(
        "SELECT id FROM users WHERE email IN (%s)" % ",".join("?" * len(TEST_EMAILS)),
        TEST_EMAILS)]
    print("test user ids:", uids)
    stmts = []
    for email in TEST_EMAILS:
        stmts.append({"sql": "DELETE FROM auth_codes WHERE email = ?", "params": [email]})
    for uid in uids:
        stmts.append({"sql": "DELETE FROM sessions WHERE user_id = ?", "params": [uid]})
        stmts.append({"sql": "DELETE FROM credit_ledger WHERE user_id = ?", "params": [uid]})
        stmts.append({"sql": "DELETE FROM outputs WHERE job_id IN (SELECT id FROM jobs WHERE user_id = ?)", "params": [uid]})
        stmts.append({"sql": "DELETE FROM photos WHERE character_id IN (SELECT id FROM characters WHERE user_id = ?)", "params": [uid]})
        stmts.append({"sql": "DELETE FROM jobs WHERE user_id = ?", "params": [uid]})
        stmts.append({"sql": "DELETE FROM characters WHERE user_id = ?", "params": [uid]})
        stmts.append({"sql": "DELETE FROM users WHERE id = ?", "params": [uid]})
    for st in stmts:
        d1(st["sql"], st["params"])
    print(f"D1 deletes ok ({len(stmts)} statements)")
    keys = r2_keys()
    print("R2 users/ objects:", len(keys))
    for key in keys:
        enc = urllib.parse.quote(key, safe="")
        cf("DELETE", f"/accounts/{ACCT}/r2/buckets/{BUCKET}/objects/{enc}")
        print("deleted R2:", key)
    checks = {
        "users": "SELECT COUNT(*) n FROM users",
        "sessions": "SELECT COUNT(*) n FROM sessions",
        "auth_codes": "SELECT COUNT(*) n FROM auth_codes",
        "credit_ledger": "SELECT COUNT(*) n FROM credit_ledger",
        "characters": "SELECT COUNT(*) n FROM characters",
        "photos": "SELECT COUNT(*) n FROM photos",
        "jobs": "SELECT COUNT(*) n FROM jobs",
        "outputs": "SELECT COUNT(*) n FROM outputs",
    }
    expected = {"users": 0, "sessions": 0, "auth_codes": 2, "credit_ledger": 0,
                "characters": 0, "photos": 0, "jobs": 0, "outputs": 0}
    ok = True
    for name, sql in checks.items():
        n = d1_rows(sql)[0]["n"]
        good = n == expected[name]
        ok = ok and good
        print(f"[{'OK ' if good else 'FAIL'}] baseline {name} = {n} (expect {expected[name]})")
    keys = r2_keys()
    good = len(keys) == 0
    ok = ok and good
    print(f"[{'OK ' if good else 'FAIL'}] baseline R2 users/ = {len(keys)} objects (expect 0)")
    print("CLEANUP_ALL_OK" if ok else "CLEANUP_MISMATCH")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
