# DataForge documentation

New to DataForge? Start with [Getting started](getting-started.md) to install and open `sample_media/`, then follow the guides below and drill down into detailed reference pages whenever you need exact settings, limits, or environment variables.

## Documentation map

### 1. Start here

| Page | What it covers |
| --- | --- |
| [Overview](../README.md) | High-level summary, quick start, optional services, and data privacy |
| [Getting started](getting-started.md) | Hardware/software requirements, install, launcher flags, updating, and startup troubleshooting |

### 2. Core dataset guides

| Page | What it covers |
| --- | --- |
| [Gallery & organization](guides/gallery.md) | Workspace layout, search, filters, range histograms, Starred, Statistics, file ops, and `.safetensors` models |
| [Captions & instructions](guides/captions.md) | Manual & Ideogram JSON editing, `.sysprompt`, `.captionrules`, caption backups, and undo |
| [Review workspace](guides/review.md) | Unified Review tab for Caption issues, Duplicates, Quality findings, and ComfyUI Candidates |
| [Editing media](guides/media-editing.md) | Image, video, and audio quick editors, Color & Auto-adjust, Effects, Masks, Generative fill, and batch media tools |
| [Jobs & workflows](guides/automation.md) | Job sheet, scope rules, Activity & queues, multi-step workflows, and complete job reference |

### 3. Video editor

| Page | What it covers |
| --- | --- |
| [Overview & editing](video-editor/index.md) | Projects, Source monitor, tracks, Trim/Ripple/Roll, gaps, markers, titles, keyframes, audio mixing, and preview tools |
| [Settings, export & reference](video-editor/reference.md) | Frame/rate presets, exact timecodes, supported sources, H.264 copies, versions, missing files, export & loudness, limits, and shortcuts |

### 4. Studio

| Page | What it covers |
| --- | --- |
| [Overview & storyboarding](studio/index.md) | Projects, references shelf, `@` mentions, parts, rendering takes, Focus comparison, Story playback, and video editor handoff |
| [Render settings, workflows & reference](studio/workflows-and-settings.md) | Shared & per-prompt settings, multi-workflow stories, tag vs description resolution, naming templates, `.take.json`, conflicts, limits, and shortcuts |

### 5. Integrations

| Page | What it covers |
| --- | --- |
| [Vision models](integrations/vision-models.md) | Connect OpenAI-compatible servers / llama.cpp, tested models, thinking levels, sampling profiles, media pixel budgets, and troubleshooting |
| [ComfyUI](integrations/comfyui.md) | Connect ComfyUI, edit media & review candidates, generate media, LoRA showcases & sheets, workflow maps, and embedded workflows |
| [ComfyUI presets & fill setup](integrations/comfyui-presets.md) | Authoring API-format presets (`DataForge` node titles, references, custom inputs) and installing Qwen-Image 2.1 generative fill |
| [AI-Toolkit](integrations/ai-toolkit.md) | Connect AI-Toolkit, dataset prep, live monitoring, stopping with a checkpoint, and troubleshooting |
| [Fizgig](integrations/fizgig.md) | Connect Fizgig locally without a password, live monitoring, stop rules, and troubleshooting |

### 6. Detailed reference & configuration

| Page | What it covers |
| --- | --- |
| [Settings dialog & defaults](reference/settings.md) | Every Settings page, live validation, reset behavior, and remembered job dialog options |
| [Environment, server & sensors](reference/environment.md) | Complete `.env` reference, precedence rules, network security guard, storage/retention/logging, privacy, and Windows hardware sensors |
| [Supported formats & files](reference/formats-and-files.md) | Format capability matrix, `.safetensors` model inspection, every sidecar & replacement rule, app data paths, and hidden folders |
| [Keyboard shortcuts](reference/shortcuts.md) | Every shortcut across Gallery, Inspector, Review, Quick editors, Video editor, and Studio |

### 7. Contributors & legal

| Page | What it covers |
| --- | --- |
| [Development](development.md) | Layered architecture, extension guides, hot reload, generated code, checks, CI, and versioning |
| [Third-party notices](THIRD_PARTY_NOTICES.md) | License attributions for bundled third-party assets |
| [Security policy](../SECURITY.md) | Reporting vulnerabilities and local data handling |

## Find a topic

| I want to... | Read |
| --- | --- |
| Install, run, or update DataForge | [Install and run](getting-started.md#install-and-run), [Stop, restart, and update](getting-started.md#stop-restart-and-update) |
| Choose and connect a vision model | [Vision models](integrations/vision-models.md#connect-a-vision-model), [Tested models](integrations/vision-models.md#tested-models) |
| Tune caption detail or fix GPU memory/context errors | [Media input budgets](integrations/vision-models.md#media-input-budgets), [Vision troubleshooting](integrations/vision-models.md#troubleshooting) |
| Write a system prompt or local caption rules | [Folder instructions](guides/captions.md#folder-instructions), [Caption rules](guides/captions.md#caption-rules) |
| Edit Ideogram 4 / 4.6 JSON captions and bounding boxes | [JSON and Ideogram captions](guides/captions.md#json-and-ideogram-captions) |
| Remove or replace part of an image with generative fill | [Generative fill](guides/media-editing.md#generative-fill), [Generative fill setup](integrations/comfyui-presets.md#generative-fill-setup) |
| Inspect LoRA or other `.safetensors` files | [Model files](guides/gallery.md#model-files) |
| Edit a multi-track timeline and export MP4 | [Video editor](video-editor/index.md), [Export video](video-editor/reference.md#export-video) |
| Storyboard prompts with shared references in ComfyUI | [Studio](studio/index.md), [Render settings & workflows](studio/workflows-and-settings.md) |
| Generate new media or compare trained LoRAs | [Generate media](integrations/comfyui.md#generate-media), [LoRA showcases](integrations/comfyui.md#lora-showcases) |
| Write a custom ComfyUI preset with reference slots | [Write a preset](integrations/comfyui-presets.md#write-a-preset) |
| Monitor AI-Toolkit or Fizgig training runs | [AI-Toolkit](integrations/ai-toolkit.md), [Fizgig](integrations/fizgig.md) |
| Change ports, storage paths, retention, or logging | [Server, storage, and logging](reference/environment.md#server-storage-and-logging) |
| Show CPU temperature and power on Windows | [Hardware sensors on Windows](reference/environment.md#hardware-sensors-on-windows) |
| Check which file formats each tool supports | [Supported formats](reference/formats-and-files.md#supported-formats) |
| Find out what a sidecar file is for | [Files DataForge creates](reference/formats-and-files.md#files-dataforge-creates) |
| Look up keyboard shortcuts | [Keyboard shortcuts](reference/shortcuts.md) |
