# Phase 2 2b closeout live-test harness (2026-11-09, all passed)

Verifies the deployed Worker end to end against the live API. No secrets in
these scripts (APIMart/Cloudflare credentials stay in Muse's vault and the
Worker's own secrets; test logins plant their own codes via D1).

- `e2e_2b_closeout.py` — Phase A request-code probe, Phase B retained-user
  jobs, Phase C fresh-user full flow + negative cases (429/400/402/403/404).
  The daily-limit case lives separately because the D1 /query endpoint
  rejects bare JSON arrays and caps bound variables (~100/query).
- `daily_limit_test.py` — seeds 48 failed jobs (one multi-VALUES INSERT with
  inline literals) so the fresh user hits 50 jobs/day, expects 429
  `daily_limit`, then deletes the seed rows.
- `cleanup_2b.py` — deletes all test users/rows and every R2 object under
  `users/`, verifies baselines (users/sessions/ledger/characters/photos/jobs/
  outputs 0, R2 users/ 0, auth_codes 2 = Perez's own rows, kept).

Notes: the VM->api.drawvox.com path drops connections often, usually after
the server already processed the request, so GETs retry, POSTs are never
blind-retried (reconciled via D1), and large downloads use curl. /tmp is
wiped on VM restarts — keep these scripts here, not in /tmp.
