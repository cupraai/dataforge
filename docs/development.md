# Development

[Documentation](README.md)

For running the app, see [Getting started](getting-started.md). Contributor and agent rules are in [AGENTS.md](../AGENTS.md).

- [Stack](#stack)
- [Run with hot reload](#run-with-hot-reload)
  - [Development variables](#development-variables)
- [Project layout](#project-layout)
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
- **Frontend.** React 19, TypeScript 7, Vite+, SCSS, TanStack Query for server data, and TanStack Router for navigation.
- **Integrations.** OpenAI-compatible model servers, ComfyUI, AI-Toolkit, and Fizgig; see [Configuration](configuration.md).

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

**Consoles and stopping**

- **Consoles.** Windows opens a console per server; Unix uses one terminal with `[api]` and `[ui]` prefixes. On Windows, `scripts/start-backend.ps1` and `scripts/start-frontend.ps1` run one server in the current terminal.
- **Stopping.** Stopping the launcher stops its servers. Use the stop script for detached or directly started servers and leftovers, after stopping any supervising launcher.
- **Shared launcher code.** `scripts/dev-common.ps1` and `scripts/dev-common.sh` share port defaults, environment precedence, dependency and build stamps, and leftover-process cleanup. Keep both implementations aligned, and never kill foreign processes to free a port.

### Development variables

| Variable | Default | Effect |
| --- | --- | --- |
| `DATAFORGE_PYTHON` | auto-detected | Interpreter for Unix setup |
| `DATAFORGE_RELOAD` | on | Development API reload |
| `DATAFORGE_DISABLE_DOTENV` | off | Skips loading `.env` in the Python backend |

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

## Generated code

Package `wire.py` modules under `backend/dataforge/` define the wire format and package `constants.py` modules define shared values; `backend/dataforge/app/contract.py` collects `SHARED_CONSTANTS`, `EXTRA_WIRE_MODELS`, and `GUARDED_WIRE_MODELS` for [`scripts/generate_types.py`](../scripts/generate_types.py), which generates:

| File | Contents |
| --- | --- |
| `frontend/src/shared/types.ts` | Request/response types from OpenAPI |
| `frontend/src/shared/constants.ts` | `contract.SHARED_CONSTANTS` |
| `frontend/src/shared/wireGuards.ts` | Runtime guards for `contract.GUARDED_WIRE_MODELS` |
| `frontend/src/test/colorAdjustCases.ts` | Python Adjust outputs used to verify the TypeScript pipeline |

- **Never edit by hand.** These files are gitignored; a fresh clone needs generation before the frontend can build.
- **Regeneration.** Setup, the launchers, and the checks regenerate them, writing only changed content. If you change schemas, constants, or the Adjust pipeline during development, rerun generation yourself.
- **Frontend-only types** belong with the module that uses them.

### Python requirement locks

`backend/requirements.txt`, `backend/requirements-dev.txt`, and `.github/docs-requirements.txt` are generated from the `.in` file beside each, with every package pinned and hashed for all platforms, so pip refuses a download that does not match.

- **Changing a dependency.** Edit the `.in` file, then run `scripts/lock_requirements.py` with the backend venv's Python. Unchanged pins stay; pass `--upgrade-package NAME` to move an indirect dependency.
- **Cooldown.** Locking skips releases younger than seven days, like `min-release-age` in `frontend/.npmrc`.
- **Checks.** `test_requirement_locks.py` fails when a lock no longer matches its `.in` file or an entry lacks a hash.

### Held dependency upgrades

These upgrades were evaluated on 2026-12-26 and intentionally left out so future upgrade rounds do not need to re-investigate them:

| Dependency | Target | Reason held | Unblocked when |
| --- | --- | --- | --- |
| `opencv-python-headless` | 4.14 -> 5.1 | 5.x headless wheels drop `CascadeClassifier` and Haar cascade XML files | `backend/dataforge/modules/editing/color/skin.py` replaces Haar face detection or 5.x restores it |
| `sass` | 1.109 -> 2.3 | `vite-plus-core` 8.4 only allows `sass ^1.70` | Vite 8.5 / `vite-plus-core` supports Sass 2 and passes the 7-day cooldown |
| FFmpeg | 9.0 -> 9.1 | `imageio-ffmpeg` 0.8.2 still bundles 9.0.x and 9.1 has no point release | `imageio-ffmpeg` bundles 9.1.x and a 9.1 point release ships Windows builds |
| Python | 3.14 -> 3.15 | 3.14 still gets bug fixes after the recent move | Another venv and setup migration is worthwhile |
| `@fontsource-variable/*` | 5 -> 6 | Released 2026-12-25, inside the 7-day cooldown | Past 2027-01-01 |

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
| Check FFmpeg selection | `<python> scripts/check_ffmpeg.py` |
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
- **Scope.** Jobs and Review follow [one scope rule](user-guide.md#scope); link to it rather than paraphrasing it.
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
