# Target architecture: implementation plan

This plan takes DataForge from its current layout to the layered target, using a small swarm of coding agents. It is written for the lead agent, who hands out the tasks. Every implementer also reads sections 1 to 5 before starting.

**Companion files in this folder**

| File | Contents |
| --- | --- |
| [backend-moves.tsv](backend-moves.tsv) | Every Python file under `backend/` and where it goes |
| [frontend-moves.tsv](frontend-moves.tsv) | Every frontend file that moves; files not listed stay |
| [symbol-moves.tsv](symbol-moves.tsv) | Functions, classes and helpers that leave their file for another one, including two new files that avoid circular imports |
| [names.tsv](names.tsv) | The owning package of each name in `schemas.py` and `constants.py` |

The maps were computed from the import graph of commit `c9b8c81b`. With them applied, 38 backend imports and 21 frontend imports still break the layering. Sections 6 and 7 assign each of those to a task. If `main` has moved on, extend the maps first.

## 1. The contract

**Features do not change.** That covers:

- every screen, label, shortcut, message and default
- app URLs, environment variables, ports, launchers and update scripts

**These may change:**

- The HTTP API, because the UI is its only client.
- Internal storage layouts, SQLite columns, preference keys, and sidecar/journal formats when the clean target design calls for it — **leave no legacy code, backwards-compatibility shims, dual fields, or downgrade paths behind** (see decision 8). Record any one-time migration needed for existing local data (`backend/data` or datasets on this machine) in `migrations.md` in this folder so it can be run once by hand.
- Bugs and rough edges found on the way. Write a failing test first, and log each one in `changes.md` in this folder with a one-line reason.

When it is unclear whether something is a bug or intended, check section 5, then ask the lead. Do not decide alone.

## 2. Decisions needed from the user before starting

The lead asks for the open one in time and records the answer here.

| # | Decision | Recommended | Answer |
| --- | --- | --- | --- |
| 1 | `AGENTS.md` forbids staging Git changes. May agents commit on task branches, and the lead merge them into `refactor/target-architecture`? | Yes. Nothing is pushed, and `main` is not touched | **Approved** 2026-12-27 |
| 2 | The pre-commit hook bumps the version in `backend/pyproject.toml` on every commit, so parallel branches would conflict. May task commits skip the hooks with `git -c core.hooksPath= commit`? | Yes. The task gate runs the same checks | **Approved** 2026-12-27 |
| 3 | May the frontend add Zustand for UI state? | Yes. The alternative is a small in-house store with the same shape | **Approved** 2026-12-27 |
| 4 | Vision jobs in different folders run at the same time today. Should they stay unlimited? | Yes, unchanged. The engine makes a limit possible later | **Yes, unlimited** 2026-12-27 |
| 5 | May other work land on `main` meanwhile? | Urgent fixes only. The lead merges `main` in at each gate | **Urgent fixes only** 2026-12-27 |
| 6 | CI tests Linux only for `main` and pull requests into it, and nothing is pushed. How is Linux tested? | A local run in WSL or a container at gates 2 to 5, which the user installs first. Without one, a draft pull request, approved each time | **Draft PR #4** (lead may push `refactor/target-architecture` automatically and watch CI; `main` and tags stay untouched) 2026-12-28 |
| 7 | The video editor's preview and export differ in two known ways, described in T2.6. Which side is right? | The preview for overlapping fades, the export for the size limit | **As recommended** 2026-12-27 |
| 8 | Keep any legacy compatibility code, runtime schema migrations, dual wire fields, or downgrade-to-old-version support? | No — leave zero legacy code behind; record any one-time local data migration in `migrations.md` to run once by hand on this machine | **Approved (zero legacy code)** 2026-12-28 |

**What the Git approval covers.** It is an exception to the staging rule in `AGENTS.md`, for this plan only:

- Agents may stage and commit on local `arch/<task id>` branches, with the commit hooks skipped.
- The lead may create the local branch `refactor/target-architecture`, commit to it, merge task branches and `main` into it (with hooks skipped), and push `refactor/target-architecture` to `origin` to run PR #4 CI checks.
- Nobody tags, pushes to, commits to, or merges into `main`. Bringing the result into `main` needs a new approval from the user.

**Real data.** No agent runs the branch against the user's datasets or `backend/data`. The user's first run comes after the final gate, on a copy of the database and one copied folder.

## 3. Target architecture

### 3.1 Backend

Everything lives in one package, `backend/dataforge/`. `main.py`, `python_version.py` and `testing_fixtures.py` stay in `backend/`. Imports go down this list only:

| Level | Package | Owns |
| --- | --- | --- |
| 6 | `app` | Context, operation catalog, HTTP routes, error mapping, lifespan, UI settings |
| 5 | `workflows` | Saved chains of operations |
| 4 | `library` | Folder listings, snapshots, watching, favorites, batch rename |
| 3 | `modules/*` | `captions`, `editing`, `review`, `generation`, `timeline`, `training`, `models`, `system` |
| 2 | `engine` | Runs: queue, resources, progress, cancel, history, undo, notifications |
| 1 | `assets` | Folder scan, companion files, file changes, probes, thumbnails, stars |
| 0 | `platform` | SQLite, events, settings, files, ffmpeg, imaging, ComfyUI and model-server clients |

- **Links between modules.** Only these are allowed: `generation` and `timeline` may each import `captions` and `editing`.
- **Wire types.** Each package has a `wire.py` and, where needed, a `constants.py`. `app/contract.py` collects them for the type generator.
- **HTTP.** Only `app` imports FastAPI. Other packages raise their own errors.
- **No barrels.** Import from the defining file, as `AGENTS.md` requires. `__init__.py` files stay empty.
- **State.** Services with state are classes that `app/context.py` constructs. Module-level state is allowed only for pure memo caches keyed by path and modification time: `stat_cache`, `animation_frames`, `prompts/metadata` and the `color/skin` detector.

### 3.2 Backend contracts

These signatures are the starting point. The owning task may refine them, but they are frozen at gate 2.

**Operation** (`engine/operation.py`)

```python
@dataclass(frozen=True)
class Operation[S: BaseModel]:
    id: OperationId
    label: str
    settings: type[S]                      # what a start request carries, without its files
    plan: Callable[[PlanContext, Scope, S], OperationPlan]
    run: Callable[[RunContext, Scope, S, object], RunResult]   # last: what prepare returned
    prepare: Callable[[RunContext, Scope, S], object] | None = None   # before start returns
    verdict: Callable[[RunStats, bool], Verdict]   # the bool: this run made new files
    sample: Callable[[RunContext, Scope, S], BaseModel] | None = None
    memory: SettingsMemory[S] | None = None        # what the dialog remembers, and where
    step_settings: type[BaseModel] | None = None   # None: never a workflow step
    step_last: bool = False
    undo: Callable[[UndoRecords], UndoOutcome] | None = None
    undo_kind: Literal["undo", "originals", "none", "irreversible"] = "none"
    needs: Literal["vision", "comfy"] | None = None
    slot: Resource | None = None           # held for the whole run; CPU only
    instruction_files: Callable[[S], frozenset[str]] = no_files
    generates: Callable[[S], bool] = never
    run_label: Callable[[S], str | None] = no_label    # such as the ComfyUI preset
    direct: DirectLimits | None = None     # set: runs outside the folder queue, no history

@dataclass(frozen=True)
class Scope:
    folder: Path
    files: list[Path] | None               # None: the whole folder
    requested: list[str] | None            # as sent, kept for resuming a chain
    as_step: bool = False                  # ComfyUI may then only edit, never generate

@dataclass(frozen=True)
class DirectLimits:
    active: int | None = None              # fills: 4
    per_target: int | None = 1             # exports: None
    remembered: int = 20                   # finished runs kept for a late question
```

| Type | Holds |
| --- | --- |
| `PlanContext` | The folder's files through the `FolderView` protocol, settings, and which services answer |
| `RunContext` | Run id, `changes`, compute, settings, cancel check, progress, `slot(resource)`, the undo journal and the thinking recorder |
| `OperationPlan` | `problem`, one entry per file with its effect, tone and text, the legend, the number of files made, the button's verb and a note |
| `Verdict` | Status, error, warning, and whether the next queued run may start |
| `Run` | Id, operation, folder, target, status, progress, error, timestamps, and `details`: a model per operation, such as the export's file name and loudness or the fill's result |
| `SettingsMemory` | `response`, the type the dialog loads, with `load(folder)` and `save(folder, settings)`. `RememberedSettings` is generated from `response`. The default keeps one record per folder; ComfyUI brings its own per preset, which also keeps the old start file |

- `per_file(select, apply, activity=...)` builds `run` for work done file by file. Whole-folder work writes `run` itself.
- `plan` returns, per file, whether it is changed, left or refused, with the text the job sheet shows, plus one `problem` when the run cannot start. It never writes and never calls a model.
- `prepare` runs inside the request, so bad input is refused at once. A fill takes its snapshot and decodes its mask there; an export checks its sources and reserves its file name.
- `sample` covers previews that do call a model, such as Edit captions.
- `FolderView` and the `Catalog` protocol live in `engine`. `library` and `app` implement them, so `modules` and `workflows` never import upward.
- The undo journal and thinking recorder are context variables on the job's thread today. They become plain fields of `RunContext`.
- ComfyUI and vision slots are taken inside a run through `ctx.slot(...)`. The ComfyUI slot is held per prompt, so a fill can still slip in between the files of a job.

**Engine** (`engine/manager.py`)

```python
engine.start(operation_id, scope, settings) -> Run
engine.start_chain(folder, steps, name) -> list[Run]
engine.resume_chain(run_id) -> list[Run]
engine.start_direct(operation_id, target, settings, *, tab=None) -> Run  # returns at once
engine.wait(run_id) -> RunResult          # raises the run's original error; for single-file edits
engine.get(run_id); engine.list_direct(operation_id, folder=None)
engine.cancel(run_id); engine.undo(run_id)
```

Routes: `POST /operations/{id}/plan`, `/start` and `/sample`, plus the existing job routes for history.

**Changes** (`assets/changes.py`)

```python
with changes.begin(paths, activity, wait_s=0.0, run_id=None) as change:
    change.replace(target, staged, keep_created=False)   # edits and metadata rewrites pass True
    change.create(target, staged)    # never overwrites
    change.write(target, data)
    change.move(source, target)
    change.remove(path)              # for good: a used-up backup, a caption undo created
    change.trash(path)
    change.restore(path)             # from the trash
```

- `begin` claims every path or none, with today's claim rules.
- Each step is written to a new `file_changes` table before the disk is touched. It stores the volume's identity, and the size and modified time of its source, target and staged file, read back from the drive they are on, because some drives round times.
- **Recovery acts only on files it recognizes.** It works out what every path should hold at the point the change had reached, counting names used twice, and compares the folder with that. One step further also counts, since the last mark may be missing. Copies between drives are compared by size and content instead of time. If anything else is found, recovery leaves the whole change alone, keeps every copy, and tells the user once.
- **Direction after a crash:**

  | Change | Recovery |
  | --- | --- |
  | Replace a file: edits, rewrites, candidate accept, captions | Finish if the staged file is complete, otherwise drop it |
  | Rename, move, copy, import | Undo, back to the old names and files |
  | New files: split, watermark, export, generation | Keep the finished ones, drop the unfinished |
  | Delete | Stop where it was and report the rest, as today |

- **Order.** `changes.sweep(folder)` runs first and closes the rows it settled. `begin` settles open rows for its folder before anything else, so a user never edits a half-recovered folder.
- `changes.recover()` starts after the app is up, one worker per volume, so a dead network drive cannot delay startup. A missing drive keeps its rows for next time.
- **Marks on disk stay the primary record**: the `.edit.json` record with its `published` fingerprint, the batch rename journal, and the temporary and stale names. `changes.sweep(folder)` repairs a folder from them alone. This covers a lost database and a drive moved to another computer (old-version downgrade compatibility is not required per decision 8).

**Companion** (`assets/companions.py`)

```python
@dataclass(frozen=True)
class Companion:
    id: str
    name: NameRule                         # builds and recognizes it: suffix, marker or exact
    keyed_by: Literal["stem", "name"]
    folder: str | None = None              # such as .backup or staging
    applies_to: Callable[[Path], bool] = any_media         # models take no caption
    moves_with_file: bool = True           # watermarked copies stay behind
    in_fingerprint: bool = True
    on_replaced: Literal["keep", "drop", "carry"] = "keep"
    leftover: Literal["discard", "put_back", "keep"] | None = None   # temporary files only
    pair: Callable[[PairContext], str | None] | None = None          # candidates need siblings
    renamed: Callable[[bytes, str, str], bytes] | None = None        # old name, new name
```

- `put_back` is for stale copies: they return when the live file is gone, and are discarded otherwise.
- `keep` is for `.transfer-backup-*` files, which can be the only copy of a replaced file. A sweep reports them and never deletes them.
- Move, copy, rename, delete, restore, listing, fingerprint and sweep all read this registry.

**Snapshot** (`library/snapshots.py`): one per watched folder, holding the scan, the listed items and a revision. `changes_since(revision)` answers with a delta, or a full listing when the revision is unknown, as after a restart. Each module supplies a facet that reads its part of an item and names the files it depends on.

**Compute** (`platform/compute.py`): a small pool of spawned worker processes for Pillow, NumPy and OpenCV work. Workers read files, and write staged files or return small results. They never open the database, claim or publish. Tests use an inline version, except one test of the real pool.

### 3.3 Frontend

Imports go down this list only, and never between two siblings:

| Level | Folder | Owns |
| --- | --- | --- |
| 4 | `app` | Providers, router, shell, registries |
| 3 | `workspaces/*` | `library`, `review`, `instructions`, `statistics`, `timeline` |
| 2 | `features/*` | `gallery`, `viewer`, `captions`, `editing`, `files`, `review`, `operations`, `activity`, `settings`, `command-palette`, `shortcuts`, `comfy-workflow` |
| 1 | `entities/*` | Queries, types and pure rules per concept |
| 0 | `shared` | UI components, hooks, helpers, generated types |

Entities may import earlier ones in this order: `preferences`, `caption`, `asset`, `edit`, `folder`, `service`, `operation`, `comfy`, `project`, `navigation`.

`styles/` keeps its structure and class names. The generated `shared/types.ts`, `constants.ts` and `wireGuards.ts` keep their paths.

### 3.4 Frontend contracts

```ts
// features/operations/defineOperation.ts
interface OperationUi<Id extends OperationId> {
  id: Id;
  icon: AppIcon;
  group: OperationGroup;
  description: string;
  Form: ComponentType<OperationFormProps<Id>>;
  toDraft(saved: RememberedSettings[Id], context: DraftContext): OperationDrafts[Id];
  fromRun(settings: OperationSettings[Id], context: DraftContext): OperationDrafts[Id]; // Run again
  problem(draft: OperationDrafts[Id], context: DraftContext): string | null; // needs no folder
  toSettings(draft: OperationDrafts[Id], context: DraftContext): OperationSettings[Id];
  toStep?(draft: OperationDrafts[Id], context: DraftContext): StepSettings[Id];
  summary(settings: StepSettings[Id], context: SummaryContext): string; // the step's line
}

// shared/commands/command.ts
interface Command<Context> {
  id: string;
  title(context: Context): string;
  section: CommandSection;
  icon: AppIcon;
  end?(context: Context): string; // group, count or place at the row's end
  detail?(context: Context): string; // searched too
  keywords?: string;
  searchOnly?: boolean;
  shortcut?: ShortcutId;
  state(context: Context): "hidden" | "enabled" | { disabled: string };
  run(context: Context): void;
}
```

- **Operation registry.** `features/operations/registry.ts` is typed so that a missing operation is a compile error. Labels, service needs and undo notes come from the server's catalog. `SummaryContext` carries the loaded model's thinking choices.
- **Problems.** `problem` checks the form alone: number ranges, empty fields, a workflow step. The server's plan reports what depends on the folder or a service.
- **Changing rows.** Folders, favorites, jobs and workflows are lists of commands built from data, with the same fields.
- **Stores.** One small store each for selection, search and filters, overlays, the viewer and the Activity panel. Components subscribe with selectors.
- **Overlays.** `overlays.open(Dialog, props)` replaces passing dialog state through the shell.
- **Edit sessions.** Image, video and audio share one controller for load, draft, history, apply, cancel and revert. The timeline shares only the history core, because it autosaves instead of applying.

## 4. How the swarm works

### 4.1 Roles

| Role | Owns |
| --- | --- |
| Lead | Task hand-out, merges, gates, the shared files in 4.3, contact with the user |
| A, core | `platform`, `engine`, `workflows`, `app` |
| B, files | `assets`, `library` |
| C, content | `modules/captions`, `review`, `generation` |
| D, media | `modules/editing`, `timeline`, `training`, `models`, `system`, parity cases, compute |
| E, frontend data and jobs | `entities`, `features/operations`, `activity`, `settings`, `files`, `review` |
| F, frontend stage | `features/viewer`, `captions`, `editing`, `gallery`, `command-palette`, all `workspaces`, `app` |
| Reviewer | Reads each task's diff against sections 1 and 5; writes no production code |

With fewer agents, merge A with B, C with D, and E with F. Two agents never share a lane.

Route files under `app/api/` belong to the lane of their domain once T1.4 has split them. Lane A keeps the rest of `app`.

### 4.2 Branches and worktrees

- The lead creates `refactor/target-architecture` and commits this folder to it first. Worktrees see only committed files.
- Each task gets its own worktree and a branch named `arch/<task id>`, cut from the integration branch.
- A new worktree lacks the ignored folders. Link `backend/.venv`, `frontend/node_modules`, `.node` and `.ffmpeg` from the main checkout, then run `scripts/generate_types.py`. Without `.node`, a system Node of the wrong version may be used and fail silently.
- **Before removing a worktree, delete those links one by one.** On Windows, `git worktree remove` follows them and deletes the real virtual environment.
- Only the lead installs dependencies, since the environments are shared.

### 4.3 Shared files

Only the lead edits these. Agents send the change with their task:

`app/catalog.py`, `app/contract.py`, `app/context.py`, `app/api/router.py`, `features/operations/registry.ts`, `backend/testing_fixtures.py`, `frontend/src/test/fixtures.ts`, `frontend/src/test/mockBackend.ts`, `frontend/package.json`, `CHANGELOG.md`, and the layer baseline.

### 4.4 Task protocol

1. Read the task, sections 1 to 5, and the code it touches with its tests.
2. Stay inside the task's files. If another lane's file must change, ask the lead.
3. Move behavior before improving it: first make the new path pass the old tests, then clean up.
4. Delete the old path in the same task. Only two temporary bridges are allowed: the accessor of T2.1 and the job adapter of T2.2.
5. Run the lane's own tests while working. Full runs belong to the lead, because several at once overload the machine and cause false timeouts.
   - Backend, from `backend/`: `python -m unittest dataforge.modules.captions.test_files`. Such a run cannot fail on a swallowed network request, so the gate still matters.
   - Frontend, from `frontend/`: `npm test -- src/features/captions`.
   - Both sides: `scripts/run_checks.py --lint-only`.
6. Report: what changed, tests added, anything logged in `changes.md`, and open doubts.

The reviewer passes the task, then the lead merges it. Tests may move or be rewritten for a new interface. A deleted or weakened assertion needs a reason the reviewer accepts.

**Never** start the dev server on the user's ports, call real ComfyUI, vision or trainer services, or stop a process the swarm did not start. Two end-to-end runs collide on their ports, so only the lead runs them.

### 4.5 Gates

A wave ends when the lead has, on the integration branch:

- merged `main` and every task of the wave
- a clean `scripts/run_checks.py --fix --e2e`, rerun after any fixer change
- no fewer tests than the last gate, unless each loss is explained
- matching golden files from T0.2, T0.3 and T0.5, or a logged reason for each difference
- a layer baseline that shrank or stayed equal

If a gate fails, fix it before the next wave starts.

## 5. Behavior that must survive

These rules look like leftovers and are not. Most fail silently when broken.

### Files and edits

- **Claims.** All or none; reentrant per thread; the function that writes claims, not the route. A busy file is refused with 409 `media_busy`, never waited for. Only caption writes wait.
- **Cancel by path.** Cancelling a render reaches one that a job started on the same file.
- **Edit publish order.** The record is written before the file lands. A temp file the record already names is an unfinished publish and is completed, never treated as an outside change.
- **Outside changes.** Sweep first, then adopt a replaced file as the new original. The other order loses the original.
- **Backups.** A `.bak` without a record is trusted. Accepting a ComfyUI candidate is refused while a `.bak` exists, unless the user chose to discard the edit, as Accept all does. The edit then goes to the trash, after the new file has landed.
- **Waiting on ComfyUI** claims nothing. Only staging the result claims the file.
- **Shared stems.** Files with the same stem share only the caption and its backup. Edit state and findings belong to the full file name. Shared files stay until the last sibling leaves.
- **Metadata.** Rewritten files keep the live file's metadata, not the backup's. Only orientation is dropped, from both EXIF and XMP.
- **Candidates.** The candidate's own bytes are published. Accepting carries caption and duplicate findings to the new name and drops quality findings. No Accept-all button in the review itself.
- **Trash.** Network and removable drives on Windows have none, so the dialogs ask before promising undo.
- **Fingerprints sent to the browser** use microseconds. Nanoseconds lose precision there and make every source look changed.

### Captions and findings

- **Saves name the revision they replace.** A mismatch is 409 `caption_conflict`; an unreadable caption is never overwritten blindly.
- **Undo.** Caption jobs store the replaced bytes before each write, so a crashed job can still be undone. Undo works once; restores that failed can be retried.
- **Bulk caption jobs** count a shared caption once. Verify and Lint stay per file.
- **`.issue.json`** has one key per source. A writer changes only its own key. Only **Resolve** clears the file. Every other caption save, autosave included, keeps the findings, and the resolver notes that the caption changed.
- **Quality findings** are hidden once the file changes, and caption saves never clear them. Applying an edit to a file that had some checks it again.
- **Folder instructions** come from the nearest parent, but saving touches only the folder's own file. A running job locks exactly the files it reads.

### Runs

- One active run per folder. The next starts only after a clean finish, or after per-file failures when the step says continue.
- CPU runs share a fixed number of slots across folders, first come first served. Waiting runs show as queued.
- Workflow steps run on the files chosen at the start. Only the first step is checked up front. Rename must be last. Generating runs are never steps, except ComfyUI in edit mode.
- Resume uses the original files; Run again uses the current ones. `settings` keeps what the user asked for, and `thinking` what the model was sent.
- A queued run is checked again when it starts, because the folder may have changed.
- Running a workflow leaves the remembered dialog settings alone.
- Each finished run is announced once, including runs cut off by a restart.
- Exports and fills are not kept in job history. Export progress shows in Activity, never in notifications. A finished or failed export is announced, with a warning when its sound clips; a cancelled one is not.
- One fill per file and four in total. Exports have no limit.

### Live updates

- Asking for a folder is what registers interest in it: at most three folders per tab, expiring after two minutes. Do not add a registration call.
- Folder events go only to tabs watching that folder.
- The slow job poll stays, even with the event stream connected.
- Newer data wins by revision, not by arrival. Read the cache after the request returns, not before.
- A tab's own change is confirmed by re-reading the changes, never by adopting the server's fingerprint.
- Old subfolder counts stay visible until new ones arrive.
- Settings are read from memory, never from SQLite inside a getter. The API key is never sent back to the browser.

### Interface

- **Selection** is limited to what the filter shows. Hidden selections return when the filter widens. Runs never touch hidden files.
- **Cards** re-render only when their own selection changes. `Gallery.test.tsx` guards this.
- **Actions on a file** first flush an unsaved caption, through `requestTransition`.
- **Card actions** appear in catalog order, whatever order was saved.
- **Shortcuts** are declared once in `SHORTCUTS` and match the typed letter, not the key position. A palette key works exactly when its row is enabled.
- **Dialogs** compose `DialogShell`, including its exit fallback timer, its handling of a second Escape and its focus rules under StrictMode.
- **Router.** The shell renders outside the routes. The editor's history entry shares its gallery's key.
- **Editing from Review** switches to Files, opens the editor there, and returns to the same finding, or to the next one if the edit settled it. Browser Back works along the way.
- **Timeline.** Edits go through `commit` or `preview`, and facts through `amend`. Preview and export follow the same rules for layers, crop rounding, fades, ducking and keyframes, apart from the two differences that T2.6 removes.
- **Media elements.** Only active and upcoming clips keep one, because each holds a browser connection.
- **Starred** offers fewer folder tools on purpose.

## 6. Tasks

Format: **ID, title** (lane; needs). File names below are the ones after the move.

### Wave 0: safety net

**T0.1, Baseline** (Lead)
- Create the branch and commit this folder.
- Record in `baseline.md`: test counts, coverage per side, suite run times, the OpenAPI document and the hashes of the generated files.
- Record speed on a generated 10,000-file folder and on `sample_media/`: opening cold and warm, scrolling, starting a job, exporting. Keep the script, so each gate can repeat it.
- Read the user guide and video editor guide, and write `acceptance.md`: one checkbox per user-visible behavior.
- Done when the baseline is reproducible from a fresh worktree.

**T0.2, Golden API answers** (B; T0.1)
- Test that copies `sample_media/` to a temp folder, calls every read route and the main write routes, and compares with stored JSON. Normalize paths, times and ids.
- Compare the resulting folder contents too: names, and hashes of sidecar files.

**T0.3, Golden job plans** (E; T0.1)
- Export what the job sheet computes today, for all 19 job types and a varied set of files: validation text, ticks, legend, counts and button label.
- Mark each message as local, such as a number out of range, or server. The server refuses out-of-range settings before it plans.
- Store it as JSON that both Python and TypeScript tests can read. Trim must reproduce it in T2.2, rename in T3.5 and the rest in T3.1 to T3.4.

**T0.4, Crash tests** (B; T0.1)
- For each writer, stop the process at every step between staging and finish, restart, and assert the folder is either fully old or fully new, with no stray files.
- Writers: image, video and audio edit, revert, strip metadata, batch rename, single rename, move, copy, import, delete, restore, candidate staging and accept, ComfyUI generation, caption save and undo, split, watermark, GIF conversion, export, compatible copy, project save.
- Record today's failures as known, not as targets.

**T0.5, Golden media** (D; T0.1)
- For every writer that renders: store the ffmpeg command, a hash of the decoded frames and sound, the kept metadata, and whether the created and modified times were kept.
- Record the kept or changed file times for every other writer too: candidate accept, move, copy, import and rename.
- Record per platform. Linux files wait for decision 6. Where encoders differ, compare decoded frames within a small stated tolerance.

**Gate 0.** The new tests pass against unchanged production code.

### Wave 1: move everything, change nothing

Agents A and E work; the others read their future packages. Nothing else merges during this wave.

**T1.1, Backend move** (A; gate 0)
- Script the move from the maps. Commit the pure file moves first, then the import rewrite, so Git keeps the history.
- Split `schemas.py` and `constants.py` by `names.tsv`, and apply `symbol-moves.tsv`. That map lists the private helpers a symbol needs in a lower package. Others are imported back from where they stay. Every module keeps its own `logger`.
- Keep local names when importing, such as `from dataforge.engine import store as jobs_store`, so function bodies do not change.
- Watch for:
  - **Paths built from `__file__`** in `data_dir`, `env_file`, `ffmpeg_bin`, `comfy_settings`, `static_site` and `about`. A wrong `data_dir` silently starts an empty database. Define the backend root once and test each path.
  - **Patch targets in strings:** 465 `patch("module.name")` calls. A target must name the module that uses the symbol.
  - **`platform` is also a standard library module.** Import it only as `dataforge.platform`, and never put `backend/dataforge` on `sys.path`.
  - **Test discovery** needs an empty `__init__.py` in every package.
  - **Old Python versions** must still parse `main.py`, `python_version.py` and `scripts/py_version.py` to print the version message. Do not let the formatter modernize them.
  - **Logger names in tests:** `assertLogs("automation.rename_media")` and similar must name the new module.
  - **Paths inside tests:** `sys.path.insert` lines, `parents[2]` in the ComfyUI workflow tests, and the import inside a subprocess string in the skin test.
  - **Scripts** that import backend modules: `check_ffmpeg`, `dev_server`, `e2e_backend`, `generate_types`, `prod_server`, `run_tests` and `sweep_comfy_prompts`.
- Done when the OpenAPI document is identical and the generated files differ only in their banner.

**T1.2, Frontend move** (E; gate 0)
- Script the move from `frontend-moves.tsv`, in the same two commits.
- Rewrite alias and relative imports, dynamic `import()`, `vi.mock` and `importActual` strings, and the worker URL in `useRegexSearch`.
- Done when the test count and the built app's behavior are unchanged.

**T1.3, Layer check** (Lead; T1.1, T1.2)
- Add `scripts/check_layers.py` with the rules of 3.1 and 3.3, for both sides, including imports inside functions. Run it from `run_checks.py` and CI.
- Also fail on circular imports between modules. One exists today and stays in the baseline until T2.1: `platform/db`, `settings` and `preferences`.
- Keep known violations in a baseline file. The check fails on a new violation and on a listed one that no longer exists.
- Expected baseline: 38 backend and 21 frontend imports. A clearly higher number means the move went wrong.

**T1.4, Split shared files** (A; T1.1)
- Split `app/api/media.py` into routes for files, image edits, video edits, audio edits, fills, candidates and previews, and `app/api/operations.py` into starts, previews, ComfyUI presets and the watermark image. URLs stay the same.
- Split `engine/messages.py`, the per-job rules in `engine/outcome.py` and `app/operation_settings.py` by package, with the same stored keys. Pass the rules into `engine/outcome` as arguments; importing the job table there would be circular.

**T1.5, Guidance** (Lead; T1.2, T1.4): correct every path in `AGENTS.md`, the skills and `docs/development.md` that the move changed, because the agents read them from now on.

**Gate 1.** From here on, lanes follow folders.

### Wave 2: foundations

T2.1 lands first, on its own, while D and F start T2.6 and T2.8. The rest follow in parallel. The contracts freeze at the end.

**T2.1, Context and errors** (A; gate 1)
- `app/context.py` constructs the database, event hub, settings, claims, engine and feeds. Routes get it through one FastAPI dependency.
- Below `app`, services arrive as arguments or through `RunContext`. Until a function's own task changes it, today's module functions such as `claim`, `publish` and `get_connection` keep their signatures and ask a temporary accessor for the current context. So this task does not touch their callers. T5.3 deletes the accessor.
- Each package registers its tables, which ends the seven imports from `platform/db.py` into other packages.
- Domain errors carry a code; one handler in `app` maps them. Remove `HTTPException` from `assets` and `library`.
- Clears the circular import in `platform`: `app` loads the saved settings, not `init_db`.

**T2.2, Operations engine** (A; T2.1)
- Split `engine/manager.py` into model, queue, resources, store access and announcing. Keep its locking order and its single save funnel.
- Add `Operation` and its types, the catalog, the generic routes and a first `FolderView` that reads from a plain scan.
- Wrap the 18 other jobs in one temporary adapter, so everything runs through the catalog from day one. T3.9 deletes it.
- Port `trim_video` fully as the pilot, including its server-side plan.
- Generate TypeScript maps from the catalog: `OperationId`, `OperationSettings` and `RememberedSettings`.
- `FolderView` matches the chosen files by name against one scan. Today's path matching alone takes over two seconds for 10,000 files. Give captions, findings and sizes their own cache limits, since they share 20,000 entries now. Send the legend once, not per file.
- Done when the pilot matches its golden plan, and a plan for 10,000 files in a folder already listed answers in under 200 ms.

**T2.3, Companion registry** (B; T2.1)
- Implement `Companion` and derive the rules from today's `companions`, `fingerprint`, `listing`, `transfer`, `delete`, `rename` and `candidates` code.
- Each module declares its own kinds; `app` collects them.
- Write the rules down as a table first and have the reviewer check it, since a wrong rule loses files silently.
- Clears the `assets` imports of `captions`, `review`, `timeline` and `generation`, and the `generation` imports of `review`.

**T2.4, File changes** (B; T2.1, T2.3)
- Implement `Changes`, the journal table, recovery and the sweep.
- Port image edit and revert as the pilot.
- Done when the pilot passes every crash test, plus new ones for:
  - a failure inside recovery itself
  - a file changed by another program after the crash
  - a missing drive, a slow drive, and another drive under the same letter
  - a lost database
  - a renumbering that reuses its own names, stopped at every step
  - a move between drives, and a drive that rounds times to two seconds
  - a change started while its folder still has open rows
  - the old version running in between, and opening the folder afterwards

**T2.5, Compute pool** (D; T2.1)
- Implement the pool and use it for the Auto-adjust analysis as the pilot.
- A crashed worker fails its file, not the app, and the pool restarts. Shutdown and dev reload leave no process behind, on Windows and Linux.
- Done when results equal the in-process ones and speed for one file is not worse.

**T2.6, Parity cases** (D; gate 1)
- Extend `generate_types.py`, which already does this for color, with cases for size fit, crop rounding, placement, fades, keyframes and ducking.
- Move the Python and TypeScript versions of those rules into small pure files with no drawing or ffmpeg code.
- Two differences are known and decided:
  - When a clip's fade in and fade out overlap, the preview shows the lower level and the export multiplies them. **The export changes to match the preview**, for picture and sound.
  - The export caps the long side at 7680 pixels, and the dialog's figure does not. **The dialog changes to show the capped size**, and its file size estimate follows.
- For each, write the failing test first, then log it in `changes.md` and update the golden media it affects.
- Python has no fade function, so compare fades with rendered output.
- Do not pick a side for any other difference. The lead asks the user, since either choice changes a result.

**T2.7, Operation UI contract** (E; T2.2)
- Add `defineOperation`, the registry and a job sheet that renders from it. Port `trim_video`.
- The sheet shows the server's plan. It keeps the last answer on screen while a new one loads, and checks number ranges locally.

**T2.8, Stores, overlays, commands** (F; gate 1)
- Add the stores, including the one for search and filters that Review and Statistics also read, and the overlay host. Move one dialog as the pilot.
- Add `Command` and rebuild the palette's navigation section from it.
- Together with T3.13, clears the eight imports that break the layering around the palette and gallery selection.

**T2.9, Direct run pilot** (D; T2.2)
- Move the timeline export's run handling onto `start_direct`: preparing, thread, progress, list, cancel, limits and notices. Its rendering stays as it is until T3.8.

**T2.10, Contract check** (Reviewer; T2.2 to T2.9)
- Before the freeze, write each of the 19 operations, the fills and the single-file edits as an empty `Operation` with its real settings and flags. Do the same for `OperationUi` with ComfyUI and one caption job, and for `Command` with one row of every palette section. Anything that does not fit changes the contract now.

**Gate 2.** The user may want to look at the pilot here. The contracts are frozen.

### Wave 3: adoption

**T3.1, Caption operations** (C; gate 2): auto-caption, set, replace, edit, verify, lint, backup, restore.
**T3.2, Review operations** (C; gate 2): find duplicates, check quality.
**T3.3, Editing operations** (D; gate 2): auto-adjust, resize, split, watermark, strip metadata.
**T3.4, Generation operations** (C; gate 2): ComfyUI run, LoRA showcase.

For each one:
- One file holds settings, plan, run, verdict and memory. T1.4 already moved its messages and remembered settings into the package.
- It matches its golden plan and its existing tests.
- The appendix lists what is special about each.

**T3.5, Library writers** (B; gate 2)
- Batch rename as an operation, and single rename, move, copy, import, delete and restore through `Changes`.
- The rename journal file stays in the dataset folder, in today's format. The temporary names are only numbers, so it is the one record of the original names. `changes.sweep` reads it, which also repairs a rename whose drive was missing at the restart.
- Batch rename matches its golden plan.

**T3.6, Content writers** (C; T3.1, T3.4): caption saves, finding files and candidate accept and reject through `Changes`. Caption undo keeps its own records.

**T3.7, Edits as runs** (D; T3.3)
- Audio and video edits, strip metadata, split, watermark and GIF conversion through `Changes`.
- Single-file edits and fills become direct runs with shared progress and cancel. The edit request still answers when the edit is done.

**T3.8, Timeline runs** (D; T2.4, T2.6)
- Compatible copies become direct runs, as exports did in T2.9. Titles and frame previews stay plain requests. Publishing goes through `Changes`.
- Export and single-file rendering share one set of ffmpeg stage builders. Their scaling flags and rounding differ today; keep those as parameters, so no output changes.

**T3.9, Remove the old engine path** (A; T3.1 to T3.8 and T3.10)
- Delete `app/legacy_operations.py`, `JobSpec`, `RunContext.legacy_params`, `Job.raw_params`, the 19 start routes (`app/api/operation_starts.py`), the separate preview routes (`app/api/operation_previews.py`), unused per-job request/preview wire models, per-job recovery hooks (`Operation.recover`), `OperationCatalogEntry.has_sample` (superseded by `sample_mode`), and legacy `JobManager` attribute aliases.
- Workflows validate their steps through the `Catalog` protocol.
- One event type for run progress replaces the four current ones. T3.11 and T3.12 switch their readers in the same merge.
- If `jobs` table columns or stored preferences change, update the schema cleanly without runtime migration shims and record the one-time SQL/steps in `migrations.md`.

**T3.10, Operation forms** (E; T2.7, and per form its backend task)
- One file per operation under `features/operations/forms/`. Delete the two `JobFormsGroup` files, `JobFormSwitch`, `jobSheetRegistry`, and all `LegacyOperationId` / legacy form helpers in `registry.ts`.
- Read `sample_mode` directly (removing `has_sample` usage).
- The workflow editor and its step summaries read the registry.

**T3.11, Activity** (E; T3.10, merges with T3.9)
- One live list for jobs, exports and external training. Split `JobsContext` into queries, actions and the panel store.
- Keep the merge by revision and the "New" marker rules.

**T3.12, Edit sessions** (F; T3.7, merges with T3.9)
- One controller for image, video and audio, with small adapters for each. Keep the frame-driven playback loop and the draft history.

**T3.13, Commands everywhere** (F; T2.8)
- Palette, toolbar, card actions, selection bar and shortcuts read one list. Delete `buildQuickActionItems` and the temporary `PALETTE_BOUND_SHORTCUTS` fallback in `useCommandShortcuts.ts`.
- Compare the palette's rows, order and disabled reasons with a snapshot taken before the task.

**Gate 3.** Adding an operation now takes one file per side and its registration. Prove it with a throwaway operation, then drop it.

### Wave 4: one live view per folder

**T4.1, Snapshots and facets** (B; gate 3)
- Build the snapshot service. Each module supplies its facet. Listing, counts, starred view, watching and plans read from it.
- Delete the separate summary cache. The remembered signatures stay until T4.2, because the client still asks for changes by fingerprint.
- Done when golden answers match and opening a 10,000-file folder is not slower than the baseline, cold or warm.

**T4.2, Sync by revision** (B and E, one task pair; T4.1)
- Folder updates carry a revision and a delta. Remove the fingerprint exchange, the server's remembered signatures and the client's owed-recount keys.
- Test a restart, a dropped event, two tabs, and a change that lands during a request.

**T4.3, Grouped gallery items** (E alone; T4.2)
- Change the item to `file`, `caption`, `edit`, `review`, `candidate` and `model` groups with a scripted rewrite on both sides.
- Other frontend tasks pause until it is merged.

**Gate 4.**

### Wave 5: shell and cleanup

**T5.1, Viewer** (F; gate 4): split `GalleryItemDialog` into stage, inspector and actions. Review shares only the media stage. It has no editor of its own and must not get one.

**T5.2, Shell** (F; T5.1): each workspace composes itself from stores and queries. `useAppWorkspace` is gone and `AppContent` only lays out the frame.

**T5.3, State** (A; gate 4): move the remaining module-level state into the context. Only the memo caches named in 3.1 stay. Delete the accessor of T2.1 (`platform/context.py`) and every temporary module-level `current_*`/`set_default_*`/`_fallback_*` shim. Tests build a fresh context instead of clearing globals.

**T5.4, Zero baseline and legacy sweep** (E + Lead; T5.1 to T5.3): clear the last links between entities, such as `preferences` into `asset` and `operation`, delete the baseline file and its support from `scripts/check_layers.py`, and run a final dead-code and legacy-shim sweep across both backend and frontend so zero legacy compatibility code remains.

**T5.5, Documentation** (Lead; T5.4)
- Describe the finished architecture in `docs/development.md`, `AGENTS.md`, `.github/copilot-instructions.md` and the skills in `.agents/skills/`.
- Add short guides: a new operation, a new companion file, a new facet, a new trainer.
- Changelog entries only for effects a user can notice.

**T5.6, Acceptance** (Lead and reviewer; T5.5): section 8.

## 7. Where each remaining violation goes

| Imports | From | Cleared by |
| --- | --- | --- |
| 23 | `engine/manager` into every operation, their wire types and caption undo | T2.2, T3.9 |
| 7 | `platform/db` into the table owners | T2.1 |
| 6 | `assets` into captions, review, timeline and generation | T2.3 |
| 2 | `generation/candidates` into review | T2.3 |
| 8 | Frontend: palette and gallery selection | T2.8, T3.13 |
| 13 | Frontend: links between entities, and shared editing controls | T3.10 to T3.12, T5.4 |

## 8. Final acceptance

| Measure | Before | After |
| --- | --- | --- |
| Production files naming one job type (`trim_video`) | 19 | 2 and the registrations |
| Layer violations, backend and frontend | 38 and 21 | 0 and 0 |
| Per-job start routes | 19 | 0 |
| Job types with their own recovery function | 7 | 0 |
| Modules holding locks or caches at module level | 27 | 4 |
| Modules outside `app` raising HTTP errors | 4 | 0 |

The work is finished when all of this holds:

- The table above is met, and full checks with `--e2e` pass on Windows, and on Linux in the way decision 6 settles. Until then, Linux counts as untested.
- Golden answers, plans and media match, except for logged differences.
- Every crash test passes, including those that failed at the start.
- Zero legacy code, temporary bridges, compatibility shims, dual wire fields, or unused routes/types remain in production code. Any needed one-time migration for existing local data is documented in `migrations.md` to run once by hand on this machine.
- Opening a folder, scrolling, starting a job and exporting are not slower than the baseline.
- The reviewer has ticked `acceptance.md` against the running app with throwaway data and stand-in services.
- The user has tried it on a copy of the database (after running any steps in `migrations.md`) and one copied folder, and decides about merging into `main`.

## 9. Risks

| Risk | What limits it |
| --- | --- |
| The file-change layer damages originals | Crash tests come first, recovery acts only on files it recognizes, one pilot, copies only until the user's trial |
| A render changes slightly and nobody notices | Golden media from T0.5 at every gate |
| Moved files hide a behavior change | Wave 1 changes no logic, and the API document must be identical |
| Server plans feel slower than today's instant preview | The 200 ms target, and the last plan stays visible while loading |
| Agents overwrite each other | Lanes follow folders, and the lead owns the shared files |
| Work stops halfway | Every gate leaves a complete, working app |

## Appendix: operations

"Per file" runs through `per_file`. CPU means it holds a compute slot for the whole run.

| Operation | Package | Shape | Needs | Special cases |
| --- | --- | --- | --- | --- |
| `auto_caption` | captions | Per caption | Vision | Reads `.sysprompt`; text and Ideogram formats; undo |
| `set_captions` | captions | Per caption | | Undo; `overwrite` is never remembered |
| `replace_captions` | captions | Per caption | | Bounded regex; undo; optional backup |
| `edit_captions` | captions | Per caption | Vision | Sample calls the model; reads `.sysprompt` only when placed; undo |
| `verify_captions` | captions | Per file | Vision | Writes only its own findings key |
| `check_caption_rules` | captions | Per file | | Reads `.captionrules`; writes only its own findings key |
| `backup_captions` | captions | Per caption | | Writes `.backup/` |
| `restore_captions` | captions | Per file | | Undo; may write a shadowed `.json` |
| `find_duplicates` | review | Per file, then groups | CPU | Groups need every hash first |
| `check_quality` | review | Per file | CPU | Records file state before analysis |
| `auto_adjust` | editing | Per file | CPU | Edit record; original kept |
| `resize` | editing | Per file | CPU | Edit record; original kept; can reset |
| `trim_video` | editing | Per file | CPU | Edit record; trims on frame boundaries; can reset |
| `split_video` | editing | Per file | CPU | Writes `clips/`; refused inside it |
| `watermark` | editing | Per file | CPU | Writes `watermarked/`; stored PNG |
| `strip_metadata` | editing | Per file | | No undo; keeps the edit record valid; its temporary name is a marker inside the stem |
| `batch_rename` | library | Whole scope | | Two passes; no undo; last step only |
| `comfy_run` | generation | Per file, or generates | ComfyUI | Edit or make new; settings remembered per preset |
| `comfy_showcase` | generation | Generates | ComfyUI | Never a workflow step; optional sheet |

Direct runs, without history: image, video and audio edits, fills, GIF conversion, timeline exports and compatible copies. Exports and fills return at once; the others are waited for.
