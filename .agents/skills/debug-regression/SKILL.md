---
name: debug-regression
description: Diagnose and fix reproducible bugs or failing tests in this repository. Use for regressions, crashes, incorrect results, and intermittent failures.
---

# Debug a regression

Start with the failing input, action, and expected result. Follow the affected path from a
frontend feature through its API client to the backend route or worker as needed. Use the
observed failure to choose which layer to inspect.

## Repository-specific reproduction

- Backend tests are colocated `unittest` modules (`test_*.py`) under `backend/dataforge/`,
  `backend/script_tests/`, and `backend/`, not a pytest suite in `backend/tests/`. The
  runner at `scripts/run_tests.py` calls `testing_fixtures.isolate_test_database()` before
  discovery. Prefer `testing_fixtures.create_test_context()` / `create_test_app()` for
  isolated `AppContext` tests (with `InlineComputePool` and a fresh SQLite DB).
- File-mutating regressions and interrupted-write bugs go through `assets/changes.py`
  (`file_changes` journal) and are covered by `backend/test_crash_recovery.py`.
- Frontend unit and component tests are colocated as `*.test.ts` and `*.test.tsx`.
  `frontend/e2e/` holds only the smoke test: reproduce a browser regression in a component test
  that sets what jsdom lacks, and record what it cannot show.
- If the frontend cannot import generated API modules, check generation and the backend
  environment before treating that setup failure as the reported bug.
- For model-server, ComfyUI, or training failures, reuse existing test doubles and neutral
  temporary fixtures. The E2E backend deliberately refuses real external-service requests.

Use a regression test that distinguishes the reported failure from correct behavior.
For timing-sensitive failures, record the triggering sequence and check stale responses,
cancellation, or worker recovery only when the evidence points there.

After the fix, verify the original reproduction and relevant boundary cases. Follow
`AGENTS.md` for final checks and report any part of the reproduction that remains unverified.
