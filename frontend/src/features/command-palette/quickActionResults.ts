import { COMMAND_SECTIONS } from "@/shared/commands/command";
import type { QuickActionGroup, QuickActionItem, QuickActionSection } from "./types";

/** The best matches of a search; past these, another letter helps more than another row. */
export const MAX_RESULT_ROWS = 24;

/** How many of the last used actions lead the list before anything is typed. */
export const MAX_RECENT_ROWS = 4;

/** Substring, like other search; exact beats prefix, and word starts come last. */
const RANK_LABEL_EXACT = 0;
const RANK_LABEL_PREFIX = 1;
const RANK_LABEL_WORD = 2;
const RANK_LABEL_SUBSTRING = 3;
const RANK_SECONDARY = 4;
const RANK_WORD_STARTS = 5;

const WORD_SEPARATORS = /[\s\-_\\/.]+/;
const NON_WORD = /[^\p{L}\p{N}]+/gu;
// Past this the backtracking costs more than a query that long could be worth.
const MAX_WORD_STARTS_NEEDLE = 24;

const SECTION_INDEX = new Map<QuickActionSection, number>(
  COMMAND_SECTIONS.map((section, index) => [section.id, index]),
);
const sectionIndex = (item: QuickActionItem) => SECTION_INDEX.get(item.section) ?? 0;

/**
 * Whether the needle reads as a prefix of each of some successive words, as "acap" does in
 * "Auto-caption". Letters scattered inside words never count, so file names keep missing.
 */
function spellsWordStarts(words: readonly string[], needle: string, from = 0): boolean {
  if (!needle) return true;
  for (let index = from; index < words.length; index++) {
    const word = words[index];
    for (let length = Math.min(word.length, needle.length); length > 0; length--) {
      if (
        word.startsWith(needle.slice(0, length)) &&
        spellsWordStarts(words, needle.slice(length), index + 1)
      ) {
        return true;
      }
    }
  }
  return false;
}

function rankOf(item: QuickActionItem, needle: string): number | null {
  const label = item.label.toLowerCase();

  if (label === needle) return RANK_LABEL_EXACT;
  if (label.startsWith(needle)) return RANK_LABEL_PREFIX;
  if (label.split(WORD_SEPARATORS).some((word) => word.startsWith(needle))) return RANK_LABEL_WORD;
  if (label.includes(needle)) return RANK_LABEL_SUBSTRING;

  const secondary = `${item.end ?? ""} ${item.detail ?? ""} ${item.keywords ?? ""}`.toLowerCase();
  if (secondary.includes(needle)) return RANK_SECONDARY;

  const compact = needle.replace(NON_WORD, "");
  if (compact.length <= MAX_WORD_STARTS_NEEDLE) {
    const words = label.split(NON_WORD).filter(Boolean);
    if (spellsWordStarts(words, compact)) return RANK_WORD_STARTS;
  }

  return null;
}

/** The best matches for a query, best first. */
export function rankQuickActionItems(
  items: readonly QuickActionItem[],
  query: string,
): QuickActionItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  return items
    .map((item, buildIndex) => ({ item, rank: rankOf(item, needle), buildIndex }))
    .filter((entry): entry is typeof entry & { rank: number } => entry.rank !== null)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        sectionIndex(a.item) - sectionIndex(b.item) ||
        a.buildIndex - b.buildIndex,
    )
    .slice(0, MAX_RESULT_ROWS)
    .map((entry) => entry.item);
}

/** The last used actions that still exist, as rows of their own beside the ones they repeat. */
export function resolveRecentActions(
  recentIds: readonly string[],
  items: readonly QuickActionItem[],
  synthesize: (id: string) => QuickActionItem | null,
): QuickActionItem[] {
  const byId = new Map(items.map((item) => [item.id.toLowerCase(), item]));
  const resolved: QuickActionItem[] = [];
  for (const id of recentIds) {
    const item = byId.get(id.toLowerCase()) ?? synthesize(id);
    if (!item || item.disabled) continue;
    resolved.push({ ...item, id: `recent:${item.id}`, repeats: item.id });
    if (resolved.length >= MAX_RECENT_ROWS) break;
  }
  return resolved;
}

/** Everything that can be done now, by section: what the list shows before a search. */
export function browseGroups(
  recent: readonly QuickActionItem[],
  items: readonly QuickActionItem[],
): QuickActionGroup[] {
  // A blocked job stays, with the reason; any other row that cannot run is only noise here.
  const shown = items.filter(
    (item) => !item.searchOnly && (!item.disabled || item.section === "run"),
  );
  return [
    { id: "recent", label: "Recent", items: [...recent] },
    ...COMMAND_SECTIONS.map(({ id, label }) => ({
      id,
      label,
      items: shown.filter((item) => item.section === id),
    })),
  ].filter((group) => group.items.length > 0);
}

/** By section, each id once: the list tracks its row by id, so repeats would pin the highlight. */
export function orderQuickActionItems(items: readonly QuickActionItem[]): QuickActionItem[] {
  const taken = new Set<string>();
  return items
    .filter((item) => {
      const key = item.id.toLowerCase();
      if (taken.has(key)) return false;
      taken.add(key);
      return true;
    })
    .sort((a, b) => sectionIndex(a) - sectionIndex(b));
}
