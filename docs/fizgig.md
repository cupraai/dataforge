# Fizgig

[Documentation](README.md)

DataForge shows the runs of [Fizgig](https://github.com/shootthesound/Fizgig) under **Activity > Training**, beside AI-Toolkit's runs. You start and configure runs in Fizgig, which does the training and owns the outputs; DataForge follows them and can stop them. Install and run Fizgig separately.

- [Connect Fizgig](#connect-fizgig)
  - [Variables](#variables) · [Shared paths](#shared-paths)
- [Monitor](#monitor)
- [Stop a run](#stop-a-run)
- [Troubleshooting](#troubleshooting)

## Connect Fizgig

1. Start Fizgig on **this computer**, as the desktop app or with `--web`, **without a web password**.
2. Open **Settings > Integrations > Training**.
3. Enter its origin in **Fizgig URL**. The default is `http://127.0.0.1:8081`; Fizgig moves to the next free port when 8081 is taken, and its window or console shows the one it uses.
4. Use **Test connection**.

### Variables

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `FIZGIG_BASE_URL` | `http://127.0.0.1:8081` | Settings > Integrations > Training | Fizgig's web UI origin |

Environment changes need a restart, and a value saved in Settings wins; see [How settings are loaded](configuration.md#how-settings-are-loaded).

### Shared paths

DataForge reads runs from Fizgig's web UI and samples from Fizgig's output folder, so both must run on the same computer:

- **This computer only.** Fizgig without a password answers only `localhost`, `127.0.0.1`, or `[::1]`.
- **Output folder.** DataForge needs filesystem access to Fizgig's output folder to show samples.

A password-protected Fizgig, or one on another machine or a pod, is not supported.

## Monitor

**Activity > Training** has a **Fizgig** section while Fizgig has a run. It shows the current run (status, stage such as caching, step and epoch, loss, time remaining, model), its loss graph, a paused run, queued runs with Fizgig's reason when its queue is on hold, and the latest epoch's previews, refreshed every 10 seconds. Click a run to open its dataset folder.

- **Samples.** Previews made before the first epoch read **Samples before training**. Of a strength sweep, the full-strength preview is shown.
- **Caption jobs** in Fizgig's queue are left out.
- **Keep-alive.** While DataForge is open, it asks Fizgig for the run every 2 seconds. Fizgig counts that as an open page, so a Fizgig running in the browser does not shut itself down.

Checkpoints and samples stay in Fizgig's output folder. DataForge keeps no history of Fizgig runs; they leave the list when they end. Open a folder with `.safetensors` files to inspect them in the [Models section](user-guide.md#model-files), or copy one into ComfyUI to [showcase it](comfyui.md#showcases).

## Stop a run

**Stop** keeps the training done so far wherever it can. Its tooltip says **Stop job and save checkpoint** when it saves first (or for a paused run, which keeps its saves), and **Stop job** when it does not:

- **Training.** DataForge asks Fizgig to save a checkpoint after the next step (`<name>-step<step>.safetensors` in the output folder), waits until it is written, then stops the run. The run shows **Saving checkpoint** until it stops.
- **Caching or starting.** Nothing is trained yet, so the run stops at once.
- **Paused.** The run ends and keeps its saves, so **Continue** in Fizgig can carry it on later.
- **Queued.** The run is taken off Fizgig's queue.
- **Fine-tunes and RefMod.** These have no **Save now** in Fizgig either: a fine-tune saves only at whole rotations, and RefMod makes its mod in one go. **Stop** stops the run at once; a fine-tune keeps the rotations it has saved.

If Fizgig does not write the checkpoint within a few steps, or within 30 minutes, DataForge says so and leaves the run training rather than stopping it unsaved.

## Troubleshooting

- **Fizgig offline.** **Activity > Training** shows no Fizgig section. Start Fizgig or check its URL under **Settings > Integrations > Training**; **Test connection** says what is wrong.
- **Not a Fizgig server.** Something else answers at the address. Check the port Fizgig reports.
- **Fizgig only answers addresses on this computer.** Use `127.0.0.1` or `localhost` in **Fizgig URL**.
- **Fizgig asks for a password.** Remove the web password in Fizgig's settings; DataForge connects without one.
- **No samples.** Check that the run has reached an epoch with previews, and that DataForge can read Fizgig's output folder.
