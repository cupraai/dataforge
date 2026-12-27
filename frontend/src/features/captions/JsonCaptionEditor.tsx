import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from "react";
import { BoxPanel, ColorPanel } from "@/features/captions/CaptionWidgetPanel";
import type { CaptionPicture } from "@/features/captions/captionPicture";
import { pictureColors } from "@/entities/edit/pictureColors";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useOutsidePointerDown } from "@/shared/hooks/usePopupMenu";
import { ideogramPartsOf } from "@/entities/caption/editor/codeEditorIdeogramParts";
import {
  addColor,
  addElement,
  NEW_BOX,
  removeBox,
  removeColor,
  setBox,
  setChoice,
  setColor,
} from "@/entities/caption/editor/codeEditorJsonEdits";
import {
  elementAt,
  revealElement,
  setLiveElements,
  widgetAt,
  type CaptionWidgetHandlers,
} from "@/entities/caption/editor/codeEditorJsonWidgets";
import { ideogramBoxes } from "@/entities/caption/ideogramCaption";
import { matchesShortcut, SHORTCUTS } from "@/shared/lib/shortcuts";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { CaptionEditor, type CaptionEditorProps } from "@/entities/caption/ui/CaptionEditor";
import { Menu, MenuItem } from "@/shared/ui/Menu";

const FALLBACK_COLOR = "#808080";
const TIP_DELAY_MS = 400;

type PanelKind = "box" | "color" | "choice";

interface JsonCaptionEditorProps extends Omit<CaptionEditorProps, "json" | "aspect" | "widgets"> {
  /** The picture its boxes belong to; without one a box is set by its numbers alone. */
  picture: CaptionPicture | null;
  /** The element chosen here or on the picture: its lines are marked and brought into view. */
  activeElement?: number | null;
  /** The element pointed at here or on the picture. */
  hotElement?: number | null;
  onHotElementChange?: (index: number | null) => void;
  ref?: Ref<ReactCodeMirrorRef>;
}

/** A JSON caption whose boxes, colors and fixed values can be changed beside their text. */
export function JsonCaptionEditor({
  picture,
  activeElement = null,
  hotElement = null,
  onActiveElementChange,
  onHotElementChange,
  editable = true,
  value,
  ref,
  ...props
}: JsonCaptionEditorProps) {
  const editorRef = useRef<ReactCodeMirrorRef | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [panel, setPanel] = useState<{ kind: PanelKind; index: number } | null>(null);

  const assignRef = useCallback(
    (instance: ReactCodeMirrorRef | null) => {
      editorRef.current = instance;
      if (typeof ref === "function") ref(instance);
      else if (ref) ref.current = instance;
    },
    [ref],
  );

  // The panel hangs on a pin, since a widget is drawn anew as its value changes.
  const openPanel = (kind: PanelKind, index: number, at: DOMRect) => {
    const root = rootRef.current?.getBoundingClientRect();
    const pin = pinRef.current;
    if (!root || !pin) return;
    Object.assign(pin.style, {
      left: `${at.left - root.left}px`,
      top: `${at.top - root.top}px`,
      width: `${at.width}px`,
      height: `${at.height}px`,
    });
    setPanel({ kind, index });
  };

  const closePanel = useCallback(() => {
    setPanel(null);
    editorRef.current?.view?.focus();
  }, []);

  const handlers = useLatestRef<CaptionWidgetHandlers>({
    onHot: (index) => onHotElementChange?.(index),
    onUse: (kind, index, widget) => {
      const view = editorRef.current?.view;
      if (!view) return;
      const at = widget.getBoundingClientRect();
      if (kind === "number") {
        onActiveElementChange?.(activeElement === index ? null : index);
      } else if (kind === "add-box") {
        setBox(view, index, NEW_BOX);
        onActiveElementChange?.(index);
        openPanel("box", index, at);
      } else if (kind === "add-element") {
        addElement(view);
      } else if (kind === "add-color") {
        void (picture ? pictureColors(picture.url) : Promise.resolve([])).then((colors) => {
          const used = new Set(
            ideogramPartsOf(view.state.doc.toString()).colors.map((c) => c.value),
          );
          const color = colors.find((candidate) => !used.has(candidate)) ?? FALLBACK_COLOR;
          const added = addColor(view, index, color);
          if (added >= 0) openPanel("color", added, at);
        });
      } else {
        if (kind === "box") onActiveElementChange?.(index);
        openPanel(kind, index, at);
      }
    },
  });

  // Chosen on the picture: the text follows. Chosen by the cursor, it is there already.
  useEffect(() => {
    const view = editorRef.current?.view;
    if (!view) return;
    view.dispatch({ effects: setLiveElements.of({ active: activeElement, hot: hotElement }) });
    if (activeElement === null) return;
    if (elementAt(view.state, view.state.selection.main.head) !== activeElement) {
      revealElement(view, activeElement);
    }
  }, [activeElement, hotElement]);

  useOutsidePointerDown([panelRef, pinRef], closePanel, panel !== null);
  const panelKey = panel && `${panel.kind}-${panel.index}`;
  useEffect(() => {
    if (!panelKey) return;
    const node = panelRef.current;
    const first =
      node?.querySelector<HTMLElement>('[data-first], [aria-checked="true"]') ??
      node?.querySelector<HTMLElement>("button, input");
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  }, [panelKey]);

  const parts = useMemo(() => (panel ? ideogramPartsOf(value) : null), [panel, value]);
  const color = panel?.kind === "color" ? parts?.colors[panel.index] : undefined;
  const choice = panel?.kind === "choice" ? parts?.choices[panel.index] : undefined;
  const edit = (change: (view: NonNullable<ReactCodeMirrorRef["view"]>) => void) => {
    const view = editorRef.current?.view;
    if (view) change(view);
  };

  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const view = editorRef.current?.view;
    if (!view?.hasFocus || !event.ctrlKey || event.code !== "Space") return;
    const cursor = view.state.selection.main.head;
    const widget = widgetAt(view.state, cursor);
    const at = view.coordsAtPos(cursor);
    if (!widget || !at) return;
    event.preventDefault();
    event.stopPropagation();
    openPanel(widget.kind, widget.index, new DOMRect(at.left, at.top, 0, at.bottom - at.top));
  };

  // One step back at a time: first the chosen element, then the file.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (activeElement === null || !matchesShortcut(event.nativeEvent, SHORTCUTS.close)) return;
    event.preventDefault();
    event.stopPropagation();
    onActiveElementChange?.(null);
  };

  const tip = useWidgetTip();

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- keys of the editor inside
    <div
      ref={rootRef}
      className="json-caption"
      onKeyDownCapture={editable ? handleKeyDownCapture : undefined}
      onKeyDown={handleKeyDown}
      {...tip.handlers}
    >
      <CaptionEditor
        {...props}
        ref={assignRef}
        json
        value={value}
        editable={editable}
        aspect={picture?.aspect}
        widgets={editable ? handlers : undefined}
        onActiveElementChange={onActiveElementChange}
      />
      <div ref={pinRef} className="json-caption__pin" aria-hidden="true" />
      {tip.bubble}
      {choice && panel ? (
        <Menu
          menu={{ open: true, menuId, rootRef: pinRef, panelRef }}
          label={choice.key}
          className="json-caption__menu"
        >
          {choice.options.map((option) => (
            <MenuItem
              key={option}
              kind="radio"
              checked={option === choice.value}
              label={option}
              onKeyDown={(event) => event.key === "Escape" && closeFromKey(event, closePanel)}
              onSelect={() => {
                edit((view) => setChoice(view, panel.index, option));
                closePanel();
              }}
            />
          ))}
        </Menu>
      ) : (
        <AnchoredLayer
          anchorRef={pinRef}
          floatingRef={panelRef}
          open={panel?.kind === "box" || color !== undefined}
          className="json-caption__panel"
          role="dialog"
          label={panel?.kind === "box" ? `Box ${panel.index + 1}` : "Color"}
          onKeyDown={(event) => event.key === "Escape" && closeFromKey(event, closePanel)}
        >
          {panel?.kind === "box" && (
            <BoxPanel
              picture={picture}
              index={panel.index}
              boxes={ideogramBoxes(value) ?? []}
              onChange={(bounds) => edit((view) => setBox(view, panel.index, bounds))}
              onRemove={() => {
                edit((view) => removeBox(view, panel.index));
                closePanel();
              }}
              onChooseElement={(index) => {
                onActiveElementChange?.(index);
                setPanel({ kind: "box", index });
              }}
            />
          )}
          {panel?.kind === "color" && color && (
            <ColorPanel
              picture={picture}
              value={color.value}
              onChange={(next) => edit((view) => setColor(view, panel.index, next))}
              onRemove={() => {
                edit((view) => removeColor(view, panel.index));
                closePanel();
              }}
            />
          )}
        </AnchoredLayer>
      )}
    </div>
  );
}

function closeFromKey(event: KeyboardEvent, close: () => void) {
  event.preventDefault();
  event.stopPropagation();
  close();
}

/** Names the widget under the pointer; they are drawn by the editor, out of `Tooltip`'s reach. */
function useWidgetTip() {
  const anchorRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [label, setLabel] = useState<string | null>(null);

  const hide = useCallback(() => {
    clearTimeout(timerRef.current);
    anchorRef.current = null;
    setLabel(null);
  }, []);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  const show = (event: MouseEvent<HTMLElement>) => {
    const target =
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tip]") : null;
    if (target === anchorRef.current) return;
    hide();
    if (!target) return;
    anchorRef.current = target;
    timerRef.current = setTimeout(() => setLabel(target.dataset.tip ?? null), TIP_DELAY_MS);
  };

  return {
    handlers: { onMouseOver: show, onMouseLeave: hide, onMouseDownCapture: hide },
    bubble: (
      <AnchoredLayer
        anchorRef={anchorRef}
        open={label !== null}
        placement="bottom-center"
        offset={8}
        gutter={8}
        className="tooltip__bubble"
        role="tooltip"
      >
        {label}
        <span className="tooltip__arrow" aria-hidden="true" />
      </AnchoredLayer>
    ),
  };
}
