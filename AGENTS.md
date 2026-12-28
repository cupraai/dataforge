# Agent instructions

## Working approach

- Complete the requested outcome with focused edits; scale planning and investigation to the task.
- Stay within the DataForge repository root unless the user explicitly mentions another folder.
- Inspect the existing diff and preserve user changes. Report unrelated defects without fixing them.
- Never stage Git changes yourself (except when asked to run the `bump-version` skill).
- Reuse findings and passing checks unless changes or new evidence warrant rechecking. Keep updates and the final reply concise: outcome, verification, and unresolved issues.

## Engineering

- Aim for the most elegant and robust solution (maintenance, runtime, dependencies, review burden).
- When fixing bugs, first write a unit test that reproduces the bug, then fix it; no full regression is needed.
- Comment only non-obvious contracts or rationale; drop obsolete comments in touched code. `scripts/check_comments.py` limits comment and docstring lines to 100 characters.
- Use neutral fixtures and examples. Never add personal data, machine-specific paths, private project/dataset names, or secrets to source.
- Never hand-edit `TODO.md` or generated files. Package `wire.py` modules under `backend/dataforge/` own wire models and package `constants.py` modules own shared values, collected by `backend/dataforge/app/contract.py`. Regenerate frontend API/parity files with `scripts/generate_types.py` (or `scripts/run_checks.py`), and Python lock files from their `.in` files with `scripts/lock_requirements.py`.
- Add one `## Unreleased` entry in `CHANGELOG.md` (`### Added`, `### Changed`, `### Fixed`, or `### Removed`) for notable user-facing changes or critical bug fixes. Describe the user effect, not the implementation; skip refactors, tests, tooling, and minor fixes. Never edit released sections.
- Import directly instead of adding re-export barrels (`__init__.py` files stay empty). `scripts/check_layers.py` enforces downward-only layer dependencies, zero import cycles, and FastAPI isolation inside `app` with zero baseline exceptions; see "Architecture" in `docs/development.md`.
- Keep backend stateful services on `AppContext` (`backend/dataforge/app/context.py`) rather than module-level globals, locks, or `ContextVar`s (only the four pure path+mtime memo caches in `docs/development.md` stay at module level). Route file writes through `Changes` (`assets/changes.py`), sidecar rules through `CompanionRegistry`, gallery fields through `FacetRegistry`, and operations through `Operation` / `OperationUi`.
- Use `@/shared/lib/classNames` for conditional classes.
- Format names: lowercase wire values (`"yaml"`), dotted lowercase suffixes (`".txt"`), uppercase user-facing formats (`YAML`). Keep displayed filename suffixes dotted lowercase. On the frontend, use `CAPTION_SIDECAR_EXTENSION_LIST` (`@/entities/caption/captionSidecar`) to list caption sidecars.
- Route launcher and installer output through `scripts/console.ps1` / `scripts/console.sh`; see "Script output" in `docs/development.md`.
- Use `...` for UI labels, messages, logs, and console output; reserve `…` for truncated text. Preserve syntax such as spreads and `tuple[str, ...]`.

## Verification

- Run Python commands from the repository root with `backend/.venv/Scripts/python` (Windows) or `backend/.venv/bin/python` (Linux/macOS).
- Before finishing code changes, run `scripts/run_checks.py --fix` with `--scope backend` or `--scope frontend` when isolated; omit `--scope` for shared tooling or cross-stack changes. `--scope frontend` still uses the backend venv to regenerate files. Because `--fix` exits non-zero whenever it modifies files, review fixer changes and rerun.
- `--lint-only` skips tests while keeping type checks (for non-runtime changes). Documentation-only changes need only a content/diff review.
- For UI changes, inspect the affected UI and cover behavioral changes with component tests. `frontend/e2e/` holds a single smoke test (UI, backend, test database, stand-in vision model), run only with `--e2e`; use it for changes to startup, routing, the API client, or frontend-backend reachability (see `docs/development.md` for setup).
- Fix failures caused by the task; report unrelated failures, blockers, and verification limits without weakening checks. Inspect the final diff before finishing.

## Task skills

- Skills in `.agents/skills/` provide task-specific context; let native discovery select relevant ones as guidance, not mandatory pipelines.
- Entry points in `.claude/skills/` link to the same sources. Paths in shared skill bodies are relative to the repository root unless stated otherwise.
