import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import type { GalleryItem, OperationPlan, PlanFileEntry, PlanLegendEntry } from "@/shared/types";
import type { StripTick } from "@/shared/ui/Strip";

export type LegendTone = "run" | "attn" | "dim" | "bad";

export interface OutcomeLegendEntry {
  key: string;
  tone: LegendTone;
  label: string;
  count: number;
}

export interface JobOutcomePlan {
  tick: (item: GalleryItem, index: number) => StripTick;
  legend: OutcomeLegendEntry[];
  /** Number of files acted on (or generated when `makes > 0`). */
  actionCount: number;
  /** The job makes new files instead of reading the scope. */
  generates?: boolean;
  /** How many of them. */
  makes: number;
  /** What the start button says, where "Run on N files" would be wrong. */
  verb?: string;
  /** Subset of `items` that will be acted on, used for live samples. */
  activeItems: GalleryItem[];
  loading?: boolean;
  note?: string;
}

function itemThumbnail(item: GalleryItem): string | undefined {
  if (item.file.media_type === "audio" || item.file.media_type === "model") return undefined;
  return optionalThumbnailUrl(
    item.file.path,
    160,
    mediaCacheKey(item.file.modified_at, item.file.size),
  );
}

export function makeOutcomeTick(
  item: GalleryItem,
  tone: LegendTone,
  detail: string,
  active: boolean,
): StripTick {
  return {
    height: active ? 0.95 : 0.35,
    tone,
    name: item.file.name,
    detail,
    thumbnailUrl: itemThumbnail(item),
  };
}

/** Empty placeholder plan shown before a server plan loads or when a scope has no files. */
export function emptyOutcomePlan(loading = false): JobOutcomePlan {
  return {
    tick: (item) => makeOutcomeTick(item, "dim", "", false),
    legend: [],
    actionCount: 0,
    makes: 0,
    activeItems: [],
    loading,
  };
}

/** Adapts a server `OperationPlan` (legend sent once) into the Job sheet's outcome view model. */
export function operationPlanToOutcomePlan(
  serverPlan: OperationPlan,
  items: readonly GalleryItem[],
  loading = false,
): JobOutcomePlan {
  const legendByKey = new Map<string, PlanLegendEntry>(
    serverPlan.legend.map((entry) => [entry.key, entry]),
  );
  const byExactName = new Map<string, PlanFileEntry>();
  const byLowerName = new Map<string, PlanFileEntry>();
  for (const file of serverPlan.files) {
    byExactName.set(file.name, file);
    byLowerName.set(file.name.toLowerCase(), file);
  }

  const lookup = (name: string): PlanFileEntry | undefined =>
    byExactName.get(name) ?? byLowerName.get(name.toLowerCase());

  const activeItems = items.filter((item) => {
    const entry = lookup(item.file.name);
    return Boolean(entry && legendByKey.get(entry.effect)?.active);
  });

  return {
    tick: (item) => {
      const entry = lookup(item.file.name);
      const bucket = entry ? legendByKey.get(entry.effect) : undefined;
      const tone: LegendTone = bucket?.tone ?? "dim";
      const active = Boolean(bucket?.active);
      const detail = entry?.text ?? bucket?.label ?? "";
      return makeOutcomeTick(item, tone, detail, active);
    },
    legend: serverPlan.legend.map(({ key, tone, label, count }) => ({
      key,
      tone,
      label,
      count,
    })),
    actionCount: serverPlan.action_count,
    generates: serverPlan.generates || undefined,
    makes: serverPlan.makes,
    verb: serverPlan.verb ?? undefined,
    note: serverPlan.note ?? undefined,
    activeItems,
    loading,
  };
}
