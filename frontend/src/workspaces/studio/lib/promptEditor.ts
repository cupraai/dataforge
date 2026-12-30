/** CodeMirror highlighting, inline widgets, and key guards for Studio prompt editors. */
import {
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type ChangeSpec,
  type Extension,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from "@codemirror/view";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import { leaveModEnterToHost } from "@/entities/caption/editor/codeEditorCommitKey";
import type { ComfyMediaKind, GalleryItem, StudioReference } from "@/shared/types";
import { textRuns } from "./mentions";
import type { SlotGroup, SlotRow } from "./slots";

export interface StudioMentionSlot {
  label: string;
  number: number | null;
  own: boolean;
  groupIndex: number;
  slotIndex: number;
}

export interface StudioMentionInfo {
  reference: StudioReference;
  plugged: boolean;
  slot: StudioMentionSlot | null;
  /** Preview URL for image and video references whose file exists in the folder. */
  thumbnailUrl: string | null;
  /** True once files have been listed and this reference's file is absent. */
  missing: boolean;
}

export interface StudioTagSlotInfo {
  tip: string;
  filled: boolean;
}

export interface StudioPromptMeta {
  references: readonly StudioReference[];
  byId: ReadonlyMap<string, StudioMentionInfo>;
  mediaTags: ReadonlyMap<string, StudioTagSlotInfo>;
  /** True while editing a JSON prompt; prose tag/cue/section marks step aside for JSON syntax. */
  json: boolean;
}

export interface StudioPromptWidgetHandlers {
  onInspectMention: (
    reference: StudioReference,
    range: { from: number; to: number },
    widget: HTMLElement,
  ) => void;
  onPlugMention: (reference: StudioReference) => void;
}

export type StudioToken =
  | { kind: "mention"; from: number; to: number; reference: StudioReference }
  | {
      kind: "dialog";
      from: number;
      to: number;
      openEnd: number;
      closeStart: number;
      lang: { from: number; to: number } | null;
    }
  | { kind: "media-tag"; from: number; to: number; canonical: string }
  | { kind: "tag"; from: number; to: number }
  | { kind: "cue"; from: number; to: number }
  | { kind: "section"; from: number; to: number };

interface Span {
  from: number;
  to: number;
}

const TAG_WORD: Record<ComfyMediaKind, string> = {
  image: "Picture",
  video: "Video",
  audio: "Audio",
};

const MEDIA_TAG_INNER = /^(picture|video|audio)\s+(\d+)$/i;
// Paired dialogue tags such as MiniMax H3 `<d>[English] Hello!</d>`, bounded at blank lines or a
// nested opener so an unclosed `<d>` never swallows the rest of the prompt.
const DIALOG_TAG =
  /(?<![\p{L}\p{N}_])<(d|dialog|dialogue)>((?:(?!<\/?\1>|\r?\n[ \t]*\r?\n)[\s\S])*?)<\/\1>/giu;
const DIALOG_LANG = /^[ \t]*(\[[^\r\n[\]]{1,32}\])/;
const ANGLE_TAG =
  /(?<![\p{L}\p{N}_])<(\/[A-Za-z][A-Za-z0-9_-]*|[A-Za-z][A-Za-z0-9_.:-]*(?:[ \t]+[A-Za-z0-9_-]+){0,3}(?:[ \t]*\/)?)>/gu;
const CUE_TAG = /\[[^\r\n[\]]{1,80}\]/g;
const SPEAKER_TAG = /(?<![\p{L}\p{N}_])\(S\d{1,2}(?:\s*,\s*S\d{1,2})*\)/gu;
const SECTION_HEADER = /^[a-z][a-z0-9_]{1,39}:(?=[ \t]|$)/gm;
const WORD_CHAR = /[\p{L}\p{N}_]/u;

const MEDIA_TAG_KIND: Record<string, ComfyMediaKind> = {
  picture: "image",
  video: "video",
  audio: "audio",
};

const AUDIO_SVG =
  '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">' +
  '<path d="M2 5v2M4.7 3v6M7.3 2v8M10 4.5v3"/></svg>';
const ALERT_SVG =
  '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">' +
  '<path d="M6 1.5 11 10H1L6 1.5ZM6 5v2.2M6 8.6h.01"/></svg>';
const MEDIA_SVG =
  '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">' +
  '<rect x="1.5" y="2.5" width="9" height="7" rx="1"/>' +
  '<path d="m3.5 8 2-2 1.5 1.5 1.5-1.5 1 1"/></svg>';

export const EMPTY_STUDIO_META: StudioPromptMeta = {
  references: [],
  byId: new Map(),
  mediaTags: new Map(),
  json: false,
};

/** Builds mention and media-tag metadata from the prompt's plugged slots and folder files. */
export function buildStudioPromptMeta({
  references,
  groups,
  slotRows,
  plugged,
  files,
  json,
}: {
  references: readonly StudioReference[];
  groups: readonly SlotGroup[];
  slotRows: readonly SlotRow[];
  plugged: ReadonlySet<string>;
  files: ReadonlyMap<string, GalleryItem> | null;
  json: boolean;
}): StudioPromptMeta {
  const slotByRef = new Map<string, StudioMentionSlot>();
  const mediaTags = new Map<string, StudioTagSlotInfo>();

  groups.forEach((group, groupIndex) => {
    const row = slotRows[groupIndex] ?? [];
    group.slots.forEach((slot, slotIndex) => {
      const filled = row[slotIndex] ?? null;
      if (filled && !slotByRef.has(filled.reference.id)) {
        slotByRef.set(filled.reference.id, {
          label: slot.label,
          number: slot.number,
          own: filled.own,
          groupIndex,
          slotIndex,
        });
      }
      if (slot.number !== null) {
        const canonical = `<${TAG_WORD[group.kind]} ${slot.number}>`;
        if (!mediaTags.has(canonical)) {
          mediaTags.set(canonical, {
            filled: filled !== null,
            tip: filled
              ? `Media tag · ${slot.label}: ${filled.reference.name}`
              : `Media tag · ${slot.label} (empty)`,
          });
        }
      }
    });
  });

  const byId = new Map<string, StudioMentionInfo>();
  for (const reference of references) {
    const file = files?.get(reference.file)?.file;
    const missing = files !== null && !file;
    const thumbnailUrl =
      file && reference.kind !== "audio"
        ? galleryThumbnailPreviewUrl(file.path, file.modified_at, file.size)
        : null;
    byId.set(reference.id, {
      reference,
      plugged: plugged.has(reference.id),
      slot: slotByRef.get(reference.id) ?? null,
      thumbnailUrl,
      missing,
    });
  }

  return { references, byId, mediaTags, json };
}

function canonicalMediaTag(inner: string): string | null {
  const match = MEDIA_TAG_INNER.exec(inner);
  if (!match) return null;
  const kind = MEDIA_TAG_KIND[match[1].toLowerCase()];
  const number = Number(match[2]);
  if (!kind || !Number.isInteger(number) || number < 1) return null;
  return `<${TAG_WORD[kind]} ${number}>`;
}

function overlapsAny(from: number, to: number, spans: readonly Span[]): boolean {
  return spans.some((span) => from < span.to && to > span.from);
}

/** Splits `[from, to]` into non-empty sub-ranges outside sorted `cutouts`. */
function subtractSpans(from: number, to: number, cutouts: readonly Span[]): Span[] {
  const pieces: Span[] = [];
  let cursor = from;
  for (const hole of cutouts) {
    if (hole.to <= cursor) continue;
    if (hole.from >= to) break;
    if (hole.from > cursor) pieces.push({ from: cursor, to: hole.from });
    cursor = Math.max(cursor, hole.to);
  }
  if (cursor < to) pieces.push({ from: cursor, to });
  return pieces;
}

/** Finds mentions, dialogue blocks, tags, cue/speaker markers, and section headers. */
export function findStudioTokens(text: string, meta: StudioPromptMeta): StudioToken[] {
  const runs =
    meta.references.length > 0 ? textRuns(text, meta.references) : [{ text, reference: null }];
  const mentions: Extract<StudioToken, { kind: "mention" }>[] = [];
  let offset = 0;
  for (const run of runs) {
    const start = offset;
    const end = start + run.text.length;
    offset = end;
    if (run.reference) {
      mentions.push({ kind: "mention", from: start, to: end, reference: run.reference });
    }
  }
  if (meta.json || text.length === 0) return mentions;

  const dialogs: Extract<StudioToken, { kind: "dialog" }>[] = [];
  for (const match of text.matchAll(DIALOG_TAG)) {
    const from = match.index;
    const to = from + match[0].length;
    const openEnd = from + match[1].length + 2;
    const closeStart = to - match[1].length - 3;
    if (overlapsAny(from, openEnd, mentions) || overlapsAny(closeStart, to, mentions)) continue;
    const langMatch = DIALOG_LANG.exec(match[2]);
    let lang: Span | null = null;
    if (langMatch) {
      const langFrom = openEnd + langMatch[0].length - langMatch[1].length;
      const langTo = langFrom + langMatch[1].length;
      if (!overlapsAny(langFrom, langTo, mentions)) lang = { from: langFrom, to: langTo };
    }
    dialogs.push({ kind: "dialog", from, to, openEnd, closeStart, lang });
  }

  const innerTags: Extract<StudioToken, { kind: "media-tag" | "tag" }>[] = [];
  for (const dialog of dialogs) {
    const excluded: Span[] = [
      ...(dialog.lang ? [dialog.lang] : []),
      ...mentions.filter((m) => m.from < dialog.closeStart && m.to > dialog.openEnd),
    ].sort((a, b) => a.from - b.from);
    for (const piece of subtractSpans(dialog.openEnd, dialog.closeStart, excluded)) {
      const slice = text.slice(piece.from, piece.to);
      for (const match of slice.matchAll(ANGLE_TAG)) {
        const from = piece.from + match.index;
        if (match.index === 0 && from > 0 && WORD_CHAR.test(text[from - 1])) continue;
        const to = from + match[0].length;
        const canonical = canonicalMediaTag(match[1]);
        innerTags.push(
          canonical ? { kind: "media-tag", from, to, canonical } : { kind: "tag", from, to },
        );
      }
    }
  }

  const blocked: Span[] = [...mentions, ...dialogs].sort((a, b) => a.from - b.from);
  const outerTokens: StudioToken[] = [];
  for (const piece of subtractSpans(0, text.length, blocked)) {
    const slice = text.slice(piece.from, piece.to);
    const candidates: { token: StudioToken; priority: number }[] = [];

    for (const match of slice.matchAll(ANGLE_TAG)) {
      const from = piece.from + match.index;
      if (match.index === 0 && from > 0 && WORD_CHAR.test(text[from - 1])) continue;
      const to = from + match[0].length;
      const canonical = canonicalMediaTag(match[1]);
      candidates.push({
        token: canonical ? { kind: "media-tag", from, to, canonical } : { kind: "tag", from, to },
        priority: 3,
      });
    }

    for (const match of slice.matchAll(SECTION_HEADER)) {
      const from = piece.from + match.index;
      if (from > 0 && text[from - 1] !== "\n") continue;
      candidates.push({
        token: { kind: "section", from, to: from + match[0].length },
        priority: 2,
      });
    }

    for (const match of slice.matchAll(SPEAKER_TAG)) {
      const from = piece.from + match.index;
      if (match.index === 0 && from > 0 && WORD_CHAR.test(text[from - 1])) continue;
      candidates.push({
        token: { kind: "cue", from, to: from + match[0].length },
        priority: 2,
      });
    }

    for (const match of slice.matchAll(CUE_TAG)) {
      const from = piece.from + match.index;
      candidates.push({
        token: { kind: "cue", from, to: from + match[0].length },
        priority: 1,
      });
    }

    candidates.sort(
      (left, right) => left.token.from - right.token.from || right.priority - left.priority,
    );
    let lastEnd = piece.from;
    for (const { token } of candidates) {
      if (token.from < lastEnd) continue;
      outerTokens.push(token);
      lastEnd = token.to;
    }
  }

  return [...mentions, ...dialogs, ...innerTags, ...outerTokens].sort((a, b) => a.from - b.from);
}

function mentionTip(info: StudioMentionInfo): string {
  const { reference, slot, missing } = info;
  if (!info.plugged) return `Not plugged in. Click + Plug to add ${reference.name} to a slot`;
  const base = slot ? `${slot.label}: ${reference.name}` : reference.name;
  if (missing) return `${base} (file missing)`;
  if (slot && !slot.own) return `${base} (in every prompt)`;
  return base;
}

const drawnBadge = new WeakMap<HTMLElement, MentionBadgeWidget>();

class MentionBadgeWidget extends WidgetType {
  constructor(
    readonly info: StudioMentionInfo,
    readonly from: number,
    readonly to: number,
    readonly handlers: { readonly current: StudioPromptWidgetHandlers } | null,
  ) {
    super();
  }

  private visualKey(): string {
    const { reference, slot, thumbnailUrl, missing } = this.info;
    return [
      reference.id,
      reference.name,
      reference.kind,
      slot?.label ?? "",
      slot?.number ?? "",
      slot?.own ? "1" : "0",
      thumbnailUrl ?? "",
      missing ? "1" : "0",
      this.handlers ? "1" : "0",
    ].join("|");
  }

  override eq(other: MentionBadgeWidget): boolean {
    return (
      this.from === other.from && this.to === other.to && this.visualKey() === other.visualKey()
    );
  }

  override toDOM(): HTMLElement {
    const dom = document.createElement(this.handlers ? "button" : "span");
    if (dom instanceof HTMLButtonElement) {
      dom.type = "button";
      dom.tabIndex = -1;
      dom.addEventListener("mousedown", (event) => event.preventDefault());
      dom.addEventListener("click", () => {
        const now = drawnBadge.get(dom);
        if (now && now.handlers) {
          now.handlers.current.onInspectMention(
            now.info.reference,
            { from: now.from, to: now.to },
            dom,
          );
        }
      });
    }
    this.draw(dom, null);
    return dom;
  }

  override updateDOM(dom: HTMLElement): boolean {
    const previous = drawnBadge.get(dom);
    if (!previous || !previous.handlers !== !this.handlers) return false;
    this.draw(dom, previous);
    return true;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  private draw(dom: HTMLElement, previous: MentionBadgeWidget | null): void {
    drawnBadge.set(dom, this);
    // Avoid rebuilding the <img> when only the mention's document offset shifted while typing.
    if (previous && previous.visualKey() === this.visualKey()) return;

    const { reference, slot, thumbnailUrl, missing } = this.info;
    const tip = mentionTip(this.info);
    dom.className = [
      "cm-widget",
      "cm-studio-ref",
      reference.kind === "audio" && !missing ? "cm-studio-ref--audio" : "",
      missing ? "cm-studio-ref--missing" : "",
      slot && !slot.own ? "cm-studio-ref--shared" : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (this.handlers) {
      dom.setAttribute("aria-label", tip);
      dom.dataset.tip = tip;
    } else {
      dom.setAttribute("aria-hidden", "true");
    }

    dom.replaceChildren();
    const media = document.createElement("span");
    media.className = "cm-studio-ref__thumb";
    if (missing) {
      media.innerHTML = ALERT_SVG;
    } else if (thumbnailUrl) {
      const img = document.createElement("img");
      img.src = thumbnailUrl;
      img.alt = "";
      img.draggable = false;
      media.append(img);
    } else if (reference.kind === "audio") {
      media.innerHTML = AUDIO_SVG;
    } else {
      media.innerHTML = MEDIA_SVG;
    }
    dom.append(media);

    if (slot?.number !== null && slot?.number !== undefined) {
      const num = document.createElement("span");
      num.className = "cm-studio-ref__num";
      num.textContent = String(slot.number);
      dom.append(num);
    }
  }
}

const drawnPlug = new WeakMap<HTMLElement, PlugMentionWidget>();

class PlugMentionWidget extends WidgetType {
  constructor(
    readonly reference: StudioReference,
    readonly handlers: { readonly current: StudioPromptWidgetHandlers },
  ) {
    super();
  }

  override eq(other: PlugMentionWidget): boolean {
    return this.reference.id === other.reference.id && this.reference.name === other.reference.name;
  }

  override toDOM(): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const now = drawnPlug.get(button);
      if (now) now.handlers.current.onPlugMention(now.reference);
    });
    this.draw(button);
    return button;
  }

  override updateDOM(dom: HTMLElement): boolean {
    this.draw(dom);
    return true;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  private draw(dom: HTMLElement): void {
    drawnPlug.set(dom, this);
    dom.className = "cm-widget cm-studio-plug";
    dom.textContent = "+ Plug";
    dom.setAttribute("aria-label", `Plug in ${this.reference.name}`);
    dom.dataset.tip = `Not plugged in. Click to plug ${this.reference.name} into a slot`;
  }
}

const MAX_TIE_LENGTH = 24;

function buildDecorations(
  docText: string,
  meta: StudioPromptMeta,
  handlers: { readonly current: StudioPromptWidgetHandlers } | null,
): DecorationSet {
  const found: Range<Decoration>[] = [];
  const tokens = findStudioTokens(docText, meta);

  for (const token of tokens) {
    if (token.kind === "mention") {
      const info = meta.byId.get(token.reference.id) ?? {
        reference: token.reference,
        plugged: false,
        slot: null,
        thumbnailUrl: null,
        missing: false,
      };
      const tip = mentionTip(info);
      const shouldTie = token.to - token.from <= MAX_TIE_LENGTH;
      if (info.plugged) {
        if (shouldTie) {
          found.push(
            Decoration.mark({ class: "cm-widget-tie", inclusive: true }).range(
              token.from,
              token.to,
            ),
          );
        }
        found.push(
          Decoration.widget({
            widget: new MentionBadgeWidget(info, token.from, token.to, handlers),
            side: 1,
          }).range(token.from),
        );
        found.push(
          Decoration.mark({
            class: info.missing
              ? "cm-studio-mention cm-studio-mention--missing"
              : "cm-studio-mention",
            attributes: { spellcheck: "false", "data-tip": tip },
          }).range(token.from, token.to),
        );
      } else {
        if (shouldTie) {
          found.push(
            Decoration.mark({ class: "cm-widget-tie", inclusive: true }).range(
              token.from,
              token.to,
            ),
          );
        }
        found.push(
          Decoration.mark({
            class: "cm-studio-mention cm-studio-mention--loose",
            attributes: { spellcheck: "false", "data-tip": tip },
          }).range(token.from, token.to),
        );
        if (handlers) {
          found.push(
            Decoration.widget({
              widget: new PlugMentionWidget(token.reference, handlers),
              side: 1,
            }).range(token.to),
          );
        }
      }
      continue;
    }

    if (token.kind === "dialog") {
      const innerCutouts: Span[] = [];
      if (token.lang) innerCutouts.push(token.lang);
      for (const other of tokens) {
        if (other === token) continue;
        if (other.from >= token.openEnd && other.to <= token.closeStart) {
          innerCutouts.push({ from: other.from, to: other.to });
        }
      }
      innerCutouts.sort((a, b) => a.from - b.from);

      found.push(
        Decoration.mark({
          class: "cm-studio-dialog cm-studio-dialog--start cm-studio-dialog-delim",
          attributes: { spellcheck: "false" },
        }).range(token.from, token.openEnd),
      );
      if (token.lang) {
        found.push(
          Decoration.mark({
            class: "cm-studio-dialog cm-studio-dialog-lang",
            attributes: { spellcheck: "false" },
          }).range(token.lang.from, token.lang.to),
        );
      }
      for (const piece of subtractSpans(token.openEnd, token.closeStart, innerCutouts)) {
        found.push(Decoration.mark({ class: "cm-studio-dialog" }).range(piece.from, piece.to));
      }
      found.push(
        Decoration.mark({
          class: "cm-studio-dialog cm-studio-dialog--end cm-studio-dialog-delim",
          attributes: { spellcheck: "false" },
        }).range(token.closeStart, token.to),
      );
      continue;
    }

    if (token.kind === "media-tag") {
      const slotInfo = meta.mediaTags.get(token.canonical);
      found.push(
        Decoration.mark({
          class:
            slotInfo && !slotInfo.filled
              ? "cm-studio-tag cm-studio-tag--media cm-studio-tag--empty"
              : "cm-studio-tag cm-studio-tag--media",
          attributes: {
            spellcheck: "false",
            ...(slotInfo ? { "data-tip": slotInfo.tip } : {}),
          },
        }).range(token.from, token.to),
      );
      continue;
    }

    if (token.kind === "tag") {
      found.push(
        Decoration.mark({
          class: "cm-studio-tag",
          attributes: { spellcheck: "false" },
        }).range(token.from, token.to),
      );
      continue;
    }

    if (token.kind === "cue") {
      found.push(Decoration.mark({ class: "cm-studio-cue" }).range(token.from, token.to));
      continue;
    }

    found.push(
      Decoration.mark({
        class: "cm-studio-section",
        attributes: { spellcheck: "false" },
      }).range(token.from, token.to),
    );
  }

  return Decoration.set(found, true);
}

/** Pushes updated Studio references, slot assignments, or mode into a live editor. */
export const setStudioPromptMeta = StateEffect.define<StudioPromptMeta>();

/** Studio mention/tag highlighting and inline widgets, updated via `setStudioPromptMeta`. */
export function studioPromptExtension(
  initialMeta: StudioPromptMeta,
  handlers: { readonly current: StudioPromptWidgetHandlers } | null,
): Extension {
  const metaField = StateField.define<StudioPromptMeta>({
    create: () => initialMeta,
    update: (current, tr) =>
      tr.effects.reduce(
        (next, effect) => (effect.is(setStudioPromptMeta) ? effect.value : next),
        current,
      ),
  });

  const decorationsField = StateField.define<DecorationSet>({
    create: (state) => buildDecorations(state.doc.toString(), initialMeta, handlers),
    update: (current, tr) => {
      const metaChanged = tr.effects.some((effect) => effect.is(setStudioPromptMeta));
      if (!tr.docChanged && !metaChanged) return current;
      return buildDecorations(tr.state.doc.toString(), tr.state.field(metaField), handlers);
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  return [metaField, decorationsField];
}

/** Clamps insertions so the document never grows past `limit`, matching textarea `maxLength`. */
export function maxTextLength(limit: number): Extension {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.newDoc.length <= limit) return tr;
    let removed = 0;
    tr.changes.iterChanges((fromA, toA) => {
      removed += toA - fromA;
    });
    let room = Math.max(0, limit - (tr.startState.doc.length - removed));
    const clamped: ChangeSpec[] = [];
    let lastToA = 0;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      const raw = inserted.toString();
      const take = raw.slice(0, room);
      room = Math.max(0, room - take.length);
      clamped.push({ from: fromA, to: toA, insert: take });
      lastToA = toA;
    });
    if (clamped.length === 0) return [];
    const changes = tr.startState.changes(clamped);
    if (changes.empty) return [];
    return {
      changes,
      selection: { anchor: changes.mapPos(lastToA, 1) },
      scrollIntoView: tr.scrollIntoView,
    };
  });
}

/** Claims Studio's Alt+Up/Down prompt navigation and Mod+Enter render shortcuts from CodeMirror. */
export const leaveStudioKeysToHost: Extension = [
  leaveModEnterToHost,
  Prec.highest(
    keymap.of([
      { key: "Alt-ArrowUp", run: () => true },
      { key: "Alt-ArrowDown", run: () => true },
    ]),
  ),
];
