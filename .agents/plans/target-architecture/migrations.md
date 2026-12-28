# Target architecture: one-time manual migrations

Per Decision #8 in `plan.md`, production code leaves no legacy code, backwards-compatibility shims, runtime schema migrations, or downgrade paths behind. Whenever a refactoring task changes an existing SQLite schema, preference key, or on-disk metadata layout that existing local data on this machine needs updated once before first launch, record the exact one-time migration step below.

## Database (`backend/data/app.db`)

- *(None required through Gate 2 — `file_changes` is a new table created automatically on startup.)*

## Dataset sidecars and files

- *(None required through Gate 2.)*
