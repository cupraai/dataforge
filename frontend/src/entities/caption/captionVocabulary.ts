import { mediaCaptions, tokenizeCaptionWords } from "@/entities/caption/captionTokens";
import { ideogramProseTexts } from "@/entities/caption/ideogramCaption";
import type { GalleryItem } from "@/shared/types";

export interface VocabularyEntry {
  label: string;
  count: number;
  kind: "word" | "tag";
}

const MAX_TAG_WORDS = 6;
/** A phrase used once is this file's wording, not the folder's vocabulary. */
const MIN_TAG_CAPTIONS = 2;
const VOCABULARY_LIMIT = 400;

function collectTags(segments: readonly string[], into: Map<string, number>) {
  const seen = new Set<string>();

  for (const segment of segments) {
    if (!segment.includes(",")) continue;

    for (const part of segment.split(",")) {
      const tag = part.trim().toLowerCase();
      if (!tag || seen.has(tag)) continue;

      const words = tag.split(/\s+/);
      if (words.length > MAX_TAG_WORDS) continue;

      seen.add(tag);
      into.set(tag, (into.get(tag) ?? 0) + 1);
    }
  }
}

/** Words and tags the captions use, most frequent first; tags win ties. */
export function buildCaptionVocabulary(items: GalleryItem[]): VocabularyEntry[] {
  const wordCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();

  for (const caption of mediaCaptions(items)) {
    for (const word of tokenizeCaptionWords(caption)) {
      wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
    }
    collectTags(ideogramProseTexts(caption) ?? [caption], tagCounts);
  }

  const entries: VocabularyEntry[] = [];

  for (const [label, count] of tagCounts) {
    if (count < MIN_TAG_CAPTIONS) continue;
    entries.push({ label, count, kind: "tag" });
  }

  const tagLabels = new Set(entries.map((entry) => entry.label));

  for (const [label, count] of wordCounts) {
    if (tagLabels.has(label)) continue;
    entries.push({ label, count, kind: "word" });
  }

  return entries
    .sort(
      (a, b) =>
        b.count - a.count ||
        Number(b.kind === "tag") - Number(a.kind === "tag") ||
        a.label.localeCompare(b.label, "en"),
    )
    .slice(0, VOCABULARY_LIMIT);
}
