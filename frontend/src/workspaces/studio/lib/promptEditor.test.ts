import { defaultKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { GalleryItem } from "@/shared/types";
import { makePreset, makePrompt, makeReference } from "@/test/studio";
import {
  buildStudioPromptMeta,
  findStudioTokens,
  leaveStudioKeysToHost,
  maxTextLength,
  setStudioPromptMeta,
  studioPromptExtension,
  type StudioPromptWidgetHandlers,
} from "./promptEditor";
import { filledSlots, presetSlots } from "./slots";

vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");

const mara = makeReference("mara", "Mara", { file: "mara.png" });
const wind = makeReference("wind", "Storm wind", { kind: "audio", file: "wind.wav" });
const gone = makeReference("gone", "Ghost", { file: "missing.png" });
const references = [mara, wind, gone];
const groups = presetSlots(makePreset());

function galleryFile(name: string, kind: "image" | "audio" = "image"): GalleryItem {
  return {
    file: {
      path: `/story/${name}`,
      name,
      kind,
      size: 123,
      modified_at: "2026-01-01T00:00:00Z",
      width: 640,
      height: 360,
      duration: kind === "audio" ? 4.2 : null,
      starred: false,
    },
  } as unknown as GalleryItem;
}

const files = new Map<string, GalleryItem>([
  ["mara.png", galleryFile("mara.png", "image")],
  ["wind.wav", galleryFile("wind.wav", "audio")],
]);

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
});

function metaFor(promptRefs: Record<string, string>, json = false) {
  const prompt = makePrompt("p1", { references: promptRefs });
  const slotRows = filledSlots(prompt, groups, references);
  const plugged = new Set(Object.values(promptRefs));
  return buildStudioPromptMeta({ references, groups, slotRows, plugged, files, json });
}

describe("findStudioTokens", () => {
  it("finds mentions, angle tags, media tags, cue tags, and section headers without false positives", () => {
    const meta = metaFor({ "Image 1": "mara" });
    const text = [
      "subject_definitions:",
      "<Subject 1> is @Mara from <Picture 1> and <Picture 2>.",
      "",
      "detailed_description:",
      "[Shot 1] Note: x < 5 and a<b and c>d while @Storm wind rises.",
    ].join("\n");

    const tokens = findStudioTokens(text, meta).map((token) => ({
      kind: token.kind,
      slice: text.slice(token.from, token.to),
      ...(token.kind === "media-tag" ? { canonical: token.canonical } : {}),
    }));

    expect(tokens).toEqual([
      { kind: "section", slice: "subject_definitions:" },
      { kind: "tag", slice: "<Subject 1>" },
      { kind: "mention", slice: "@Mara" },
      { kind: "media-tag", slice: "<Picture 1>", canonical: "<Picture 1>" },
      { kind: "media-tag", slice: "<Picture 2>", canonical: "<Picture 2>" },
      { kind: "section", slice: "detailed_description:" },
      { kind: "cue", slice: "[Shot 1]" },
      { kind: "mention", slice: "@Storm wind" },
    ]);
    expect(meta.mediaTags.get("<Picture 1>")).toEqual({
      filled: true,
      tip: "Media tag · Image 1: Mara",
    });
    expect(meta.mediaTags.get("<Picture 2>")).toEqual({
      filled: false,
      tip: "Media tag · Image 2 (empty)",
    });
  });

  it("keeps @mentions in JSON mode while leaving JSON syntax free of prose tag marks", () => {
    const meta = metaFor({ "Image 1": "mara" }, true);
    const text =
      '{"desc": "@Mara says <d>[English] Hello!</d> from <Picture 1>", "bbox": [100, 200]}';

    const tokens = findStudioTokens(text, meta);

    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ kind: "mention" });
    expect(text.slice(tokens[0].from, tokens[0].to)).toBe("@Mara");
  });

  it("highlights MiniMax H3 dialog blocks, inner tags/mentions, and additional tag forms", () => {
    const meta = metaFor({ "Image 1": "mara" });
    const text = [
      "The woman (S1) beside <First frame> says: <d>[English] Look out, @Mara! <scenetrans> Run!</d>",
      "She adds <d>Now!</d> with <lora:film_v2:0.8> and <cutoff/> before </shot>.",
      "[At 00:03.000, camera cuts to Shot 2, medium close-up on Mara] (S1,S2) <https://example.com>",
    ].join("\n");

    const tokens = findStudioTokens(text, meta).map((token) => {
      if (token.kind === "dialog") {
        return {
          kind: token.kind,
          slice: text.slice(token.from, token.to),
          open: text.slice(token.from, token.openEnd),
          close: text.slice(token.closeStart, token.to),
          lang: token.lang ? text.slice(token.lang.from, token.lang.to) : null,
        };
      }
      return { kind: token.kind, slice: text.slice(token.from, token.to) };
    });

    expect(tokens).toEqual([
      { kind: "cue", slice: "(S1)" },
      { kind: "tag", slice: "<First frame>" },
      {
        kind: "dialog",
        slice: "<d>[English] Look out, @Mara! <scenetrans> Run!</d>",
        open: "<d>",
        close: "</d>",
        lang: "[English]",
      },
      { kind: "mention", slice: "@Mara" },
      { kind: "tag", slice: "<scenetrans>" },
      { kind: "dialog", slice: "<d>Now!</d>", open: "<d>", close: "</d>", lang: null },
      { kind: "tag", slice: "<lora:film_v2:0.8>" },
      { kind: "tag", slice: "<cutoff/>" },
      { kind: "tag", slice: "</shot>" },
      { kind: "cue", slice: "[At 00:03.000, camera cuts to Shot 2, medium close-up on Mara]" },
      { kind: "cue", slice: "(S1,S2)" },
    ]);
  });

  it("bounds unclosed dialog tags without swallowing later valid dialog", () => {
    const meta = metaFor({});
    const text =
      "Draft <d>unclosed line\n\nLater <d>[Japanese] こんにちは</d> and <dialog>Hi!</dialog>.";

    const tokens = findStudioTokens(text, meta).map((token) => ({
      kind: token.kind,
      slice: text.slice(token.from, token.to),
    }));

    expect(tokens).toEqual([
      { kind: "tag", slice: "<d>" },
      { kind: "dialog", slice: "<d>[Japanese] こんにちは</d>" },
      { kind: "dialog", slice: "<dialog>Hi!</dialog>" },
    ]);
  });
});

describe("studioPromptExtension", () => {
  it("decorates dialog blocks cleanly around language tags, inner tags, and mentions", () => {
    const initial = metaFor({ "Image 1": "mara" });
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: "She says: <d>[English] Hello, @Mara! <scenetrans> Go!</d>",
        extensions: [studioPromptExtension(initial, null)],
      }),
    });

    const start = view.dom.querySelector(".cm-studio-dialog--start");
    const end = view.dom.querySelector(".cm-studio-dialog--end");
    const lang = view.dom.querySelector(".cm-studio-dialog-lang");
    expect(start).toHaveTextContent("<d>");
    expect(start).toHaveAttribute("spellcheck", "false");
    expect(end).toHaveTextContent("</d>");
    expect(end).toHaveAttribute("spellcheck", "false");
    expect(lang).toHaveTextContent("[English]");
    expect(lang).toHaveAttribute("spellcheck", "false");

    const dialogText = [...view.dom.querySelectorAll(".cm-studio-dialog")]
      .map((el) => el.textContent)
      .join("");
    expect(dialogText).toBe("<d>[English] Hello, !  Go!</d>");
    expect(view.dom.querySelector(".cm-studio-mention")).toHaveTextContent("@Mara");
    expect(view.dom.querySelector(".cm-studio-ref")).toBeInTheDocument();
    expect(view.dom.querySelector(".cm-studio-tag")).toHaveTextContent("<scenetrans>");
  });
  it("renders inline thumbnail and + Plug widgets, reuses images on edit, and updates live", () => {
    const handlers = {
      onInspectMention: vi.fn<StudioPromptWidgetHandlers["onInspectMention"]>(),
      onPlugMention: vi.fn<StudioPromptWidgetHandlers["onPlugMention"]>(),
    };
    const initial = metaFor({ "Image 1": "mara" });
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: "<Subject 1> @Mara hears @Storm wind and @Ghost in [Shot 1] with <Picture 2>.",
        extensions: [studioPromptExtension(initial, { current: handlers })],
      }),
    });

    const refBadge = view.dom.querySelector<HTMLButtonElement>(".cm-studio-ref")!;
    const imgBefore = refBadge.querySelector("img");
    expect(imgBefore).not.toBeNull();
    expect(refBadge.querySelector(".cm-studio-ref__num")).toHaveTextContent("1");

    refBadge.click();
    expect(handlers.onInspectMention).toHaveBeenCalledWith(mara, { from: 12, to: 17 }, refBadge);

    // Loose mentions render warning marks and clickable + Plug buttons.
    const plugButtons = [...view.dom.querySelectorAll<HTMLButtonElement>(".cm-studio-plug")];
    expect(plugButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Plug in Storm wind",
      "Plug in Ghost",
    ]);
    plugButtons[0].click();
    expect(handlers.onPlugMention).toHaveBeenCalledWith(wind);

    // Tags and cues are decorated, with spellcheck turned off on tags and mentions.
    expect(view.dom.querySelector(".cm-studio-tag")?.textContent).toBe("<Subject 1>");
    expect(view.dom.querySelector(".cm-studio-tag--media.cm-studio-tag--empty")?.textContent).toBe(
      "<Picture 2>",
    );
    expect(view.dom.querySelector(".cm-studio-cue")?.textContent).toBe("[Shot 1]");
    expect(view.dom.querySelector(".cm-studio-mention")).toHaveAttribute("spellcheck", "false");

    // Typing earlier shifts offsets without recreating the thumbnail <img> element.
    view.dispatch({ changes: { from: 0, insert: "Dawn: " } });
    expect(view.dom.querySelector(".cm-studio-ref img")).toBe(imgBefore);

    // Dispatching updated meta plugs Storm wind and Ghost (with audio and missing styling).
    view.dispatch({
      effects: setStudioPromptMeta.of(
        metaFor({ "Image 1": "mara", "Audio 1": "wind", "Image 2": "gone" }),
      ),
    });
    expect(view.dom.querySelectorAll(".cm-studio-plug")).toHaveLength(0);
    expect(view.dom.querySelector(".cm-studio-ref--audio")).toBeInTheDocument();
    expect(view.dom.querySelector(".cm-studio-ref--missing")).toBeInTheDocument();
    expect(view.dom.querySelector(".cm-studio-mention--missing")).toBeInTheDocument();
  });
});

describe("maxTextLength and leaveStudioKeysToHost", () => {
  it("clamps oversized pastes to the configured character limit", () => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: "Hello",
        extensions: [maxTextLength(8)],
      }),
    });

    view.dispatch({ changes: { from: 5, insert: " world!" } });
    expect(view.state.doc.toString()).toBe("Hello wo");

    view.dispatch({ changes: { from: 8, insert: "more" } });
    expect(view.state.doc.toString()).toBe("Hello wo");
  });

  it("keeps Alt+Up/Down from moving lines so Studio can step between prompts", () => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: "First line\nSecond line",
        selection: { anchor: 0 },
        extensions: [leaveStudioKeysToHost, keymap.of(defaultKeymap)],
      }),
    });

    const altDown = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    view.contentDOM.dispatchEvent(altDown);

    expect(view.state.doc.toString()).toBe("First line\nSecond line");
    expect(altDown.defaultPrevented).toBe(true);
  });
});
