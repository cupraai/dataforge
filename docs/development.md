# Development

[Documentation](README.md)

For running the app, see [Getting started](getting-started.md). Contributor and agent rules are in [AGENTS.md](../AGENTS.md).

- [Stack](#stack)
- [Run with hot reload](#run-with-hot-reload)
  - [Development variables](#development-variables)
- [Project layout](#project-layout)
- [Architecture](#architecture)
  - [Backend layers and contracts](#backend-layers-and-contracts) · [Frontend layers and contracts](#frontend-layers-and-contracts)
- [Extension guides](#extension-guides)
  - [Adding an operation](#adding-an-operation) · [Adding a companion file](#adding-a-companion-file) · [Adding a facet](#adding-a-facet) · [Adding an external trainer](#adding-an-external-trainer)
- [Generated code](#generated-code)
- [Commands](#commands)
  - [Checks](#checks) · [Other commands](#other-commands) · [CI and end-to-end tests](#ci-and-end-to-end-tests)
- [Agent workflows](#agent-workflows)
- [Reviewing documentation](#reviewing-documentation)
- [Versioning](#versioning)
- [Script output](#script-output)
- [Testing Unix launcher changes](#testing-unix-launcher-changes)

## Stack

- **Backend.** Python 3.14.x, FastAPI, SQLite, Pillow, FFmpeg, and the OpenAI client.
- **Frontend.** React 19, TypeScript 7, Vite+, SCSS, TanStack Query for server data, Zustand for UI stores, and TanStack Router for navigation.
- **Integrations.** OpenAI-compatible model servers, ComfyUI, AI-Toolkit, and Fizgig; see [Vision models](integrations/vision-models.md), [ComfyUI](integrations/comfyui.md), [AI-Toolkit](integrations/ai-toolkit.md), and [Fizgig](integrations/fizgig.md).

## Run with hot reload

1. Complete [setup](getting-started.md#install-and-run).
2. Run `dev.bat` (or `.\scripts\dev.ps1`) on Windows, or `./scripts/dev.sh` on Linux and macOS.

The launcher regenerates API files, starts the API at `http://localhost:18080` and Vite at `http://localhost:18081` (which proxies `/api` to the backend), and opens the browser.

**Launcher options**

| Windows | Linux and macOS | Effect |
| --- | --- | --- |
| `-BackendOnly` | `--backend-only` | Start only the backend server |
| `-FrontendOnly` | `--frontend-only` | Start only the frontend server |
| `-NoBrowser` | `--no-browser` | Do not open the browser |
| `-NoReload` | `--no-reload` | Turn off API reload |
| `-Detach` | `--detach` | Exit once ready |

- **No reload.** Use it during long jobs, because a reload interrupts every running job.
- **Detach.** Stop the servers later with `stop.bat` or `./scripts/stop.sh`.

> [!WARNING]
> Pass `-NoReload` / `--no-reload` when running long AI, video, or ComfyUI jobs in development—saving a backend file triggers a uvicorn reload that interrupts running jobs.

**Consoles and stopping**

- **Consoles.** Windows opens a console per server; Unix uses one terminal with `[api]` and `[ui]` prefixes. On Windows, `scripts/start-backend.ps1` (also accepts `-NoReload`) and `scripts/start-frontend.ps1` run one server in the current terminal.
- **Stopping.** Stopping the launcher stops its servers. Use the stop script for detached or directly started servers and leftovers, after stopping any supervising launcher.
- **Shared launcher code.** `scripts/dev-common.ps1` and `scripts/dev-common.sh` share port defaults, environment precedence, dependency and build stamps, and leftover-process cleanup. Keep both implementations aligned, and never kill foreign processes to free a port.

### Development variables

| Variable | Default | Effect |
| --- | --- | --- |
| `DATAFORGE_PYTHON` | auto-detected | Interpreter for Unix setup |
| `DATAFORGE_RELOAD` | on | Development API reload |
| `DATAFORGE_DISABLE_DOTENV` | off | Skips loading `.env` in the Python backend |
| `DATAFORGE_COMPUTE_MODE` | spawned | Set to `inline` to run Auto-adjust in-process instead of spawned compute workers |
| `DATAFORGE_DISABLE_TRASH` | off | Any non-empty value disables Recycle Bin / Trash (deletes permanently; for tests only) |
| `NO_COLOR` | unset | Disables ANSI colors in launchers and check scripts |

- `DATAFORGE_PYTHON`. Set it in the shell when running `./scripts/setup.sh`.
- `DATAFORGE_RELOAD`. `0`, `false`, `no`, `off`, or blank turns it off. Launcher options override it.
- `DATAFORGE_DISABLE_DOTENV`. `1`, `true`, `yes`, or `on` turns it on. Used by tests and CI.

These are read at startup.

## Project layout

```text
DataForge/
├── backend/                API, media handling, captions, and persistence
│   ├── dataforge/          Layered package (platform, assets, engine, modules, library, workflows, app)
│   ├── script_tests/       Tests for scripts and repo checks
│   └── data/               SQLite, logs, thumbnails, and caches (gitignored)
├── frontend/               React UI
│   ├── src/                Layered frontend (shared, entities, features, workspaces, app)
│   ├── e2e/                Playwright smoke test
│   └── dist/               Production build (gitignored)
├── scripts/                Launchers, checks, generation, and Git hooks
├── docs/                   User and contributor documentation
├── comfy_workflows/        ComfyUI presets
├── comfy_fill_templates/   Generative fill workflows
├── sample_media/           Example dataset
├── .agents/skills/         Shared agent skills (.claude/skills/ links to them)
└── .github/workflows/      CI: backend, frontend, and end-to-end jobs
```

## Architecture

`scripts/check_layers.py` enforces strict downward-only layer dependencies, zero import cycles, empty `__init__.py` files (no re-export barrels), and HTTP isolation with zero baseline exceptions on both sides.

### Backend layers and contracts

Packages under `backend/dataforge/` import strictly downward:

| Level | Package | Owns |
| --- | --- | --- |
| 6 | `app` | FastAPI app factory (`factory.py`), `AppContext`, HTTP routes (`app/api/`), registries (`catalog.py`, `companions.py`, `facets.py`, `contract.py`) |
| 5 | `workflows` | Saved multi-step workflow storage and catalog-based validation |
| 4 | `library` | Live folder snapshots (`SnapshotService`), revision/delta sync, watching, starred view, colors, favorites, `batch_rename` |
| 3 | `modules/*` | Domain packages: `captions`, `editing`, `review`, `generation`, `timeline`, `studio`, `training`, `models`, `system` |
| 2 | `engine` | Operation contracts (`Operation`, `Catalog`, `FolderView`), queue/resource manager (`JobManager`), direct runs, notifications, retention |
| 1 | `assets` | Folder scanning, `CompanionRegistry`, journaled file writes (`Changes`), `FacetRegistry`, claims, probes, thumbnails, stars |
| 0 | `platform` | SQLite (`Database`), SSE (`EventHub`), settings (`SettingsStore`), `ComputePool`, FFmpeg, imaging, ComfyUI/model-server clients, trash, revisions |

- **Module links.** Sibling modules cannot import each other, except that `generation` and `timeline` may import `captions` and `editing`, and `studio` may import `generation`.
- **HTTP isolation.** Only `app` imports FastAPI; lower layers raise `DomainError` subclasses mapped in `app/errors.py`.
- **State and dependency injection.** `AppContext` (`app/context.py`) constructs and owns every stateful service (`db`, `events`, `settings`, `claims`, `companions`, `facets`, `snapshots`, `changes`, `catalog`, `engine`, `watch`, `colors`, `favorites`, `media_cache`, `thumbnails`, `trash`, `revisions`, `compute`, `service_status`, `system`, `training`, `feeds`, `notifications`). Routes read `request.app.state.context` via `Depends(get_context)`; lower layers take required services explicitly with no env fallbacks; tests construct isolated contexts via `testing_fixtures.create_test_context()` / `create_test_app()`. `Database` reuses one SQLite connection per thread (closed on shutdown and `close_all_connections()`) and startup verifies the `jobs` schema without mutating legacy databases. Module-level caches are allowed only for pure path+mtime memoization (`assets/stat_cache.py`, `assets/probe/animation_frames.py`, `modules/generation/prompts/metadata.py`, `modules/editing/color/skin.py`).
- **Crash-safe file changes (`Changes`).** All file-mutating writers (including timeline draft deletion) go through `assets/changes.py` (with stamping and recovery helpers in `assets/change_stamps.py` and `assets/change_recovery.py`), which claims affected paths, journals steps in `file_changes` before touching disk, settles open rows before new work on a folder, runs non-blocking per-volume startup recovery, and prunes resolved or expired (30-day) `needs_attention` rows (with explicit `dismiss_attention(...)`).
- **Project files.** `assets/project_files.py` saves any project that extends `ProjectRecord` (`assets/wire.py`) by revision, so a second window never overwrites the first, and `assets/project_index.py` remembers where each kind has been seen. The module that owns a kind adds its file suffix, checks, and summaries.
- **Snapshots and revision sync.** `library/snapshots.py` maintains bounded per-folder snapshots assembled from module facets, monotonic revisions, and folded revision deltas (`GET /api/folders/changes?since=<revision>`). `GalleryItem` groups fields into `file`, `caption`, `edit`, `review`, `candidate`, and `model`.
- **Compute pool.** `platform/compute.py` runs heavy Pillow/NumPy/OpenCV analysis (Auto-adjust and the image, video, and timeline editors' Auto buttons) in spawned worker processes without touching SQLite or claims; tests use `InlineComputePool`.

### Frontend layers and contracts

Modules under `frontend/src/` import strictly downward (no sibling imports):

| Level | Folder | Owns |
| --- | --- | --- |
| 4 | `app` | Providers, router, frame layout (`AppContent`), global palette/shortcut wiring |
| 3 | `workspaces/*` | Self-composed workspaces: `library`, `review`, `instructions`, `statistics`, `timeline`, `studio` |
| 2 | `features/*` | `gallery`, `viewer`, `captions`, `editing`, `files`, `review`, `operations`, `activity`, `settings`, `command-palette`, `shortcuts`, `comfy-workflow` |
| 1 | `entities/*` | Queries, stores, types, and pure domain rules |
| 0 | `shared` | UI primitives, hooks, helpers, `Command` contract, `OverlayHost`, generated API types |

- **Entity order.** Entities may import only earlier entities in this order: `preferences`, `caption`, `asset`, `edit`, `folder`, `service`, `operation`, `comfy`, `project`, `navigation`.
- **State split.** Server data lives in TanStack Query (with revision-based folder delta sync, unified `run_progress` SSE updates, and global `service_status` / `comfy_presets` SSE pushes via `ServiceStatusSync` at app root with 5 s fallback polling when SSE disconnects); UI state lives in small Zustand stores (selection, search/filters, overlays, viewer, activity panel) consumed directly via granular selectors (`useSelectionMode`, `useIsPathSelected`, `useHasActiveFilters`, `useInspectedPath`). `AppContent` lays out the frame and mounts `ShellHosts` (`GallerySessionSync`, `FolderAutomationSync`, `OverlayHost`) without holding dialog, filter, or selection state.
- **Contracts.** Operations register metadata in `entities/operation/definitions/` and typed `OperationUi` forms via `defineOperation` in `features/operations/registry.ts`; palette, toolbar, card actions, selection bar, and shortcuts share `Command<Context>`; all dialogs compose `DialogShell` through `OverlayHost` (`overlays.open` / `useOverlaySlot`, with review suspension derived from `hasOpenOverlay || editorOpen`); image, video, and audio editors share `useEditSession`; binary controls separate `Switch` (standalone settings and live modes that take effect immediately) from `Checkbox` (options applied on submit and multi-select lists or columns); numbers are entered with `NumberField` or, beside a slider, `ValueField`, which both drag through `useScrub` and report `final` for the change that undo records; a project kept in its own file (the timeline's and Studio's) builds on `useStoredProject` in `entities/project` for undo, autosave, and conflicts, and on `useLeaveProject` to save before it closes; Review shares only the editor-free `features/viewer/MediaStage.tsx`.

## Extension guides

### Adding an operation

1. **Backend:** Define the settings model in the owning package's `wire.py`, implement the `Operation` (`settings`, `plan`, `run`, `verdict`, optional `prepare`/`prepare_plan`/`sample`/`memory`/`step_settings`/`undo`, using `ctx.changes` and `ctx.slot(...)`) in one module under `modules/<domain>/operations/` (or `library/operations/`), and register it once in `app/catalog.py`. Labels, menu order (`OPERATION_ORDER`), `AutomationSettingsResponse`, and workflow step schemas derive from the catalog automatically.
2. **Generate types:** Run `<python> scripts/generate_types.py` so `OPERATION_ORDER`, `JOB_TYPE_LABELS`, `JobType`, `OperationId`, `OperationSettings`, `RememberedSettings`, `OperationSampleResponse`, and `WorkflowStep` update automatically.
3. **Frontend:** Add one definition file under `frontend/src/entities/operation/definitions/` and register it in `entities/operation/definitions/registry.ts` (icon, group, descriptions, done words, timing keys, defaults, and step summary), then add its form (`defineOperation(...)`) under `frontend/src/features/operations/forms/` and register it in `features/operations/registry.ts`. Activity, filters, the command palette, workflows, and the job sheet read those registries automatically, and TypeScript requires every `OperationId` to be registered.
4. **Tests:** Add plan and execution unit tests on the backend (including deterministic 10k-file cached-plan scan-count tests when scanning a folder) and form/registry tests on the frontend.

### Adding a companion file

1. Declare a `Companion` entry (`id`, `name` rule, `keyed_by`, `folder`, `applies_to`, `moves_with_file`, `in_fingerprint`, `on_replaced`, `leftover`, optional `pair`/`renamed` hooks) in the owning module's `companions.py`.
2. Register the module's companion list in `backend/dataforge/app/companions.py`. Move, copy, rename, delete, restore, listing, sweep, and candidate accept read the registry automatically.
3. Add coverage in `assets/test_companions.py` (and crash tests in `backend/test_crash_recovery.py` if a new writer creates or mutates it).

### Adding a facet

1. Implement a `Facet` (`id` matching the target `GalleryItem` group, `companions` it depends on, and `read(ctx: FacetContext)`) in `backend/dataforge/modules/<domain>/facet.py`.
2. Register it in `backend/dataforge/app/facets.py` and expose any new typed fields on the matching `GalleryItem*` group model in `library/wire.py`.
3. Regenerate frontend types with `scripts/generate_types.py` and add unit tests in `library/test_snapshots.py` verifying incremental stamp invalidation when the companion changes.

### Adding an external trainer

1. Implement the `ExternalTrainer` protocol in a new module under `backend/dataforge/modules/training/` (holding any auth/cache state on the instance, receiving `SettingsStore` from `AppContext`, never using module-level locks or globals).
2. Add its provider literal to `modules/training/wire.py`, settings key/validation to `platform/settings.py` and `platform/wire.py`, probe support to `app/service_probe.py`, and instantiate it in `modules/training/trainers.py::create_trainers(...)`.
3. Regenerate types, add its settings fields in `features/settings/` and icon/label in `features/activity/`, and cover the trainer with mocked `httpx` transport tests.

## Generated code

Package `wire.py` modules under `backend/dataforge/` define the wire format and package `constants.py` modules define shared values; `backend/dataforge/app/contract.py` collects `SHARED_CONSTANTS`, `EXTRA_WIRE_MODELS`, and `GUARDED_WIRE_MODELS` for [`scripts/generate_types.py`](../scripts/generate_types.py), which generates:

| File | Contents |
| --- | --- |
| `frontend/src/shared/types.ts` | Request/response types from OpenAPI and operation catalog maps (`OperationId`, `OperationSettings`, `RememberedSettings`) |
| `frontend/src/shared/constants.ts` | `contract.SHARED_CONSTANTS` |
| `frontend/src/shared/wireGuards.ts` | Runtime guards for `contract.GUARDED_WIRE_MODELS` |
| `frontend/src/test/colorAdjustCases.ts` | Python Adjust outputs used to verify the TypeScript pipeline |
| `frontend/src/test/parityCases.ts` | Python size-fit, crop-rounding, placement, fade, keyframe, and ducking cases for timeline parity tests |
| `frontend/src/test/studioRecipeCases.ts` | What Python says a Studio prompt runs with, for the parity test of `recipe.ts` |

> [!IMPORTANT]
> Never hand-edit generated frontend files or hashed Python requirement lock files. Regenerate TypeScript/parity files with `scripts/generate_types.py` (or `scripts/run_checks.py`), and regenerate lock files from their `.in` sources with `scripts/lock_requirements.py`.

- **Regeneration.** Setup, the launchers, and the checks regenerate them, writing only changed content. If you change schemas, constants, or the Adjust pipeline during development, rerun generation yourself.
- **Frontend-only types** belong with the module that uses them.

### Python requirement locks

`backend/requirements.txt`, `backend/requirements-dev.txt`, and `.github/docs-requirements.txt` are generated from the `.in` file beside each, with every package pinned and hashed for all platforms, so pip refuses a download that does not match.

- **Changing a dependency.** Edit the `.in` file, then run `scripts/lock_requirements.py` with the backend venv's Python. Unchanged pins stay; pass `--upgrade-package NAME` to move an indirect dependency.
- **Cooldown.** Locking skips releases younger than seven days, like `min-release-age` in `frontend/.npmrc`.
- **Checks.** `test_requirement_locks.py` fails when a lock no longer matches its `.in` file or an entry lacks a hash.

### Held dependency upgrades

These upgrades were evaluated on 2027-01-01 and intentionally left out so future upgrade rounds do not need to re-investigate them:

| Dependency | Target | Reason held | Unblocked when |
| --- | --- | --- | --- |
| `opencv-python-headless` | 4.14 -> 5.1 | 5.x headless wheels drop `CascadeClassifier` and Haar cascade XML files | `backend/dataforge/modules/editing/color/skin.py` replaces Haar face detection or 5.x restores it |
| `sass` | 1.109 -> 2.3 | `vite-plus-core` 8.4 only allows `sass ^1.70` | Vite 8.5 / `vite-plus-core` supports Sass 2 and passes the 7-day cooldown |
| FFmpeg | 9.0 -> 9.1 | `imageio-ffmpeg` 0.8.2 still bundles 9.0.x and 9.1 has no point release | `imageio-ffmpeg` bundles 9.1.x and a 9.1 point release ships Windows builds |
| Python | 3.14 -> 3.15 | 3.14 still gets bug fixes after the recent move | Another venv and setup migration is worthwhile |
| `@fontsource-variable/*` | 5 -> 6 | `6.0.x` patch releases through 2027-01-01 are inside the 7-day cooldown | Past 2027-01-08 |

Styles already compile without Sass deprecation warnings, Windows stays on FFmpeg 9.0.2 because Gyan published no 9.0.3 build, and Python 3.15 wheels already exist (no technical blocker).

## Commands

Run from the project root. `<python>` means `backend/.venv/Scripts/python` on Windows or `backend/.venv/bin/python` on Linux and macOS.

### Checks

Before finishing code changes, run the checks:

```bash
<python> scripts/run_checks.py --fix
```

- **Steps.** It generates API files, then runs formatting, lint, type checks, the comment, layer-boundary, theme-color, design-token, transition, and focus-ring checks, and the backend and frontend tests.
- **Backend tools.** Ruff and ty. Off Linux, ty runs a second time for Linux, the platform CI checks on.
- **Frontend tools.** npm scripts use the project-local Vite+ CLI for development, builds, Oxlint, Oxfmt, and Vitest. Their configuration lives in `frontend/vite.config.ts`. The TypeScript and Playwright commands also run through npm.
- **Output.** Each step prints one compact line; a failed step prints its output and stops the run.
- **CI** runs this runner for each side separately.

See [AGENTS.md](../AGENTS.md) for verification requirements.

| Option | Effect |
| --- | --- |
| `--fix` | Apply formatting and lint fixes |
| `--scope backend` / `--scope frontend` | Check one side |
| `--lint-only` | Skip tests but keep type checks |
| `--e2e` | Also run the end-to-end smoke test after the frontend tests |
| `--no-coverage` | Skip coverage |

- `--fix`. If it changes files, the run finishes but fails so you review them; rerun afterwards.
- `--scope`. Use it for isolated changes; omit it for shared tooling or cross-stack changes. Frontend checks still need the backend venv for generation.
- `--e2e`. Cannot be combined with `--lint-only` or `--scope backend`.

**Coverage.** Tests run under coverage by default.

- The run ends with one coverage line per side (coverage.py and Vitest's v8 provider).
- While coverage is on, Vitest's per-test timeout is 20s instead of 10s, because instrumentation slows the heaviest tests enough to time out.
- Plain `npm test` keeps the 10s budget.

### Other commands

**Servers and builds**

| Task | Command |
| --- | --- |
| API with reload | `<python> scripts/dev_server.py` |
| Production server | `<python> scripts/prod_server.py` |
| UI build | `cd frontend && npm run build` |
| Generate API files | `<python> scripts/generate_types.py` |

- `dev_server.py` takes `--reload`, `--no-reload`, `--port`, and `--host`.
- `prod_server.py` takes `--port`, `--host`, and `--access-log`, which logs every request whatever `DATAFORGE_LOG_LEVEL` says. It needs a UI build.
- `npm run build` runs the type check, then the build.

**Backend lint, type check, and tests**

| Task | Command |
| --- | --- |
| Lint | `<python> scripts/run_lint.py` |
| Type check | `<python> scripts/run_typecheck.py` |
| Tests | `<python> scripts/run_tests.py` |

`run_lint.py` checks by default and takes `--fix`; `run_tests.py` takes `-v`.

**Frontend lint, format, type check, and tests**

| Task | Command |
| --- | --- |
| Lint | `cd frontend && npm run lint` |
| Lint with fixes | `cd frontend && npm run lint:fix` |
| Format | `cd frontend && npm run format` |
| Check formatting | `cd frontend && npm run format:check` |
| Type check | `cd frontend && npm run typecheck` |
| Tests | `cd frontend && npm test` |
| Tests in watch mode | `cd frontend && npm run test:watch` |
| End-to-end smoke test | `cd frontend && npm run test:e2e` |

Before the first end-to-end run, install Chromium once with `npx playwright install chromium`.

**Tools**

| Task | Command |
| --- | --- |
| Check FFmpeg selection (pass an optional exact version, e.g. `9.0.3`, to assert a match) | `<python> scripts/check_ffmpeg.py [version]` |
| Run performance benchmark | `<python> scripts/benchmark.py` |
| Install Git hooks on Windows | `scripts/install-git-hooks.ps1` |
| Install Git hooks on Linux/macOS | `scripts/install-git-hooks.sh` |

### CI and end-to-end tests

The **Checks** workflow has three jobs: backend, frontend, and end-to-end.

- **Backend** runs the scoped checks against the pinned FFmpeg 9.0.3.
- **Frontend** generates files with Python, runs its scoped checks, and then `npm run build`. Vite reports asset sizes and gzip estimates in the build log.
- **End-to-end** runs the smoke test separately from `run_checks.py` and the pre-commit hook. Locally, `run_checks.py --e2e` adds it to a full run.

**Python version.** All three jobs use the exact Python 3.14.11 release recorded in `.python-version`, as does Windows setup. Local setup and server startup accept any final Python 3.14.x and reject other release series and prereleases.

**End-to-end smoke test**

`frontend/e2e/smoke.spec.ts` is the only browser test. It checks that the stack starts and works together, not any one feature; the unit and component tests cover behavior.

- **Ports.** It drives Chromium against its own backend on port 18090 and Vite on 18091.
- **Scenario.** It opens a folder, auto-captions an image and a clip through the stand-in model, and checks the captions in the gallery, in their sidecars, and in the requests the model received. A reload then reads the captions and the finished job back.

Results do not depend on what runs on the machine:

- **Local service fixtures.** `scripts/e2e_backend.py` clears app settings from the environment and uses temporary storage.
    - A stand-in model answers caption requests and records them for the test to read.
    - The ComfyUI, AI-Toolkit, and Fizgig stubs return HTTP 503.
- **One folder per run.** `frontend/e2e/runDirectory.ts` makes a `dataforge-e2e-*` temp folder with an owner marker. A run deletes only folders whose marker names a process that has exited, so the last run's fixtures stay for inspection until the next run, and two runs never delete each other's.
- **Two runs at once** still collide on the ports; the second fails to start.

## Agent workflows

- **Shared policy.** [AGENTS.md](../AGENTS.md) holds the shared repository policy; [CLAUDE.md](../CLAUDE.md) imports it for Claude Code, and `.github/copilot-instructions.md` points to it as well.
- **Models.** Model and reasoning-effort choices belong in the host application, not in repository instructions.
- **Skills** add repository-specific context for debugging, change review, API contracts, UI verification, and releases. They load when relevant instead of imposing a workflow on every change (`bump-version` is only invoked when asked for a release).

| Host | Skill discovery | Explicit invocation |
| --- | --- | --- |
| Codex | Shared sources in `.agents/skills/` | `$debug-regression`, `$review-changes`, `$change-api-contract`, `$verify-ui`, `$bump-version` |
| Claude Code | Entry points in `.claude/skills/` link to the shared sources | `/debug-regression`, `/review-changes`, `/change-api-contract`, `/verify-ui`, `/bump-version` |

- **Claude entry points** duplicate only discovery metadata; keep workflow guidance in the shared sources. When adding or renaming a skill, keep its name and description aligned in both places.

For discovery behavior, see the official [Codex skills](https://learn.chatgpt.com/docs/build-skills), [Claude skills](https://code.claude.com/docs/en/skills), and [Claude instruction imports](https://code.claude.com/docs/en/memory#import-additional-files) documentation.

## Reviewing documentation

When a change moves a control, changes what is kept or replaced, or touches startup and recovery text, check the user-facing wording too:

- **Moved controls.** Search `docs/` for the old location and label, such as "toolbar gear".
- **History and retention.** The docs say what a new run keeps or replaces, and for how long.
- **Scope.** Jobs and Review follow [one scope rule](guides/automation.md#scope); link to it rather than paraphrasing it.
- **Recovery text.** In-app help and docs name the command for every platform, or link to [Getting started](getting-started.md).
- **Third-party works.** When the repository gains or loses third-party code or assets whose license requires attribution, update [Third-party notices](THIRD_PARTY_NOTICES.md).
- **Tables.** One fact per cell; move conditions and caveats into a sentence below the table.

## Versioning

Settings > About reads `version` from `backend/pyproject.toml`. The installed pre-commit hook runs the lint-only checks (with `--fix`) and bumps the patch version.

- **Minor or major release.** Edit and stage the version yourself. The hook keeps a staged value that differs from the parent commit, so amending does not bump it twice. An unstaged manual edit is not overwritten.
- **Path-limited commits** (`git commit <paths>`). The post-commit hook stages the bumped version to keep the index aligned.
- **`--no-verify`** skips the bump.
- **Agents** must follow AGENTS.md's rule against staging changes themselves. The `bump-version` skill is the exception: when asked, it audits the pending changes, bumps the minor version, dates the changelog, and commits, tags, and pushes the release.
- **Changelog.** User-facing changes get one entry under **Unreleased** in [CHANGELOG.md](../CHANGELOG.md); see AGENTS.md for when.

## Script output

Every launcher and installer prints the same shape as `scripts/run_checks.py`, through one shared module per shell:

- **PowerShell.** `scripts/console.ps1`. Dot-source it, and keep it ASCII.
- **Bash.** Its twin `scripts/console.sh` (bash 3.2).

Add new output there rather than calling `Write-Host` or `printf` directly.

```text
DataForge setup                            title, plus dim context lines
  Portable Python 3.14.11 and Node.js 26.15.1

  ✓ Node.js 26.15.1             already in .node\
  - FFmpeg                      no pinned ARM64 build; uses a 9.0.x on PATH or the bundled one
  ✓ Backend packages     33.2s  44 packages installed
  ! Backend packages            backend\requirements.txt changed since the last install
      Run setup.bat if the API fails to import something.

Setup complete in 1m 16s.                  bold result line, then next steps
  Run start.bat to launch the app, or dev.bat to develop it.
```

**One line per step:** a glyph, a padded label, the duration, and a short detail worth knowing: a count, a version, a path, or why it was skipped. Notes listed under a step say what to do next.

| Glyph | Meaning |
| --- | --- |
| `✓` | Done |
| `✗` | Failed |
| `!` | Warning |
| `-` | Skipped |

- **Child output stays hidden unless something fails.** pip, npm, git, curl and the generators run captured (`Invoke-ConsoleCommand` / `console_run`).
- **Live line.** While a step runs, a live line shows the elapsed time and the newest output line.
- **Failures.** A failure prints the command and its exit code, then the last 60 lines; longer output goes to a log file whose path is printed.
- **Plain when redirected.** Without a terminal there is no live line, and `NO_COLOR` turns colors off. PowerShell falls back to ASCII glyphs unless the output is UTF-8.
- **Anvil buddy.** The dev and start launchers open with the anvil buddy in half blocks (`Write-ConsoleAnvilBuddy` / `console_anvil_buddy`), only in a terminal. Its pixels mirror `docs/assets/anvil-buddy.svg`, and a test keeps them equal.
- **Server logs stay visible.** Windows gives each server its own console, and Unix prefixes the shared terminal's lines with `[api]`, `[ui]` or `[app]`.

## Testing Unix launcher changes

PowerShell launchers can be tested on Windows. `bash -n` checks Unix syntax only; test behavior on Linux and macOS from a clean clone:

- Setup and production start succeed; stopping frees the port.
- Development hot reload works; `Ctrl+C` also stops uvicorn's reload child.
- Production start clears a leftover DataForge Vite listener.
- An unchanged build is reused; a frontend source change triggers a rebuild.
- A foreign process holding the UI port is identified and left running.
