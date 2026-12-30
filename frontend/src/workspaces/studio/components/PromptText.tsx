import { EditorView } from "@codemirror/view";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import {
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from "react";
import { CodeMirrorEditor } from "@/entities/caption/editor/CodeMirrorEditor";
import { ideogramCompletion } from "@/entities/caption/editor/codeEditorIdeogram";
import {
  addColor,
  addElement,
  NEW_BOX,
  setBox,
} from "@/entities/caption/editor/codeEditorJsonEdits";
import {
  captionWidgets,
  widgetAt,
  type CaptionWidgetHandlers,
} from "@/entities/caption/editor/codeEditorJsonWidgets";
import { useCodeEditorTip } from "@/entities/caption/editor/useCodeEditorTip";
import { editsAsIdeogram } from "@/entities/caption/ideogramCaption";
import { isJsonCaption, jsonCaptionNote } from "@/entities/caption/jsonCaption";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import { notice } from "@/entities/project/editorNotice";
import { MAX_STUDIO_TEXT_LENGTH } from "@/shared/constants";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { iconCircleAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { StudioReference } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { changeEnd, mentionedIn, openMention } from "@/workspaces/studio/lib/mentions";
import {
  buildStudioPromptMeta,
  EMPTY_STUDIO_META,
  leaveStudioKeysToHost,
  maxTextLength,
  setStudioPromptMeta,
  studioPromptExtension,
  type StudioMentionInfo,
  type StudioPromptWidgetHandlers,
} from "@/workspaces/studio/lib/promptEditor";
import {
  emptySlot,
  filledSlots,
  plugAnywhere,
  whyNotPlugged,
  type SlotGroup,
  type SlotRow,
} from "@/workspaces/studio/lib/slots";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { PromptWidgetPopovers, type StudioWidgetPanel } from "./PromptWidgetPopovers";
import { ReferencePicture } from "./ReferencePicture";

const MOST_OFFERED = 8;
const FALLBACK_COLOR = "#808080";

interface PromptTextProps {
  prompt: Prompt;
  groups: readonly SlotGroup[];
  /** What stands in each slot of `groups`; computed when omitted. */
  slotRows?: readonly SlotRow[];
  /** The references the prompt runs with; a name of any other is marked. */
  plugged: ReadonlySet<string>;
  /** Preset name for refusal messages when a loose mention cannot be plugged in. */
  presetName?: string;
  label: string;
  placeholder: string;
  rows?: number;
  ref?: Ref<Pick<HTMLElement, "focus">>;
  /** Called for every key; the calls of one stretch of typing belong together. */
  onType: (change: (prompt: Prompt) => Prompt) => void;
}

/** The names that go on as typed: those that start so, then those with a later word that does. */
function offeredFor(query: string, references: readonly StudioReference[]): StudioReference[] {
  const starts: StudioReference[] = [];
  const within: StudioReference[] = [];
  for (const reference of references) {
    const name = reference.name.toLowerCase();
    if (name.startsWith(query)) starts.push(reference);
    else if (query && name.includes(` ${query}`)) within.push(reference);
  }
  return [...starts, ...within].slice(0, MOST_OFFERED);
}

function placePin(pin: HTMLDivElement | null, root: HTMLDivElement | null, rect: DOMRect | null) {
  if (!pin || !root || !rect) return;
  const host = root.getBoundingClientRect();
  Object.assign(pin.style, {
    left: `${rect.left - host.left}px`,
    top: `${rect.top - host.top}px`,
    width: `${Math.max(1, rect.width)}px`,
    height: `${Math.max(1, rect.height)}px`,
  });
}

/**
 * A Studio prompt backed by CodeMirror: highlights `@mentions`, model/cue tags, section headers,
 * and JSON/Ideogram prompts with inline widgets, without line numbers or folding.
 */
export function PromptText({
  prompt,
  groups,
  slotRows,
  plugged,
  presetName = "This workflow",
  label,
  placeholder,
  rows = 3,
  ref,
  onType,
}: PromptTextProps) {
  const { files, references, say } = useStudio();
  const { captionSpellcheck, captionSpellcheckLanguage } = useEditorOptions();
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReactCodeMirrorRef | null>(null);
  const caretPinRef = useRef<HTMLDivElement>(null);
  const panelPinRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const caretToRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  /** The references named in a text as this field left it. */
  const namedRef = useRef<{ text: string; ids: ReadonlySet<string> } | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [panel, setPanel] = useState<StudioWidgetPanel | null>(null);

  const json = isJsonCaption(prompt.text, null);
  const ideogram = json && editsAsIdeogram(prompt.text);
  const note = json ? jsonCaptionNote(prompt.text) : null;

  const resolvedRows = useMemo(
    () => slotRows ?? filledSlots(prompt, groups, references),
    [groups, prompt, references, slotRows],
  );
  const promptMeta = useMemo(
    () =>
      buildStudioPromptMeta({
        references,
        groups,
        slotRows: resolvedRows,
        plugged,
        files,
        json,
      }),
    [files, groups, json, plugged, references, resolvedRows],
  );

  const focusEditor = useCallback((options?: FocusOptions) => {
    const target =
      editorRef.current?.view?.contentDOM ??
      rootRef.current?.querySelector<HTMLElement>("[contenteditable='true'], textarea");
    target?.focus(options);
  }, []);
  useImperativeHandle(ref, () => ({ focus: focusEditor }), [focusEditor]);

  const offered = mention ? offeredFor(mention.query, references) : [];
  const open = offered.length > 0;
  const chosen = Math.min(active, offered.length - 1);

  const closePanel = useCallback(() => {
    setPanel(null);
    focusEditor();
  }, [focusEditor]);

  const openPanelAt = useCallback((next: StudioWidgetPanel, rect: DOMRect) => {
    setMention(null);
    placePin(panelPinRef.current, rootRef.current, rect);
    setPanel(next);
  }, []);

  const promptMetaRef = useLatestRef(promptMeta);
  const assignEditorRef = useCallback(
    (instance: ReactCodeMirrorRef | null) => {
      const previous = editorRef.current?.view;
      editorRef.current = instance;
      if (instance?.view && instance.view !== previous) {
        instance.view.dispatch({ effects: setStudioPromptMeta.of(promptMetaRef.current) });
      }
    },
    [promptMetaRef],
  );

  // Push updated references, slot plugs, thumbnails, and JSON mode into CodeMirror without
  // reconfiguring the editor on every render.
  useLayoutEffect(() => {
    const view = editorRef.current?.view;
    if (view) view.dispatch({ effects: setStudioPromptMeta.of(promptMeta) });
  }, [promptMeta]);

  const shownRef = useRef(prompt.text);
  useLayoutEffect(() => {
    const before = shownRef.current;
    shownRef.current = prompt.text;
    const view = editorRef.current?.view;
    if (view) {
      const currentDoc = view.state.doc.toString();
      if (currentDoc !== prompt.text) {
        const target =
          caretToRef.current ??
          (view.hasFocus && namedRef.current?.text !== prompt.text
            ? changeEnd(before, prompt.text)
            : null);
        syncingRef.current = true;
        view.dispatch({
          changes: { from: 0, to: currentDoc.length, insert: prompt.text },
          ...(target !== null
            ? { selection: { anchor: Math.min(target, prompt.text.length) }, scrollIntoView: true }
            : {}),
        });
        syncingRef.current = false;
        if (caretToRef.current !== null) {
          view.focus();
          caretToRef.current = null;
        }
      } else if (caretToRef.current !== null) {
        view.focus();
        view.dispatch({
          selection: { anchor: Math.min(caretToRef.current, currentDoc.length) },
          scrollIntoView: true,
        });
        caretToRef.current = null;
      }
      return;
    }

    // Fallback for test environments where CodeMirror is mocked as a textarea.
    const area = rootRef.current?.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) return;
    if (caretToRef.current !== null) {
      area.focus();
      area.setSelectionRange(caretToRef.current, caretToRef.current);
      caretToRef.current = null;
    } else if (document.activeElement === area && namedRef.current?.text !== prompt.text) {
      // Undone or redone while writing: the browser would leave the caret at the very end.
      const at = changeEnd(before, prompt.text);
      area.setSelectionRange(at, at);
    }
  }, [prompt.text]);

  // Anchor the `@` completion menu right under the `@` character in real CodeMirror.
  useLayoutEffect(() => {
    if (!mention) return;
    const view = editorRef.current?.view;
    if (!view) return;
    const pos = Math.min(mention.start, view.state.doc.length);
    const coords = view.coordsAtPos(pos);
    if (!coords) return;
    placePin(
      caretPinRef.current,
      rootRef.current,
      new DOMRect(coords.left, coords.top, 1, coords.bottom - coords.top),
    );
  }, [mention, prompt.text]);

  const idsIn = useCallback(
    (text: string) => new Set(mentionedIn(text, references).map(({ id }) => id)),
    [references],
  );
  const namedBefore = useCallback(
    () => (namedRef.current?.text === prompt.text ? namedRef.current.ids : idsIn(prompt.text)),
    [idsIn, prompt.text],
  );

  /** Plugs in the references `text` names since this field last looked. */
  const withNewlyNamed = useCallback(
    (text: string) => {
      const before = namedBefore();
      const named = mentionedIn(text, references);
      namedRef.current = { text, ids: new Set(named.map(({ id }) => id)) };
      const added = named.filter(({ id }) => !before.has(id));
      return (typed: Prompt) =>
        added.reduce((next, reference) => plugAnywhere(next, groups, reference), {
          ...typed,
          text,
        });
    },
    [groups, namedBefore, references],
  );

  const handleEditorChange = useCallback(
    (rawText: string) => {
      if (syncingRef.current) return;
      const text =
        rawText.length > MAX_STUDIO_TEXT_LENGTH
          ? rawText.slice(0, MAX_STUDIO_TEXT_LENGTH)
          : rawText;
      const view = editorRef.current?.view;
      const head =
        view?.state.selection.main.head ??
        rootRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.selectionStart ??
        text.length;
      const next = openMention(text, head);
      setMention(next);
      setActive(0);
      if (next && offeredFor(next.query, references).length > 0) {
        // Still being named: "@Mara" may go on as "@Mara's voice".
        namedRef.current = { text, ids: namedBefore() };
        onType((typed) => ({ ...typed, text }));
        return;
      }
      onType(withNewlyNamed(text));
    },
    [namedBefore, onType, references, withNewlyNamed],
  );

  const replaceRange = useCallback(
    (from: number, to: number, insert: string, cursorAt: number, alsoPlug?: StudioReference) => {
      const text = `${prompt.text.slice(0, from)}${insert}${prompt.text.slice(to)}`;
      if (text.length > MAX_STUDIO_TEXT_LENGTH) return;
      const view = editorRef.current?.view;
      if (view) {
        syncingRef.current = true;
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: cursorAt },
          scrollIntoView: true,
        });
        view.focus();
        syncingRef.current = false;
      } else {
        caretToRef.current = cursorAt;
      }
      const change = withNewlyNamed(text);
      onType((typed) => {
        const updated = change(typed);
        return alsoPlug ? plugAnywhere(updated, groups, alsoPlug) : updated;
      });
    },
    [groups, onType, prompt.text, withNewlyNamed],
  );

  const take = (reference: StudioReference) => {
    if (!mention) return;
    const end = mention.start + 1 + mention.query.length;
    const replaceTo = prompt.text[end] === " " ? end + 1 : end;
    setMention(null);
    replaceRange(
      mention.start,
      replaceTo,
      `@${reference.name} `,
      mention.start + reference.name.length + 2,
    );
  };

  const leave = useCallback(() => {
    setMention(null);
    const before = namedBefore();
    if ([...idsIn(prompt.text)].some((id) => !before.has(id))) {
      onType(withNewlyNamed(prompt.text));
    }
  }, [idsIn, namedBefore, onType, prompt.text, withNewlyNamed]);

  const mentionHandlersRef = useLatestRef<StudioPromptWidgetHandlers>({
    onInspectMention: (reference, range, widget) => {
      openPanelAt(
        { kind: "mention", referenceId: reference.id, range },
        widget.getBoundingClientRect(),
      );
    },
    onPlugMention: (reference) => {
      const next = plugAnywhere(prompt, groups, reference);
      if (next === prompt) {
        say(notice.refusal(whyNotPlugged(prompt, groups, reference, presetName)));
        return;
      }
      onType((current) => plugAnywhere(current, groups, reference));
    },
  });

  const ideogramHandlersRef = useLatestRef<CaptionWidgetHandlers>({
    onHot: () => {},
    onUse: (kind, index, widget) => {
      const view = editorRef.current?.view;
      if (!view) return;
      const rect = widget.getBoundingClientRect();
      if (kind === "number") return;
      if (kind === "add-box") {
        setBox(view, index, NEW_BOX);
        openPanelAt({ kind: "box", index }, rect);
      } else if (kind === "add-element") {
        addElement(view);
      } else if (kind === "add-color") {
        const added = addColor(view, index, FALLBACK_COLOR);
        if (added >= 0) openPanelAt({ kind: "color", index: added }, rect);
      } else {
        openPanelAt({ kind, index }, rect);
      }
    },
  });

  const studioExtension = useMemo(
    () => [
      leaveStudioKeysToHost,
      maxTextLength(MAX_STUDIO_TEXT_LENGTH),
      studioPromptExtension(EMPTY_STUDIO_META, mentionHandlersRef),
      EditorView.updateListener.of((update) => {
        if (update.focusChanged && !update.view.hasFocus) {
          setMention(null);
          return;
        }
        if (update.selectionSet && !update.docChanged) {
          const docText = update.state.doc.toString();
          const head = update.state.selection.main.head;
          setMention((current) => {
            if (!current) return null;
            const next = openMention(docText, head);
            if (next && next.start === current.start && next.query === current.query) {
              return current;
            }
            return next;
          });
        }
      }),
    ],
    [mentionHandlersRef],
  );

  const extensions = useMemo(
    () => [
      ...studioExtension,
      ...(ideogram
        ? [
            ideogramCompletion,
            captionWidgets({
              aspect: 1,
              handlers: ideogramHandlersRef,
              folding: false,
              history: false,
            }),
          ]
        : []),
    ],
    [ideogram, ideogramHandlersRef, studioExtension],
  );

  const contentAttributes = useMemo<Record<string, string>>(() => {
    const attrs: Record<string, string> = {
      ...STORY_FIELD,
      role: "combobox",
      "aria-autocomplete": "list",
      "aria-expanded": open ? "true" : "false",
    };
    if (open) {
      attrs["aria-controls"] = listId;
      attrs["aria-activedescendant"] = `${listId}-${chosen}`;
    }
    return attrs;
  }, [chosen, listId, open]);

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (ideogram && event.ctrlKey && event.code === "Space") {
      const view = editorRef.current?.view;
      if (view?.hasFocus) {
        const cursor = view.state.selection.main.head;
        const widget = widgetAt(view.state, cursor);
        const at = view.coordsAtPos(cursor);
        if (widget && at) {
          event.preventDefault();
          event.stopPropagation();
          openPanelAt(widget, new DOMRect(at.left, at.top, 1, at.bottom - at.top));
          return;
        }
      }
    }

    if (!open || event.nativeEvent.isComposing || event.altKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      setActive((chosen + step + offered.length) % offered.length);
    } else if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      take(offered[chosen]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMention(null);
    }
  };

  const handleSwapMention = (range: { from: number; to: number }, next: StudioReference) => {
    const after = prompt.text.slice(range.to);
    const pad = /^[\p{L}\p{N}_]/u.test(after) ? " " : "";
    const insert = `@${next.name}${pad}`;
    replaceRange(range.from, range.to, insert, range.from + insert.length, next);
  };

  const handleUnplugMention = (info: StudioMentionInfo) => {
    if (!info.slot?.own) return;
    const group = groups[info.slot.groupIndex];
    const index = info.slot.slotIndex;
    if (!group) return;
    onType((current) => emptySlot(current, group, index));
  };

  const tip = useCodeEditorTip();

  return (
    <div
      ref={rootRef}
      className={classNames("studio-text", json && "studio-text--json")}
      style={{ "--rows": rows } as CSSProperties}
      onKeyDownCapture={onKeyDownCapture}
      {...tip.handlers}
    >
      <CodeMirrorEditor
        ref={assignEditorRef}
        language={json ? "json" : "plaintext"}
        className={classNames(
          "code-editor--caption",
          "studio-text__editor",
          !json && "code-editor--prose",
        )}
        value={prompt.text}
        placeholder={placeholder}
        aria-label={label}
        lineNumbers={false}
        folding={false}
        history={false}
        indentWithTab={json}
        spellcheck={captionSpellcheck && !json}
        spellcheckLanguage={captionSpellcheckLanguage}
        contentAttributes={contentAttributes}
        extensions={extensions}
        onChange={handleEditorChange}
        onBlur={leave}
      />
      <div ref={caretPinRef} className="studio-text__pin" aria-hidden="true" />
      <div ref={panelPinRef} className="studio-text__pin" aria-hidden="true" />
      {tip.bubble}
      <AnchoredLayer
        anchorRef={caretPinRef}
        floatingRef={layerRef}
        open={open}
        placement="bottom-start"
        className="menu studio-offers"
      >
        <div id={listId} role="listbox" aria-label="References">
          {offered.map((reference, index) => (
            /* oxlint-disable-next-line
               jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
               -- activedescendant option; the prompt keeps the focus */
            <div
              key={reference.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === chosen}
              className={classNames("menu__item", index === chosen && "studio-offers__on")}
              onPointerMove={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => take(reference)}
            >
              <ReferencePicture reference={reference} />
              <span className="menu__label">{reference.name}</span>
            </div>
          ))}
        </div>
      </AnchoredLayer>
      <PromptWidgetPopovers
        panel={panel}
        pinRef={panelPinRef}
        value={prompt.text}
        references={references}
        mentionInfo={promptMeta.byId}
        onClose={closePanel}
        onEditView={(change) => {
          const view = editorRef.current?.view;
          if (view) change(view);
        }}
        onSwapMention={handleSwapMention}
        onUnplugMention={handleUnplugMention}
      />
      {note && (
        <p className="studio-text__note">
          <Icon icon={iconCircleAlert} className="studio-text__note-icon" />
          <Tooltip content={note} whenTruncated>
            <span className="studio-text__note-text">{note}</span>
          </Tooltip>
        </p>
      )}
    </div>
  );
}
