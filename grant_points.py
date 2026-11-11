#!/usr/bin/env python3
"""Grant DrawVox points to a user, via a direct D1 credit_ledger insert.
There is no admin grant endpoint in the Worker (only /api/admin/reports),
so this is the established path: same ledger shape as the beta grant.
Usage: grant_points.py <user_id> <points>
Auth goes through cf.py's surrogate credential (token never in-process).
Idempotent-ish guard: refuses to insert if the latest row is already an
identical admin_grant within the last hour.
"""
import sys
import time
import uuid

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.cloudflare/bin")
from cf import request

ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"


def d1(sql):
    st, r = request("POST", f"/accounts/{ACCT}/d1/database/{DB}/query", {"sql": sql})
    if st != 200 or not r.get("success"):
        raise SystemExit(f"D1 query failed HTTP {st}: {str(r.get('errors') or r)[:300]}")
    res = (r.get("result") or [{}])[0]
    if not res.get("success"):
        raise SystemExit(f"D1 statement failed: {str(res.get('error'))[:300]}")
    return res.get("results") or []


def main():
    user_id, points = sys.argv[1], int(sys.argv[2])
    assert points > 0

    users = d1(f"SELECT id, email FROM users WHERE id = '{user_id}'")
    assert len(users) == 1, f"user not found: {user_id}"
    print("user:", users[0]["email"], users[0]["id"])

    rows = d1(
        f"SELECT id, delta, reason, balance_after, created_at FROM credit_ledger "
        f"WHERE user_id = '{user_id}' ORDER BY created_at DESC, rowid DESC LIMIT 1"
    )
    current = rows[0]["balance_after"] if rows else 0
    print("current balance:", current, "| latest row:", rows[0] if rows else None)

    now = int(time.time() * 1000)
    if rows and rows[0]["reason"] == "admin_grant" and rows[0]["delta"] == points \
            and now - rows[0]["created_at"] < 3600_000:
        print("RESULT: ALREADY_GRANTED (same admin_grant within the last hour)")
        return

    gid = str(uuid.uuid4())
    d1(
        "INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at) "
        f"VALUES ('{gid}', '{user_id}', {points}, 'admin_grant', NULL, NULL, {current + points}, {now})"
    )
    after = d1(
        f"SELECT balance_after FROM credit_ledger WHERE user_id = '{user_id}' "
        f"ORDER BY created_at DESC, rowid DESC LIMIT 1"
    )
    new_balance = after[0]["balance_after"]
    assert new_balance == current + points, f"verify failed: {new_balance} != {current + points}"
    print(f"RESULT: GRANTED {points} -> balance {current} -> {new_balance} (ledger row {gid})")


if __name__ == "__main__":
    main()
