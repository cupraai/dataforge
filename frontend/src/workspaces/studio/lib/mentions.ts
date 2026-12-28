/** References named in a prompt's text, as `@Mara`. */
import { MAX_STUDIO_NAME_LENGTH } from "@/shared/constants";
import type { StudioReference } from "@/shared/types";
import { isPrompt, type Change } from "./story";

type Named = Pick<StudioReference, "id" | "name">;

/** A stretch of text, with the reference it names. */
export interface TextRun<Reference extends Named> {
  text: string;
  reference: Reference | null;
}

function escaped(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

/** Longer names first, so "@Lamp room" is not read as "@Lamp". */
function mentionPattern(references: readonly Named[]): RegExp | null {
  if (references.length === 0) return null;
  const names = references
    .map(({ name }) => name)
    .sort((a, b) => b.length - a.length)
    .map(escaped);
  return new RegExp(`@(${names.join("|")})(?![\\p{L}\\p{N}_])`, "giu");
}

export function textRuns<Reference extends Named>(
  text: string,
  references: readonly Reference[],
): TextRun<Reference>[] {
  const pattern = mentionPattern(references);
  if (!pattern) return [{ text, reference: null }];
  const byName = new Map(references.map((entry) => [entry.name.toLowerCase(), entry]));
  const runs: TextRun<Reference>[] = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > end) runs.push({ text: text.slice(end, match.index), reference: null });
    runs.push({ text: match[0], reference: byName.get(match[1].toLowerCase()) ?? null });
    end = match.index + match[0].length;
  }
  if (end < text.length || runs.length === 0) runs.push({ text: text.slice(end), reference: null });
  return runs;
}

/** The references a text names, each once, in the order it names them. */
export function mentionedIn<Reference extends Named>(
  text: string,
  references: readonly Reference[],
): Reference[] {
  const named = textRuns(text, references).flatMap(({ reference }) => reference ?? []);
  return [...new Set(named)];
}

/** Gives a reference another name, also where the prompts say it. */
export const renameReference =
  (id: string, name: string): Change =>
  (story) => ({
    ...story,
    references: story.references.map((entry) => (entry.id === id ? { ...entry, name } : entry)),
    items: story.items.map((item) => {
      if (!isPrompt(item) || !item.text.includes("@")) return item;
      const text = textRuns(item.text, story.references)
        .map((run) => (run.reference?.id === id ? `@${name}` : run.text))
        .join("");
      return text === item.text ? item : { ...item, text };
    }),
  });

/** What is wrong with a reference's new name; null when it can be used. */
export function nameProblem(name: string, id: string, references: readonly Named[]): string | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return "Prompts need a name to call it by.";
  if (wanted.includes("@")) return "A name cannot contain @.";
  const taken = references.some((entry) => entry.id !== id && entry.name.toLowerCase() === wanted);
  return taken ? "Another reference has this name." : null;
}

/** A name prompts can use, told apart from the ones there are. */
export function freeName(wanted: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const base = wanted
    .replace(/[@\s]+/g, " ")
    .trim()
    .slice(0, MAX_STUDIO_NAME_LENGTH - 4)
    .trim();
  let name = base;
  for (let count = 2; used.has(name.toLowerCase()); count += 1) name = `${base} ${count}`;
  return name;
}

/** A readable name from a file's, told apart from the ones there are. */
export function nameFromFile(fileName: string, taken: Iterable<string>): string {
  const stem = fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_\-@\s]+/g, " ")
    .trim();
  return freeName(stem ? stem[0].toUpperCase() + stem.slice(1) : "Reference", taken);
}

/** Where the difference between two texts ends in the later one: the caret after an undo. */
export function changeEnd(before: string, after: string): number {
  const most = Math.min(before.length, after.length);
  let same = 0;
  while (same < most && before.at(-1 - same) === after.at(-1 - same)) same += 1;
  return after.length - same;
}

/** The "@..." being typed at the caret, for the list of references to pick from. */
export function openMention(text: string, caret: number): { start: number; query: string } | null {
  const match = /(?:^|[\s([{"'“‘,.;:!?/-])@([^@\n]{0,60})$/u.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, query: match[1].toLowerCase() } : null;
}
