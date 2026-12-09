# Follow AI-Toolkit training runs

[Documentation](README.md)

DataForge shows the runs of [Ostris AI-Toolkit](https://github.com/ostris/ai-toolkit) in the jobs drawer, beside its own jobs and Fizgig's. You start and configure runs in AI-Toolkit, which does the training and owns the outputs; DataForge follows them and can stop them. Install and run AI-Toolkit separately.

- [Connect AI-Toolkit](#connect-ai-toolkit)
  - [Variables](#variables) · [Shared paths](#shared-paths) · [Database location](#database-location)
- [Train on a DataForge folder](#train-on-a-dataforge-folder)
- [Monitor](#monitor)
- [Stop a run](#stop-a-run)
- [Troubleshooting](#troubleshooting)

## Connect AI-Toolkit

1. Start AI-Toolkit.
2. Open **Settings > Integrations**.
3. Enter its origin in **AI-Toolkit URL**. The default is `http://127.0.0.1:8675`.
4. Use **Test connection**, then **Save**.

### Variables

| Variable | Default | Where to set | Effect |
| --- | --- | --- | --- |
| `OSTRIS_BASE_URL` | `http://127.0.0.1:8675` | Environment or Settings | AI-Toolkit's HTTP(S) origin |
| `OSTRIS_TOOLKIT_ROOT` | unset | Environment only | AI-Toolkit's installation folder, where **Stop** looks for its database |

- **Restart.** Environment changes need a restart.
- **Settings win.** A URL saved in Settings wins over `.env`; **Reset**, then **Save**, removes it.

### Shared paths

DataForge reads runs from AI-Toolkit's API, but their samples, loss, and stop state from its files, so it needs filesystem access to:

- **Training folder.** To show samples and the loss graph.
- **Database.** AI-Toolkit's `aitk_db.db`, to stop a running job.

A reachable API on another machine is not enough without those shared paths.

### Database location

**Stop** looks for the database beside the training folder. If it is elsewhere, set AI-Toolkit's installation folder in `.env` and restart DataForge:

```dotenv
OSTRIS_TOOLKIT_ROOT=C:\AI-Toolkit
```

- **Lookup only.** This only helps DataForge find that file; it does not start the service or change its address.
- **Absolute path.** Prefer an absolute path; a relative one resolves against the server's working directory, normally `backend/`.

## Train on a DataForge folder

A DataForge folder can be an AI-Toolkit dataset as it is: the media and the captions beside them.

- **Caption files.** AI-Toolkit reads one caption extension per dataset, set by `caption_ext`: `txt`, or `json` for a folder captioned only by `.json` files. Keep one kind per folder.
- **Subfolders.** AI-Toolkit reads subfolders too, except those starting with a dot, so `staging/`, `clips/`, and `watermarked/` are trained on: empty or move them first.

## Monitor

The jobs drawer has an **AI-Toolkit** section while AI-Toolkit has a run:

- **The current run.** Status, AI-Toolkit's status message, step, time remaining, the model, and a link to the dataset folder.
- **Loss graph.** The run's loss by step: each point faint, the smoothed trend on top. Hover it to read a step's loss. It reads `loss_log.db` in the run's training folder, as AI-Toolkit's own loss graph does.
- **Queued runs.** Listed after the current one, in AI-Toolkit's queue order.
- **Samples.** The previews of the latest sample step, one per prompt, refreshed every 10 seconds. Queued runs have none yet.

**Outputs.** AI-Toolkit reads the dataset itself and writes checkpoints and samples to its configured training folder.

- Checkpoints and samples stay in AI-Toolkit's training folder; DataForge shows the samples but keeps no history of AI-Toolkit runs, which leave the drawer when they end.
- Open a folder with `.safetensors` files to inspect them in the gallery's [Models section](user-guide.md#model-files), or copy one into ComfyUI to [showcase it](comfyui.md#showcases).

## Stop a run

**Stop** keeps the training done so far wherever it can. Its tooltip says **Stop job and save checkpoint** when it saves first, and **Stop job** when it does not:

- **Training.** DataForge asks AI-Toolkit to save a checkpoint after the next step (`<name>_<step>.safetensors` in the run's training folder, the step padded to nine digits), waits until it is written, then stops the run through AI-Toolkit's [database](#database-location). The run shows **Saving checkpoint**, then **Stopping**, which can take a moment.
- **Queued.** Nothing is trained yet, so the run is taken off AI-Toolkit's queue at once.

If AI-Toolkit does not finish the save within 30 minutes, DataForge says so and leaves the run training rather than stopping it unsaved.

## Troubleshooting

- **AI-Toolkit offline.** The jobs drawer shows no AI-Toolkit section. Start AI-Toolkit or check its URL under **Settings > Integrations**.
- **Stop cannot find the database.** The checkpoint is saved, but the run keeps training. Set `OSTRIS_TOOLKIT_ROOT` (see [Database location](#database-location)), or stop the run in AI-Toolkit.
- **No samples.** Check that the run's configuration enables sampling, that the run has reached a sample step, and that DataForge can read AI-Toolkit's training folder.
