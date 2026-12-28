import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from "react";
import { MAX_STUDIO_TEXT_LENGTH } from "@/shared/constants";
import { classNames } from "@/shared/lib/classNames";
import type { StudioReference } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { changeEnd, mentionedIn, openMention, textRuns } from "@/workspaces/studio/lib/mentions";
import { plugAnywhere, type SlotGroup } from "@/workspaces/studio/lib/slots";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { ReferencePicture } from "./ReferencePicture";

const MOST_OFFERED = 8;

interface PromptTextProps {
  prompt: Prompt;
  groups: readonly SlotGroup[];
  /** The references the prompt runs with; a name of any other is marked. */
  plugged: ReadonlySet<string>;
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

/**
 * A prompt, with the references it names marked. "@" offers them, and one that is named gets
 * plugged in. The marks lie under a textarea whose ground is clear.
 */
export function PromptText({
  prompt,
  groups,
  plugged,
  label,
  placeholder,
  rows = 3,
  ref,
  onType,
}: PromptTextProps) {
  const { references } = useStudio();
  const listId = useId();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const underRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLSpanElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const caretToRef = useRef<number | null>(null);
  /** The references named in a text as this field left it. */
  const namedRef = useRef<{ text: string; ids: ReadonlySet<string> } | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  useImperativeHandle(ref, () => ({ focus: (options) => areaRef.current?.focus(options) }), []);

  const offered = mention ? offeredFor(mention.query, references) : [];
  const open = offered.length > 0;
  const chosen = Math.min(active, offered.length - 1);

  const shownRef = useRef(prompt.text);
  useLayoutEffect(() => {
    const before = shownRef.current;
    shownRef.current = prompt.text;
    const area = areaRef.current;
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

  const idsIn = (text: string) => new Set(mentionedIn(text, references).map(({ id }) => id));
  const namedBefore = () =>
    namedRef.current?.text === prompt.text ? namedRef.current.ids : idsIn(prompt.text);

  /** Plugs in the references ``text`` names since this field last looked. */
  const withNewlyNamed = (text: string) => {
    const before = namedBefore();
    const named = mentionedIn(text, references);
    namedRef.current = { text, ids: new Set(named.map(({ id }) => id)) };
    const added = named.filter(({ id }) => !before.has(id));
    return (typed: Prompt) =>
      added.reduce((next, reference) => plugAnywhere(next, groups, reference), { ...typed, text });
  };

  const type = (area: HTMLTextAreaElement) => {
    const text = area.value;
    const next = openMention(text, area.selectionStart);
    setMention(next);
    setActive(0);
    if (next && offeredFor(next.query, references).length > 0) {
      // Still being named: "@Mara" may go on as "@Mara's voice".
      namedRef.current = { text, ids: namedBefore() };
      onType((typed) => ({ ...typed, text }));
      return;
    }
    onType(withNewlyNamed(text));
  };

  const take = (reference: StudioReference) => {
    if (!mention) return;
    const end = mention.start + 1 + mention.query.length;
    const rest = prompt.text.slice(end).replace(/^ /, "");
    const text = `${prompt.text.slice(0, mention.start)}@${reference.name} ${rest}`;
    if (text.length > MAX_STUDIO_TEXT_LENGTH) return;
    caretToRef.current = mention.start + reference.name.length + 2;
    setMention(null);
    onType(withNewlyNamed(text));
  };

  const leave = () => {
    setMention(null);
    const before = namedBefore();
    if ([...idsIn(prompt.text)].some((id) => !before.has(id))) onType(withNewlyNamed(prompt.text));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open || event.nativeEvent.isComposing || event.altKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      setActive((chosen + step + offered.length) % offered.length);
    } else if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
      event.preventDefault();
      take(offered[chosen]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMention(null);
    }
  };

  return (
    <div className="studio-text" style={{ "--rows": rows } as CSSProperties}>
      <div ref={underRef} className="studio-text__under" aria-hidden="true">
        {textRuns(prompt.text, references).map(({ text, reference }, index) =>
          reference ? (
            <mark
              key={index}
              className={classNames(!plugged.has(reference.id) && "studio-text__loose")}
            >
              {text}
            </mark>
          ) : (
            text
          ),
        )}
        {/* Keeps a last empty line as high as one with text. */}
        <wbr />
      </div>
      {mention && (
        <div className="studio-text__under studio-text__under--caret" aria-hidden="true">
          {prompt.text.slice(0, mention.start)}
          <span ref={caretRef}>@</span>
        </div>
      )}
      <textarea
        {...STORY_FIELD}
        ref={areaRef}
        value={prompt.text}
        maxLength={MAX_STUDIO_TEXT_LENGTH}
        spellCheck={false}
        placeholder={placeholder}
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${chosen}` : undefined}
        onChange={(event) => type(event.target)}
        onKeyDown={onKeyDown}
        onBlur={leave}
        onScroll={(event) => {
          if (underRef.current) underRef.current.scrollTop = event.currentTarget.scrollTop;
        }}
      />
      <AnchoredLayer
        anchorRef={caretRef}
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
    </div>
  );
}
