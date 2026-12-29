import { ideogramProseTexts } from "@/entities/caption/ideogramCaption";
import type { GalleryItem } from "@/shared/types";

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "has",
  "he",
  "her",
  "him",
  "his",
  "in",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "she",
  "that",
  "the",
  "there",
  "this",
  "to",
  "was",
  "were",
  "with",
]);

const WORD_SEPARATOR = /[^\p{L}\p{N}']+/u;

/** Caption words worth counting: lowercased, stripped of quotes, without the stop words. */
export function tokenizeCaptionWords(caption: string): string[] {
  const segments = ideogramProseTexts(caption) ?? [caption];
  const words: string[] = [];

  for (const segment of segments) {
    for (const raw of segment.toLowerCase().split(WORD_SEPARATOR)) {
      const word = raw.replace(/^'+|'+$/g, "");
      if (word.length < 2 || STOP_WORDS.has(word)) continue;
      words.push(word);
    }
  }

  return words;
}

/** Captions of real media, in folder order. */
export function mediaCaptions(items: GalleryItem[]): string[] {
  return items
    .filter((item) => item.caption.status === "text" && item.caption.description)
    .map((item) => item.caption.description as string);
}
