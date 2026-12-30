import { useEffect, useId, useRef, type KeyboardEvent, type RefObject } from "react";
import { ideogramPartsOf } from "@/entities/caption/editor/codeEditorIdeogramParts";
import {
  removeBox,
  removeColor,
  setBox,
  setChoice,
  setColor,
} from "@/entities/caption/editor/codeEditorJsonEdits";
import { ideogramBoxes } from "@/entities/caption/ideogramCaption";
import { BoxPanel, ColorPanel } from "@/features/captions/CaptionWidgetPanel";
import { useOutsidePointerDown } from "@/shared/hooks/usePopupMenu";
import { iconX } from "@/shared/icons";
import type { StudioReference } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Button } from "@/shared/ui/Button";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import type { StudioMentionInfo } from "@/workspaces/studio/lib/promptEditor";
import { ReferencePicture } from "./ReferencePicture";
import type { EditorView } from "@codemirror/view";

export type StudioWidgetPanel =
  | { kind: "mention"; referenceId: string; range: { from: number; to: number } }
  | { kind: "box" | "color" | "choice"; index: number };

interface PromptWidgetPopoversProps {
  panel: StudioWidgetPanel | null;
  pinRef: RefObject<HTMLDivElement | null>;
  value: string;
  references: readonly StudioReference[];
  mentionInfo: ReadonlyMap<string, StudioMentionInfo>;
  onClose: () => void;
  onEditView: (change: (view: EditorView) => void) => void;
  onSwapMention: (range: { from: number; to: number }, next: StudioReference) => void;
  onUnplugMention: (info: StudioMentionInfo) => void;
}

function closeFromKey(event: KeyboardEvent, close: () => void) {
  event.preventDefault();
  event.stopPropagation();
  close();
}

/** Floating popovers opened by Studio inline mention widgets and Ideogram JSON widgets. */
export function PromptWidgetPopovers({
  panel,
  pinRef,
  value,
  references,
  mentionInfo,
  onClose,
  onEditView,
  onSwapMention,
  onUnplugMention,
}: PromptWidgetPopoversProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useOutsidePointerDown([panelRef, pinRef], onClose, panel !== null);

  const panelKey =
    panel === null
      ? null
      : panel.kind === "mention"
        ? `mention-${panel.referenceId}-${panel.range.from}`
        : `${panel.kind}-${panel.index}`;

  useEffect(() => {
    if (!panelKey) return;
    const node = panelRef.current;
    const first =
      node?.querySelector<HTMLElement>('[data-first], [aria-checked="true"]') ??
      node?.querySelector<HTMLElement>("button, input");
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  }, [panelKey]);

  if (!panel) return null;

  if (panel.kind === "mention") {
    const info = mentionInfo.get(panel.referenceId);
    if (!info) return null;
    const others = references.filter((entry) => entry.id !== info.reference.id);
    const slotText = info.slot
      ? info.slot.own
        ? info.slot.label
        : `${info.slot.label} · in every prompt`
      : "Not plugged in";
    return (
      <AnchoredLayer
        anchorRef={pinRef}
        floatingRef={panelRef}
        open
        placement="bottom-start"
        className="studio-mention-card"
        role="dialog"
        label={info.reference.name}
        onKeyDown={(event) => event.key === "Escape" && closeFromKey(event, onClose)}
      >
        <div className="studio-mention-card__head">
          <ReferencePicture reference={info.reference} time />
          <div className="studio-mention-card__meta">
            <strong>@{info.reference.name}</strong>
            <span>{slotText}</span>
          </div>
        </div>
        {info.missing && (
          <p className="studio-mention-card__warning">
            {info.reference.file} is not in the folder any more.
          </p>
        )}
        {info.reference.description.trim() && (
          <p className="studio-mention-card__desc">{info.reference.description.trim()}</p>
        )}
        {others.length > 0 && (
          <div className="studio-mention-card__swap">
            <span className="studio-mention-card__label">Switch mention to</span>
            <div className="studio-mention-card__choices">
              {others.map((other) => (
                <button
                  key={other.id}
                  type="button"
                  className="studio-mention-card__choice"
                  onClick={() => {
                    onSwapMention(panel.range, other);
                    onClose();
                  }}
                >
                  <ReferencePicture reference={other} />
                  <span>{other.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {info.slot?.own && (
          <div className="studio-mention-card__foot">
            <Button
              size="xs"
              variant="text"
              icon={iconX}
              onClick={() => {
                onUnplugMention(info);
                onClose();
              }}
            >
              Unplug from {info.slot.label}
            </Button>
          </div>
        )}
      </AnchoredLayer>
    );
  }

  const parts = ideogramPartsOf(value);
  const color = panel.kind === "color" ? parts.colors[panel.index] : undefined;
  const choice = panel.kind === "choice" ? parts.choices[panel.index] : undefined;

  if (choice) {
    return (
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
            onKeyDown={(event) => event.key === "Escape" && closeFromKey(event, onClose)}
            onSelect={() => {
              onEditView((view) => setChoice(view, panel.index, option));
              onClose();
            }}
          />
        ))}
      </Menu>
    );
  }

  return (
    <AnchoredLayer
      anchorRef={pinRef}
      floatingRef={panelRef}
      open={panel.kind === "box" || color !== undefined}
      className="json-caption__panel"
      role="dialog"
      label={panel.kind === "box" ? `Box ${panel.index + 1}` : "Color"}
      onKeyDown={(event) => event.key === "Escape" && closeFromKey(event, onClose)}
    >
      {panel.kind === "box" && (
        <BoxPanel
          picture={null}
          index={panel.index}
          boxes={ideogramBoxes(value) ?? []}
          onChange={(bounds) => onEditView((view) => setBox(view, panel.index, bounds))}
          onRemove={() => {
            onEditView((view) => removeBox(view, panel.index));
            onClose();
          }}
          onChooseElement={() => {}}
        />
      )}
      {panel.kind === "color" && color && (
        <ColorPanel
          picture={null}
          value={color.value}
          onChange={(next) => onEditView((view) => setColor(view, panel.index, next))}
          onRemove={() => {
            onEditView((view) => removeColor(view, panel.index));
            onClose();
          }}
        />
      )}
    </AnchoredLayer>
  );
}
