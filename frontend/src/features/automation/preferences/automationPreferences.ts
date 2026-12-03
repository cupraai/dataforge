import type { QueryClient } from "@tanstack/react-query";
import { folderKey } from "@/features/folder/lib/folderPath";
import { NetworkError, requestJson } from "@/shared/api/http";
import { normalizeFolderPath } from "@/features/folder/lib/folderPath";
import { DEFAULT_TRAINING_MODEL } from "@/features/automation/lib/training";
import { DEFAULT_COMFY_GENERATE_COUNT } from "@/shared/constants";
import type {
  AutomationSettingsResponse,
  ReasoningEffort,
  WatermarkOpacity,
  WatermarkPosition,
  WatermarkSizeName,
} from "@/shared/types";

export type AutomationSettings = AutomationSettingsResponse;

export type JobSettingsByType = {
  auto_caption: AutomationSettings["auto_caption"];
  set_captions: AutomationSettings["set_captions"];
  replace_captions: AutomationSettings["replace_captions"];
  backup_captions: AutomationSettings["backup_captions"];
  verify_captions: AutomationSettings["verify_captions"];
  edit_captions: AutomationSettings["edit_captions"];
  batch_rename: AutomationSettings["batch_rename"];
  find_duplicates: AutomationSettings["find_duplicates"];
  check_quality: AutomationSettings["check_quality"];
  train_lora: AutomationSettings["train_lora"];
  watermark: AutomationSettings["watermark"];
  resize: AutomationSettings["resize"];
  split_video: AutomationSettings["split_video"];
  trim_video: AutomationSettings["trim_video"];
  comfy_run: AutomationSettings["comfy_run"];
  comfy_showcase: AutomationSettings["comfy_showcase"];
};

const DEFAULT_REASONING_EFFORT: ReasoningEffort = "medium";
const DEFAULT_PRESERVE_THINKING = true;
const DEFAULT_WATERMARK_SIZE: WatermarkSizeName = "medium";
const DEFAULT_WATERMARK_OPACITY: WatermarkOpacity = 50;
const DEFAULT_WATERMARK_POSITION: WatermarkPosition = "bottom_right";
const DEFAULT_WATERMARK_IMAGE_OPACITY: WatermarkOpacity = 100;
const DEFAULT_WATERMARK_IMAGE_POSITION: WatermarkPosition = "top_right";
const DEFAULT_RESIZE_MEGAPIXELS = 2;
const DEFAULT_RESIZE_MULTIPLE = 32;
const DEFAULT_SPLIT_INTERVAL_SECONDS = 5;
const DEFAULT_SPLIT_LONGEST_SECONDS = 5;
const DEFAULT_SPLIT_SHORTEST_SECONDS = 1;
const DEFAULT_TRIM_LENGTH_SECONDS = 5;

export function emptyAutomationSettings(folderPath: string): AutomationSettings {
  return {
    folder_path: normalizeFolderPath(folderPath),
    auto_caption: {
      mode: "thinking",
      reasoning_effort: DEFAULT_REASONING_EFFORT,
      preserve_thinking: DEFAULT_PRESERVE_THINKING,
      caption_audio: false,
    },
    set_captions: { caption: "" },
    replace_captions: {
      mode: "replace",
      search: "",
      replacement: "",
      use_regex: false,
      case_sensitive: false,
    },
    backup_captions: {},
    verify_captions: {
      mode: "thinking",
      reasoning_effort: DEFAULT_REASONING_EFFORT,
      preserve_thinking: DEFAULT_PRESERVE_THINKING,
      instruction: "",
      sysprompt_placement: "off",
    },
    edit_captions: {
      mode: "instruct",
      reasoning_effort: DEFAULT_REASONING_EFFORT,
      preserve_thinking: DEFAULT_PRESERVE_THINKING,
      instruction: "",
      vision: false,
      sysprompt_placement: "off",
    },
    batch_rename: { stem: "", start_number: 1 },
    find_duplicates: { threshold: "near" },
    check_quality: {
      resolution: 1024,
      video_resolution: 512,
      fps: 24,
      min_seconds: 1,
      max_seconds: 10,
    },
    train_lora: { trigger_word: "", prompts: [], model: DEFAULT_TRAINING_MODEL },
    watermark: {
      text_enabled: true,
      text: "",
      size: DEFAULT_WATERMARK_SIZE,
      opacity: DEFAULT_WATERMARK_OPACITY,
      position: DEFAULT_WATERMARK_POSITION,
      image_enabled: false,
      image_size: DEFAULT_WATERMARK_SIZE,
      image_opacity: DEFAULT_WATERMARK_IMAGE_OPACITY,
      image_position: DEFAULT_WATERMARK_IMAGE_POSITION,
      strip_metadata: false,
    },
    resize: {
      megapixels: DEFAULT_RESIZE_MEGAPIXELS,
      multiple: DEFAULT_RESIZE_MULTIPLE,
      mode: "larger",
    },
    split_video: {
      mode: "scenes",
      sensitivity: "medium",
      interval_seconds: DEFAULT_SPLIT_INTERVAL_SECONDS,
      longest_seconds: DEFAULT_SPLIT_LONGEST_SECONDS,
      shortest_seconds: DEFAULT_SPLIT_SHORTEST_SECONDS,
      frame_rate: null,
    },
    trim_video: { max_seconds: DEFAULT_TRIM_LENGTH_SECONDS, keep: "start" },
    comfy_run: {
      preset: "",
      overwrite_candidates: false,
      count: DEFAULT_COMFY_GENERATE_COUNT,
      name_prefix: "",
      caption_from_prompt: false,
      by_preset: {},
    },
    comfy_showcase: {
      preset: "",
      items: [],
      subject_loras: [],
      name_prefix: "",
      caption_from_prompt: false,
      make_sheet: false,
    },
  };
}

async function fetchAutomationSettings(folderPath: string): Promise<AutomationSettings> {
  const params = new URLSearchParams({ path: folderPath });
  return requestJson<AutomationSettings>(`/api/preferences/automation?${params}`);
}

/**
 * Read fresh on every open. Rejects only while the backend is unreachable: no job could start then,
 * and a dialog opened on the defaults would save them over the folder's settings. Any other failure
 * resolves to the defaults, so a preferences fault cannot block a job.
 */
export function loadAutomationSettings(
  folderPath: string,
  queryClient: QueryClient,
): Promise<AutomationSettings> {
  return queryClient
    .query({
      queryKey: ["automation-settings", folderKey(folderPath)],
      queryFn: () => fetchAutomationSettings(folderPath),
      staleTime: 0,
      gcTime: 0,
    })
    .catch((error: unknown) => {
      if (error instanceof NetworkError) throw error;
      return emptyAutomationSettings(folderPath);
    });
}
