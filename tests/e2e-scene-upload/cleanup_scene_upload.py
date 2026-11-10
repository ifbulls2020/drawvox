#!/usr/bin/env python3
"""DrawVox scene-upload cleanup. Deletes ALL data for the two test accounts
(scene-upload-test@ / scene-upload-test2@), including scene_uploads rows and
their R2 objects. Only deletes R2 objects under the TEST users' own prefixes —
never touches Perez's objects. Keeps his auth_codes rows."""
import json
import os
import subprocess
import urllib.parse

ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"
BUCKET = "drawvox-assets"
CF = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
TEST_EMAILS = ["scene-upload-test@drawvox.dev", "scene-upload-test2@drawvox.dev"]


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


def r2_keys(prefix):
    listed = cf("GET", f"/accounts/{ACCT}/r2/buckets/{BUCKET}/objects?prefix={urllib.parse.quote(prefix, safe='')}&per_page=1000")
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
        stmts.append(("DELETE FROM auth_codes WHERE email = ?", [email]))
    for uid in uids:
        stmts.append(("DELETE FROM sessions WHERE user_id = ?", [uid]))
        stmts.append(("DELETE FROM credit_ledger WHERE user_id = ?", [uid]))
        stmts.append(("DELETE FROM reports WHERE reporter_user_id = ?", [uid]))
        stmts.append(("DELETE FROM outputs WHERE job_id IN (SELECT id FROM jobs WHERE user_id = ?)", [uid]))
        stmts.append(("DELETE FROM photos WHERE character_id IN (SELECT id FROM characters WHERE user_id = ?)", [uid]))
        stmts.append(("DELETE FROM scene_uploads WHERE user_id = ?", [uid]))
        stmts.append(("DELETE FROM jobs WHERE user_id = ?", [uid]))
        stmts.append(("DELETE FROM characters WHERE user_id = ?", [uid]))
        stmts.append(("DELETE FROM users WHERE id = ?", [uid]))
    for sql, params in stmts:
        d1(sql, params)
    print(f"D1 deletes ok ({len(stmts)} statements)")
    # R2: only the test users' own prefixes.
    for uid in uids:
        keys = r2_keys(f"users/{uid}/")
        print(f"R2 objects for {uid[:8]}: {len(keys)}")
        for key in keys:
            enc = urllib.parse.quote(key, safe="")
            cf("DELETE", f"/accounts/{ACCT}/r2/buckets/{BUCKET}/objects/{enc}")
            print("deleted R2:", key)
    checks = {
        "users": "SELECT COUNT(*) n FROM users",
        "sessions": "SELECT COUNT(*) n FROM sessions",
        "auth_codes": "SELECT COUNT(*) n FROM auth_codes",
        "scene_uploads": "SELECT COUNT(*) n FROM scene_uploads",
    }
    for name, sql in checks.items():
        print(name, d1_rows(sql)[0]["n"])
    print("CLEANUP_ALL_OK")


if __name__ == "__main__":
    main()
