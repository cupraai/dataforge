# Target architecture: one-time manual migrations

Per Decision #8 in `plan.md`, production code leaves no legacy code, backwards-compatibility shims, runtime schema migrations, or downgrade paths behind. Whenever a refactoring task changes an existing SQLite schema, preference key, or on-disk metadata layout that existing local data on this machine needs updated once before first launch, record the exact one-time migration step below.

## Database (`backend/data/app.db`)

- **T3.9-prep (`jobs` verdict columns)**: `jobs` now persists `Verdict.warning` and `Verdict.lets_next_start` directly instead of recomputing them only in memory. Run once against an existing `backend/data/app.db` before first launch:

  ```sql
  ALTER TABLE jobs ADD COLUMN warning TEXT;
  ALTER TABLE jobs ADD COLUMN lets_next_start INTEGER NOT NULL DEFAULT 1;
  UPDATE jobs SET lets_next_start = 0 WHERE status != 'completed';
  ```

- *(Note: the new `file_changes` journal table is created automatically via `CREATE TABLE IF NOT EXISTS` on first launch; no manual step is required for it.)*

## Dataset sidecars and files

- *(None required across Waves 0–5.)*
