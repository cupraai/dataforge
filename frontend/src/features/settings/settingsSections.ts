import {
  iconBell,
  iconBrain,
  iconDatabase,
  iconInfo,
  iconPalette,
  iconPlug,
  type AppIcon,
} from "@/shared/icons";
import type { AppSettingKey, ProbedService } from "@/shared/types";
import type { PageId, SectionId, SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { SETTING_FIELDS } from "@/entities/service/settingsForm";

export interface Group {
  title: string;
  hint?: string;
  /** Fields in layout order; those of one row sit side by side. */
  rows: AppSettingKey[][];
  probe?: ProbedService;
  /** One Reset in the heading for these, which show no reset of their own when they are sliders. */
  resets?: AppSettingKey[];
}

export interface Page {
  id: PageId;
  label: string;
  groups: Group[];
  /** Groups sit side by side instead of stacking. */
  columns?: boolean;
  /** Names of the settings a page renders outside `groups`, for the search. */
  terms?: string[];
  /** Other words Quick actions finds the page by. */
  keywords?: string;
}

export interface Section {
  id: SectionId;
  label: string;
  icon: AppIcon;
  /** A section with more than one page shows them as tabs. */
  pages: Page[];
}

const samplingKeys = (mode: "thinking" | "instruct"): AppSettingKey[] => [
  `${mode}_temperature`,
  `${mode}_top_p`,
  `${mode}_min_p`,
  `${mode}_presence_penalty`,
  `${mode}_repeat_penalty`,
];

const samplingGroup = (title: string, mode: "thinking" | "instruct"): Group => ({
  title,
  rows: samplingKeys(mode).map((key) => [key]),
  resets: samplingKeys(mode),
});

const FILL_ROWS: AppSettingKey[][] = [
  ["fill_diffusion_model", "fill_text_encoder"],
  ["fill_vae", "fill_turbo_lora"],
  ["fill_quality_steps", "fill_quality_cfg"],
];

export const SETTINGS_SECTIONS: readonly Section[] = [
  {
    id: "appearance",
    label: "Appearance",
    icon: iconPalette,
    pages: [
      {
        id: "appearance",
        label: "Color scheme",
        groups: [],
        terms: ["Theme"],
        keywords: "dark light system mode",
      },
      {
        id: "gallery",
        label: "Gallery",
        groups: [],
        terms: [
          "Caption lines",
          "Show megapixels",
          "Show aspect ratio",
          "Card actions",
          "Show a caption preview",
          "Show hidden folders",
          "Folder mosaic",
          "Show snowfall",
        ],
        keywords: "cards list grid badges thumbnails background snow winter animation",
      },
      {
        id: "editor",
        label: "Editor",
        groups: [],
        terms: [
          "Wrap long lines",
          "Show line numbers",
          "Check spelling",
          "Spelling language",
          "Suggest words while typing",
          "Show bounding boxes",
        ],
        keywords: "ideogram captions",
      },
    ],
  },
  {
    id: "notifications",
    label: "Notifications",
    icon: iconBell,
    pages: [
      {
        id: "notifications",
        label: "Notifications",
        groups: [],
        terms: ["Show desktop notifications"],
        keywords: "browser alerts warnings errors",
      },
    ],
  },
  {
    id: "vision",
    label: "Vision model",
    icon: iconBrain,
    pages: [
      {
        id: "server",
        label: "Server",
        groups: [
          {
            title: "Connection",
            hint: "An OpenAI-compatible server for Auto-caption, Verify captions and Edit captions.",
            rows: [["vision_base_url"], ["vision_api_key", "vision_model"]],
            probe: "vision",
          },
          {
            title: "Limits",
            hint: "Max tokens caps each reply. Auto-caption expands captions up to the draft threshold and keeps longer ones.",
            rows: [["vision_max_tokens", "vision_top_k", "draft_caption_threshold"]],
          },
          {
            title: "Concurrency",
            hint: "Parallel requests sent to the vision server during caption jobs. 0 picks automatically from the server's slots and context budget, keeping multi-frame videos conservative.",
            rows: [["vision_concurrency", "vision_video_concurrency"]],
          },
        ],
      },
      {
        id: "sampling",
        label: "Sampling",
        columns: true,
        groups: [samplingGroup("Thinking", "thinking"), samplingGroup("Thinking off", "instruct")],
      },
      {
        id: "media",
        label: "Media input",
        groups: [
          {
            title: "Stills",
            hint: "Pictures larger than this are scaled down before they are sent. Lower it first when VRAM or context runs out.",
            rows: [["image_max_pixels"]],
            resets: ["image_max_pixels"],
          },
          {
            title: "Video",
            hint: "Frames are spread across the first 15 seconds of a clip. Their budget falls from the short-clip value at 7 seconds to the long-clip value at 15.",
            rows: [
              ["video_keyframes_per_second", "video_max_keyframes"],
              ["video_frame_max_pixels"],
              ["video_frame_min_pixels"],
            ],
            resets: ["video_frame_max_pixels", "video_frame_min_pixels"],
          },
        ],
      },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    icon: iconPlug,
    pages: [
      {
        id: "integrations",
        label: "Generation",
        groups: [
          {
            title: "ComfyUI",
            hint: "Runs workflows, LoRA showcases and the editor's Fill tool. Enter the server's address, not a page within it.",
            rows: [["comfy_base_url"]],
            probe: "comfy",
          },
          {
            title: "Generative fill",
            hint: "File names as ComfyUI lists them, for the Fill tool on Qwen-Image 2.1. Steps and CFG apply to Quality; Fast always runs the Turbo LoRA at its own 8 steps and CFG 1.",
            rows: FILL_ROWS,
            resets: FILL_ROWS.flat(),
          },
        ],
      },
      {
        id: "trainers",
        label: "Training",
        groups: [
          {
            title: "Ostris AI-Toolkit",
            hint: "Shows its training runs in Activity. Enter the server's address, not a page within it.",
            rows: [["ai_toolkit_base_url"]],
            probe: "ai_toolkit",
          },
          {
            title: "Fizgig",
            hint: "Shows its training runs in Activity. Fizgig must run on this computer without a web password.",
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
    icon: iconDatabase,
    pages: [
      {
        id: "data",
        label: "History",
        groups: [
          {
            title: "Keep history",
            hint: "Older finished jobs and notifications are deleted. 0 keeps everything.",
            rows: [["job_history_days", "notification_history_days"]],
          },
        ],
        terms: ["Delete all jobs", "Recent folders", "Recent quick actions", "Job options"],
      },
      {
        id: "storage",
        label: "Storage",
        groups: [{ title: "Thumbnail cache", rows: [["thumbnail_cache_max_mb"]] }],
      },
    ],
  },
  {
    id: "about",
    label: "About",
    icon: iconInfo,
    pages: [
      {
        id: "about",
        label: "About",
        groups: [],
        terms: ["Version", "Locations", "Copy diagnostics"],
        keywords: "build updates changelog license",
      },
      {
        id: "performance",
        label: "Performance",
        groups: [],
        terms: ["CPU", "GPU", "VRAM", "RAM", "Storage and network"],
        keywords: "system specs memory hardware monitor",
      },
    ],
  },
];

/** What a page holds, by the names its settings show. */
export function pageTerms(page: Page): string[] {
  const fields = page.groups.flatMap((group) => [
    group.title,
    ...group.rows.flat().map((key) => SETTING_FIELDS[key].label),
  ]);
  return [...new Set([...fields, ...(page.terms ?? [])])];
}

export interface SettingHit extends SettingsPageTarget {
  label: string;
  /** The page or section it stands on. */
  where: string;
  icon: AppIcon;
}

interface SettingSearchEntry {
  hit: SettingHit;
  searchText: string;
}

function pageHitEntries(section: Section, page: Page): SettingSearchEntry[] {
  const target = { section: section.id, page: page.id, icon: section.icon };
  const entries: SettingSearchEntry[] = [
    {
      hit: { ...target, label: page.label, where: section.label },
      searchText: `${page.label} ${section.label}`.toLowerCase(),
    },
  ];
  const byLabel = new Map<string, string[]>();
  const add = (label: string, keywords?: string) => {
    if (label === page.label) return;
    const list = byLabel.get(label);
    if (list) {
      if (keywords) list.push(keywords);
    } else {
      byLabel.set(label, keywords ? [keywords] : []);
    }
  };
  for (const group of page.groups) {
    add(group.title);
    for (const key of group.rows.flat()) {
      const field = SETTING_FIELDS[key];
      add(field.label, field.keywords);
    }
  }
  for (const term of page.terms ?? []) add(term);

  for (const [label, keywords] of byLabel) {
    entries.push({
      hit: { ...target, label, where: page.label },
      searchText: [label, page.label, ...keywords].join(" ").toLowerCase(),
    });
  }
  return entries;
}

const HITS: readonly SettingSearchEntry[] = SETTINGS_SECTIONS.flatMap((section) =>
  section.pages.flatMap((page) => pageHitEntries(section, page)),
);

/** The settings and pages whose name, aliases, or place contains every word of `query`. */
export function findSettings(query: string): readonly SettingHit[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  return HITS.filter((entry) => words.every((word) => entry.searchText.includes(word))).map(
    (entry) => entry.hit,
  );
}
