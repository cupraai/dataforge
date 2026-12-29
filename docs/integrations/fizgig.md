# Fizgig

[Documentation](../README.md)

Follow and stop [Fizgig](https://github.com/shootthesound/Fizgig) training runs under **Activity > Training** alongside AI-Toolkit runs. You start and configure runs inside Fizgig (which performs training and stores checkpoints); DataForge monitors progress, loss, and epoch previews, and can stop runs cleanly.

- [Connect Fizgig](#connect-fizgig)
  - [Variables and local requirements](#variables-and-local-requirements)
- [Monitor runs](#monitor-runs)
- [Stop a run](#stop-a-run)
- [Troubleshooting](#troubleshooting)

## Connect Fizgig

1. Start Fizgig **on the same computer as DataForge** (desktop app or `--web`), **without a web password**.
2. Open **Settings > Integrations > Training** (`Ctrl+,`).
3. Enter Fizgig's origin in **Fizgig URL** (default `http://127.0.0.1:8081`—if `8081` is busy, Fizgig binds the next free port and prints it in its window or console).
4. Click **Test connection**.

### Variables and local requirements

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `FIZGIG_BASE_URL` | `http://127.0.0.1:8081` | Settings > Integrations > Training | Fizgig's local loopback HTTP(S) origin |

Environment changes require a restart; a value saved in Settings takes precedence over `.env` (see [How settings are loaded](../reference/environment.md#how-settings-are-loaded)).

> [!IMPORTANT]
> **Local computer only, no web password.** `FIZGIG_BASE_URL` accepts **only loopback addresses** (`127.0.0.1`, `localhost`, or `[::1]`) and DataForge needs local (non-UNC) filesystem access to Fizgig's output folder to display sample previews. Password-protected Fizgig instances, remote machines, and cloud pods are not supported.

## Monitor runs

While Fizgig has an active, paused, or queued run, **Activity > Training** shows a **Fizgig** section with:

- Current run status, stage (such as caching or training), step and epoch, loss, estimated time remaining, and model name.
- Live loss graph (with a green dot marking the lowest loss so far).
- Any paused run, queued runs (including Fizgig's hold reason when paused), and the latest epoch's sample previews, refreshed every 10 seconds.

Click any run to open its dataset folder in DataForge.

- **Pre-training and sweep samples.** Previews created before epoch 1 are labeled **Samples before training**. Strength sweeps display the full-strength preview.
- **Caption jobs ignored.** Fizgig's internal captioning jobs are filtered out of the training list.
- **Keep-alive polling.** While any DataForge browser tab is open, DataForge polls Fizgig every 2 seconds (5 seconds when idle), which Fizgig counts as an open page so browser-hosted Fizgig sessions do not auto-shutdown.

Checkpoints and samples stay in Fizgig's output folder (DataForge keeps no history once runs finish). Open your output folder in DataForge to inspect `.safetensors` files under [Model files](../guides/gallery.md#model-files), or copy a LoRA into ComfyUI to [showcase it](comfyui.md#lora-showcases).

## Stop a run

Clicking **Stop** asks for confirmation first and clearly states whether a checkpoint will be saved (**Stop job and save checkpoint** vs. **Stop job**):

| Run state / type | Stop behavior |
| --- | --- |
| **Training (LoRA)** | Requests a checkpoint after the next step (`<name>-step<step>.safetensors`), waits until written (aborting unsaved if 3 steps pass without a save or 30 minutes elapse), then stops the run (up to 5 minutes) |
| **Paused** | Ends the run while preserving its saved checkpoints so **Continue** in Fizgig can resume later |
| **Caching or starting** | Stops immediately (nothing trained yet) |
| **Queued** | Removes the run from Fizgig's queue |
| **Fine-tunes & RefMod** | Stops immediately without an on-demand save (fine-tunes keep completed rotations; RefMod builds its mod in one pass) |

> [!WARNING]
> If a LoRA training run fails to save within 3 steps or 30 minutes, DataForge reports the timeout and leaves training running rather than stopping unsaved. For **fine-tunes**, **RefMod**, or any run whose dialog says **Stop job** (without saving), progress since the last rotation or save is lost.

## Troubleshooting

- **No Fizgig section in Activity > Training.** Start Fizgig or check its port in **Settings > Integrations > Training** using **Test connection**.
- **Not a Fizgig server.** Another local service is listening on that port—verify the exact port Fizgig reports on startup.
- **Loopback address rejected.** Use `http://127.0.0.1:<port>` or `http://localhost:<port>` in **Fizgig URL**.
- **Fizgig asks for a password.** Disable the web password in Fizgig's settings; DataForge only connects without a password.
- **No sample previews.** Verify the run has reached an epoch that outputs previews and that Fizgig's output directory is a readable local (non-UNC) path.
