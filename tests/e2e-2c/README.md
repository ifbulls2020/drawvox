# Phase 2 2c live-test harness (2026-11-09)

Verifies the DEPLOYED dashboard (drawvox.com) Overview + Create wiring
against the live API. No secrets in these scripts.

- `e2e_2c.py` — Phase 0 deployed-asset check (dashboard.js/html are the new
  build, live endpoints referenced, `stage_count` used, no mock data);
  Phase 1 fresh test user + character + photos; Phase 2 Create flow —
  catalog shape (10 styles / 20 poses / 2 defaults + 12 slots), cost preview
  math, and the exact POST /api/jobs body the page sends; Phase 3 job runs
  to done and the output downloads via /api/files; Phase 4 Overview data —
  the exact calls renderOverview() makes, values match what the page shows.
- `cleanup_2c.py` — deletes the 2c test user/rows and every R2 object under
  `users/`, verifies baselines (users/sessions/ledger/characters/photos/jobs/
  outputs 0, R2 users/ 0, auth_codes 2 = Perez's own rows, kept).

Same transport notes as the 2b harness: GETs retry; POSTs are never
blind-retried (reconciled via D1); large downloads use curl.
