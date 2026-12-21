import {
  iconAiToolkit,
  iconBell,
  iconBrain,
  iconComfyUi,
  iconGauge,
  iconHardDrive,
  iconHistory,
  iconImage,
  iconInfo,
  iconLink,
  iconPalette,
  iconPlug,
  iconVideo,
  iconZap,
  type AppIcon,
} from "@/shared/icons";
import type { AppSettingKey, ProbedService } from "@/shared/types";

export type SectionId =
  | "appearance"
  | "notifications"
  | "vision"
  | "integrations"
  | "data"
  | "about";

export type PageId =
  | "appearance"
  | "gallery"
  | "editor"
  | "notifications"
  | "server"
  | "sampling"
  | "media"
  | "integrations"
  | "storage"
  | "data"
  | "about"
  | "performance";

export interface Group {
  title: string;
  icon: AppIcon;
  hint?: string;
  /** Fields in layout order; a row of two sits side by side. */
  rows: AppSettingKey[][];
  probe?: ProbedService;
}

export interface Page {
  id: PageId;
  label: string;
  groups: Group[];
  /** Groups sit side by side instead of stacking. */
  columns?: boolean;
  /** Extra terms for Quick Actions search on pages whose fields are rendered outside `groups`. */
  keywords?: string;
}

export interface Section {
  id: SectionId;
  label: string;
  caption: string;
  icon: AppIcon;
  /** A section with more than one page shows them as tabs under its header. */
  pages: Page[];
}

const samplingRows = (mode: "thinking" | "instruct"): AppSettingKey[][] => [
  [`${mode}_temperature`],
  [`${mode}_top_p`, `${mode}_min_p`],
  [`${mode}_presence_penalty`],
  [`${mode}_repeat_penalty`],
];

export const SETTINGS_SECTIONS: readonly Section[] = [
  {
    id: "appearance",
    label: "Appearance",
    caption: "Color scheme, gallery, editor",
    icon: iconPalette,
    pages: [
      {
        id: "appearance",
        label: "Color scheme",
        groups: [],
        keywords: "theme dark light system mode",
      },
      {
        id: "gallery",
        label: "Gallery",
        groups: [],
        keywords: "cards list grid badges thumbnails megapixels aspect ratio caption lines",
      },
      {
        id: "editor",
        label: "Editor",
        groups: [],
        keywords: "crop mask blur mosaic fill bounding boxes ideogram overlays inspector",
      },
    ],
  },
  {
    id: "notifications",
    label: "Notifications",
    caption: "Desktop alerts",
    icon: iconBell,
    pages: [
      {
        id: "notifications",
        label: "Notifications",
        groups: [],
        keywords: "desktop browser alerts toast warnings errors",
      },
    ],
  },
  {
    id: "vision",
    label: "Vision model",
    caption: "Server, sampling, media",
    icon: iconBrain,
    pages: [
      {
        id: "server",
        label: "Server",
        groups: [
          {
            title: "Connection",
            icon: iconLink,
            hint: "An OpenAI-compatible server for Auto-caption, Verify captions, and Edit captions.",
            rows: [["vision_base_url"], ["vision_api_key", "vision_model"]],
            probe: "vision",
          },
          {
            title: "Limits",
            icon: iconGauge,
            hint: "Max tokens caps for each reply from the server.",
            rows: [["vision_max_tokens", "vision_top_k", "draft_caption_threshold"]],
          },
        ],
      },
      {
        id: "sampling",
        label: "Sampling",
        columns: true,
        groups: [
          {
            title: "Thinking",
            icon: iconBrain,
            rows: samplingRows("thinking"),
          },
          {
            title: "Thinking off",
            icon: iconZap,
            rows: samplingRows("instruct"),
          },
        ],
      },
      {
        id: "media",
        label: "Media input",
        groups: [
          {
            title: "Stills",
            icon: iconImage,
            hint: "Images, and a GIF's or animated WebP's first frame, are downscaled to fit this budget. Lower it first when VRAM or context runs out.",
            rows: [["image_max_pixels"]],
          },
          {
            title: "Video",
            icon: iconVideo,
            hint: "Frames are spread across the first 15 s of a clip. Their budget falls from the short-clip value at 7 s to the long-clip value at 15 s. Fewer or smaller frames save VRAM and context.",
            rows: [
              ["video_keyframes_per_second", "video_max_keyframes"],
              ["video_frame_max_pixels", "video_frame_min_pixels"],
            ],
          },
        ],
      },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    caption: "Generation and training",
    icon: iconPlug,
    pages: [
      {
        id: "integrations",
        label: "Integrations",
        groups: [
          {
            title: "ComfyUI",
            icon: iconComfyUi,
            hint: "Used by Run ComfyUI workflow, LoRA showcase, and the editor's Fill tool. Enter the server's origin, not a page within it.",
            rows: [["comfy_base_url"]],
            probe: "comfy",
          },
          {
            title: "Generative fill",
            icon: iconComfyUi,
            hint: "File names as ComfyUI lists them, for the editor's Fill tool on Qwen-Image 2.1. Fast runs the Turbo LoRA at its own 8 steps and CFG 1.",
            rows: [
              ["fill_diffusion_model", "fill_text_encoder"],
              ["fill_vae", "fill_turbo_lora"],
              ["fill_quality_steps", "fill_quality_cfg"],
            ],
          },
          {
            title: "Ostris AI-Toolkit",
            icon: iconAiToolkit,
            hint: "Shows its training runs in the jobs drawer. Enter the server's origin, not a page within it.",
            rows: [["ai_toolkit_base_url"]],
            probe: "ai_toolkit",
          },
          {
            title: "Fizgig",
            icon: iconBrain,
            hint: "Shows its training runs in the jobs drawer. Fizgig must run on this computer without a web password.",
            rows: [["fizgig_base_url"]],
            probe: "fizgig",
          },
        ],
      },
    ],
  },
  {
    id: "data",
    label: "Data",
    caption: "History and cache",
    icon: iconHardDrive,
    pages: [
      {
        id: "data",
        label: "History",
        groups: [
          {
            title: "History",
            icon: iconHistory,
            hint: "Finished jobs and notifications past this age are deleted. 0 keeps everything.",
            rows: [["job_history_days", "notification_history_days"]],
          },
        ],
      },
      {
        id: "storage",
        label: "Storage",
        groups: [
          { title: "Thumbnail cache", icon: iconHardDrive, rows: [["thumbnail_cache_max_mb"]] },
        ],
      },
    ],
  },
  {
    id: "about",
    label: "About",
    caption: "Version and performance",
    icon: iconInfo,
    pages: [
      {
        id: "about",
        label: "About",
        groups: [],
        keywords: "version build updates changelog license",
      },
      {
        id: "performance",
        label: "Performance",
        groups: [],
        keywords: "system specs cpu gpu ram vram memory hardware monitor",
      },
    ],
  },
];

/** A page of the Settings dialog, for opening it there. */
export interface SettingsPageTarget {
  section: SectionId;
  page: PageId;
}
