# Phase 2 step 2d live-test harness (2026-11-09)

Joint test of the whole generation chain, per design §8 2d:
two-stage styles fully through + concurrency/daily limits + regression
over 2a (characters/photos/catalog/balance), 2b (jobs/Cron/outputs/files)
and 2c (Overview/Create wiring).

- `e2e_2d.py` — fresh test user A runs the full chain (register 30 →
  character 10 → one-stage job 2 → two-stage FD-026 job 4 → concurrency
  2× one-stage → daily-limit boundary → drain to 0 → 400/402 negatives),
  test user B proves cross-user isolation (403/404), plus a 401 case and
  the final Overview data check. Prints `E2E_2D_ALL_OK` on a clean pass.
- `phase78_resume.py` — resumes Phases 7+8 if the main run stops there
  (it did once, on two wrong expectations in the first version — see
  below). Idempotent; prints `PHASE78_RESUME_OK`.
- `cleanup_2d.py` — deletes all test data, verifies baselines (users 0,
  sessions 0, auth_codes 2 = Perez's own rows, everything else 0,
  R2 `users/` 0 objects). Prints `CLEANUP_ALL_OK`.

Daily-limit method (honest, same as 2b): a full 50-real-job burn would
cost ~50 APIMart generations and 100 points the beta grant cannot cover,
so the harness first verifies the D1 counter really counts the 4 real
jobs, seeds 46 failed jobs to reach 50, expects 429 `daily_limit` on the
next POST, then deletes the seed rows and verifies the count is back to
4. The enforcement path is genuinely exercised; only the history rows
are seeded.

HD 2k tier: NOT in design §8 2d acceptance ("两段型风格出图；超限请求
被正确拒绝"), so it stays docs-only; this harness does not test it.

Two wrong expectations found and fixed during the 2026-11-09 run (the
product was right both times; the harness was wrong):
- The ledger reason for character creation is `create_character`, not
  `character`.
- `/api/files` returns 403 for a key outside the caller's own
  `users/<uid>/` prefix (prefix checked before R2, leaks no existence
  info); 404 is only for a missing object under the OWN prefix.
- Bonus lesson, also fixed in the resume script: a dropped verify
  response may mean the server already consumed the code, so re-plant a
  fresh code on every login retry instead of retrying the same code
  (it 400s).

Run record (2026-11-09, test user e2e-2d@drawvox.dev): one-stage FD-010
done in 88s (output 1,147,294 bytes); two-stage FD-026 done in 233s with
the full transition chain queued/1 → running/1 → queued/2 → running/2 →
done/2, anchor stored (anchor.png in R2, anchor_ready true), output
1,067,701 bytes; concurrency 3rd job → 429 too_many_jobs (limit 2, no
charge); daily limit 51st job → 429 daily_limit (limit 50; counter
verified counting the 4 real jobs, 46 seeded failed rows, seeds deleted
after); negatives 400 character_incomplete / 402 insufficient_points /
400 invalid_style / 401 unauthorized / 403 cross-user file / 404
cross-user job + own-prefix missing file; Overview final state balance 0
with the exact 7-row ledger trail, 4 jobs all done with outputs,
4 outputs, 2 characters. Cleanup CLEANUP_ALL_OK (7 R2 objects removed,
baselines 0 except auth_codes 2 = Perez's own rows).

Transport notes (from 2b/2c): the VM→api.drawvox.com path drops
connections often; GETs retry, POSTs are never blind-retried (reconciled
via D1), large downloads and the big catalog use curl. Keep these scripts
here, not in /tmp (VM restarts wipe /tmp).
