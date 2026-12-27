# Target architecture baseline (T0.1)

Captured on `2026-12-27` from `refactor/target-architecture` branched at `main` commit `c9b8c81b` (`Small list background fix`). `main` had not moved past `c9b8c81b`, so all four companion maps (`backend-moves.tsv`, `frontend-moves.tsv`, `symbol-moves.tsv`, `names.tsv`) apply as generated.

## Environment

| Tool | Version / path |
| --- | --- |
| OS | Windows |
| Python | `3.14.11` (`backend/.venv/Scripts/python`) |
| Node.js | `v26.15.1` (`.node/node.exe`) |
| FFmpeg | `9.0.2-essentials_build-www.gyan.dev` (`.ffmpeg/bin/ffmpeg.exe`) |

## Suite counts, coverage, and run times

Command: `backend/.venv/Scripts/python scripts/run_checks.py --e2e`

| Step | Result | Duration | Count |
| --- | --- | --- | --- |
| Generate API types | Pass | 2.1s | — |
| Backend format + lint | Pass | 0.2s | — |
| Backend typecheck | Pass | 0.6s | — |
| Frontend oxlint | Pass | 2.2s | — |
| Frontend Oxfmt | Pass | 0.4s | — |
| Frontend typecheck | Pass | 1.3s | — |
| Theme colors | Pass | 0.1s | — |
| Design tokens | Pass | 0.1s | — |
| Transitions | Pass | 0.1s | — |
| Focus rings | Pass | 0.1s | — |
| Comments | Pass | 2.0s | — |
| Backend tests | Pass | 2m 31s | 3,328 tests |
| Frontend tests | Pass | 47.6s | 3,747 tests |
| Frontend E2E tests | Pass | 9.4s | 1 test |
| **Total** | **Pass** | **3m 37s** | **7,076 tests** |

| Side | Coverage | Covered / total lines |
| --- | --- | --- |
| Backend | `92.8%` | `22,988` of `24,783` |
| Frontend | `89.0%` | `22,960` of `25,811` |

## OpenAPI document and generated file hashes

Canonical OpenAPI snapshot (`json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n"`):

- File: `.agents/plans/target-architecture/openapi.json`
- Paths: `150`
- Component schemas: `370`
- SHA-256: `3bd5274801dd855a14fbde0b15188b39d6cb4abb78b2b0f987c03ca6efe132a9`

Generated files (`scripts/generate_types.py`):

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `frontend/src/shared/types.ts` | `74,083` | `c8eba7bce99ce30428c5f43bef522bcf383bd3cb24917d8bb22047fd42c3fba6` |
| `frontend/src/shared/constants.ts` | `9,192` | `d8e39d8a282a31dd1ad02a04b9b2a4b1dc4c18ef57ae64dcfe874fe878a34e44` |
| `frontend/src/shared/wireGuards.ts` | `12,703` | `da9057b3d9f67e7823fd5a321312b2388c9573b4ccaeff1e411a5a8b6acd0489` |
| `frontend/src/test/colorAdjustCases.ts` | `98,472` | `d638392b3db21c151e6ad55400c02d4ed92352aae6e1803ab12f60815cec7a91` |

## Speed benchmark

Repeatable scripts (isolated temp DB, temp cache, isolated ports, temp copy of `sample_media/`, deterministic generated 10,000-image folder with 6,000 `.txt` captions):

- `.agents/plans/target-architecture/benchmark_baseline.py`
- `.agents/plans/target-architecture/benchmark_ui.mjs`

Command: `backend/.venv/Scripts/python .agents/plans/target-architecture/benchmark_baseline.py`

### `sample_media/` (8 items)

| Metric | Baseline |
| --- | --- |
| API open (cold) | `83.6 ms` |
| API open (warm, median of 3) | `7.8 ms` |
| API changes unchanged (warm, median of 3) | `29.9 ms` |
| UI open in Chromium (cold) | `1438.1 ms` |
| UI open in Chromium (warm reload) | `601.8 ms` |
| UI scroll (10 steps over `230 px`) | `162.1 ms` total (`16.2 ms` avg, `17.8 ms` p95, `17.8 ms` max) |
| Start job (`check_caption_rules`, whole folder) | `28.5 ms` |
| Timeline export (`sample.video-project.json`) start | `87.8 ms` |
| Timeline export total (to finished MP4, `1,223,019` bytes) | `997.7 ms` |

### Generated 10,000-file folder (10,000 JPEGs + 6,000 `.txt` captions)

| Metric | Baseline |
| --- | --- |
| Fixture generation (setup) | `3978.3 ms` |
| API open (cold) | `2467.3 ms` |
| API open (warm, median of 3) | `587.5 ms` |
| API changes unchanged (warm, median of 3) | `317.3 ms` |
| UI open in Chromium (cold) | `6142.3 ms` |
| UI open in Chromium (warm reload) | `3215.7 ms` |
| UI scroll (20 steps over `795,404 px`) | `1178.9 ms` total (`58.9 ms` avg, `108.0 ms` p95, `108.0 ms` max) |
| Start job (`check_caption_rules`, whole folder) | `187.4 ms` |
| Start job (`check_caption_rules`, explicit 10,000 paths) | `945.7 ms` |
| Job preview (`replace_captions`, explicit 10,000 paths) | `3003.7 ms` |

## Acceptance checklist

- Written to `.agents/plans/target-architecture/acceptance.md` from `docs/user-guide.md` and `docs/video-editor.md`.

## Fresh-worktree reproducibility

Verified from a fresh detached worktree at `refactor/target-architecture` with junction links to `backend/.venv`, `frontend/node_modules`, `.node`, and `.ffmpeg` (all four junctions unlinked individually via `cmd /c rmdir` prior to `git worktree remove`):

- `scripts/generate_types.py` reproduces all four generated files with identical SHA-256 hashes.
- `app.openapi()` reproduces `openapi.json` with identical SHA-256 hash.
- `scripts/run_checks.py --lint-only` passes.
- `.agents/plans/target-architecture/benchmark_baseline.py` runs end-to-end and reproduces all metrics.
