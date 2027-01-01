import { useContext, useEffect, useRef, type ReactNode } from "react";
import { useTabList } from "@/shared/hooks/useTabList";
import {
  iconRedo2,
  iconSquareSplitHorizontal,
  iconUndo2,
  iconX,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { holdToCompareProps } from "@/features/editing/holdToCompare";
import { Button } from "@/shared/ui/Button";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

export interface EditorRailTool<T extends string> {
  id: T;
  /** Single-word label under the icon in the tool rail. */
  railLabel: string;
  /** Full tool name shown in the right panel header and rail tooltip. */
  title: string;
  icon: AppIcon;
  /** Disables the tool tab and ignores its number shortcut. */
  disabled?: boolean;
  /** Tooltip text shown while the tool is disabled. */
  disabledTitle?: string;
}

export interface EditorChangeChip<T extends string> {
  key: string;
  label: string;
  tool: T;
  onRemove: () => void;
}

interface EditorWorkspaceProps<T extends string> {
  /** Accessible name for the editor region (e.g. "Image editing"). */
  label: string;
  /** File name shown bold on the left of the 54px footer. */
  fileName?: string;
  tools: ReadonlyArray<EditorRailTool<T>>;
  activeTool: T;
  onSelectTool: (tool: T) => void;
  /** Rail digits owned by the active tool (e.g. `1` for 100% zoom in Fill). */
  reservedDigits?: ReadonlySet<number>;
  modified: Record<T, boolean>;
  locked: boolean;
  /** Media preview stage; omitted in compact hosts without an embedded stage. */
  stage?: ReactNode;
  /** Trim timeline placed between the video preview and the bottom control strip. */
  stageFooter?: ReactNode;
  /** Extra classes on the stage media wrapper (e.g. audio waveform layout). */
  stageClassName?: string;
  /** Left side of the 44px bar under the stage (play, frame step, mute, time). */
  stageLeftControls?: ReactNode;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  comparing?: boolean;
  compareDisabled?: boolean;
  onCompareChange?: (comparing: boolean) => void;
  /** Output dimensions and/or duration summary in the footer. */
  output: ReactNode;
  /** Removable change chips in the footer. */
  chips: ReadonlyArray<EditorChangeChip<T>>;
  hasBackup: boolean;
  dirty: boolean;
  pending?: boolean;
  applying: boolean;
  applyingNode?: ReactNode;
  onApply: () => void;
  onRevertRequested: () => void;
  /** Closes edit mode (exits back to Focus/Inspector). */
  onClose?: () => void;
  /** Fallback reset action when hosted without a Close button. */
  onResetDraft?: () => void;
  children: ReactNode;
}

/**
 * The editor: the stage with its playback bar, then the tools right beside their settings, and a
 * footer with the output, removable change chips, Revert, Close, and Apply.
 */
export function EditorWorkspace<T extends string>({
  label,
  fileName,
  tools,
  activeTool,
  onSelectTool,
  reservedDigits,
  modified,
  locked,
  stage,
  stageFooter,
  stageClassName,
  stageLeftControls,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  comparing = false,
  compareDisabled = true,
  onCompareChange,
  output,
  chips,
  hasBackup,
  dirty,
  pending = false,
  applying,
  applyingNode,
  onApply,
  onRevertRequested,
  onClose,
  onResetDraft,
  children,
}: EditorWorkspaceProps<T>) {
  const suspended = useContext(DialogSuspendedContext);
  const railRef = useRef<HTMLDivElement>(null);
  const compact = stage === undefined;
  const toolIds = tools.map((entry) => entry.id);
  const isToolDisabled = (id: T) => Boolean(tools.find((entry) => entry.id === id)?.disabled);
  const tabs = useTabList(toolIds, activeTool, onSelectTool, "vertical", isToolDisabled);
  const activeMeta = tools.find((entry) => entry.id === activeTool) ?? tools[0];

  // Number keys 1..7 jump straight to the matching rail tool when not typing.
  useEffect(() => {
    if (locked || suspended) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event)) return;
      const digit = Number(event.key);
      if (!Number.isInteger(digit) || digit < 1 || digit > tools.length) return;
      if (reservedDigits?.has(digit)) return;
      const target = tools[digit - 1];
      if (target.disabled) return;
      event.preventDefault();
      onSelectTool(target.id);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [locked, onSelectTool, reservedDigits, suspended, tools]);

  // Keep the selected tab visible when the rail scrolls horizontally on narrow screens.
  useEffect(() => {
    const selected = railRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    selected?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTool]);

  const compareHandlers = onCompareChange ? holdToCompareProps(onCompareChange) : null;

  return (
    <div
      className={classNames("editor", compact && "editor--compact")}
      role="group"
      aria-label={label}
    >
      {!compact && (
        <div className="editor__stage">
          <div className={classNames("editor__stage-media", stageClassName)}>{stage}</div>
          {stageFooter && <div className="editor__stage-timeline">{stageFooter}</div>}
          <div className="editor__controls">
            {stageLeftControls}
            <span className="editor__grow" aria-hidden="true" />
            {onUndo && (
              <IconButton
                icon={iconUndo2}
                label="Undo"
                tooltip="Undo"
                shortcut={SHORTCUTS.editUndo}
                variant="ghost"
                disabled={locked || !canUndo}
                onClick={onUndo}
              />
            )}
            {onRedo && (
              <IconButton
                icon={iconRedo2}
                label="Redo"
                tooltip="Redo"
                shortcut={SHORTCUTS.editRedo}
                variant="ghost"
                disabled={locked || !canRedo}
                onClick={onRedo}
              />
            )}
            {compareHandlers && (
              <Button
                variant="text"
                icon={iconSquareSplitHorizontal}
                className="editor__compare"
                aria-pressed={comparing}
                disabled={locked || compareDisabled}
                {...compareHandlers}
              >
                <span className="editor__compare-label">Hold for original</span>
              </Button>
            )}
          </div>
        </div>
      )}

      <nav ref={railRef} className="editor__rail" aria-label="Edit tools" {...tabs.tabListProps}>
        {tools.map((tool, index) => {
          const changed = modified[tool.id];
          const toolDisabled = Boolean(tool.disabled);
          const tabLabel = changed ? `${tool.railLabel}, changed` : tool.railLabel;
          return (
            <Tooltip
              key={tool.id}
              content={toolDisabled && tool.disabledTitle ? tool.disabledTitle : tool.title}
              shortcut={
                toolDisabled
                  ? undefined
                  : {
                      label: tool.title,
                      group: "editors",
                      chords: [{ key: String(index + 1) }],
                    }
              }
              placement="left"
            >
              <button
                {...tabs.tabProps(tool.id)}
                className={classNames("editor__rail-btn", changed && "editor__rail-btn--changed")}
                aria-label={tabLabel}
                disabled={locked || toolDisabled}
              >
                <Icon icon={tool.icon} className="editor__rail-icon" />
                <span className="editor__rail-label">{tool.railLabel}</span>
                {changed && <span className="editor__rail-dot" aria-hidden="true" />}
              </button>
            </Tooltip>
          );
        })}
      </nav>

      <aside className="editor__side">
        <header className="editor__side-head">
          <h2 className="editor__side-title">{activeMeta.title}</h2>
          <span className="editor__grow" aria-hidden="true" />
          {onClose && (
            <IconButton
              icon={iconX}
              label="Close editor"
              tooltip="Close"
              shortcut={SHORTCUTS.close}
              variant="ghost"
              disabled={applying}
              onClick={onClose}
            />
          )}
        </header>
        <div className="editor__settings" {...tabs.panelProps(activeTool)}>
          {children}
        </div>
      </aside>

      <footer className="editor__footer">
        {fileName && (
          <strong className="editor__name" title={fileName}>
            {fileName}
          </strong>
        )}
        <div className="editor__output">{output}</div>
        <div className="editor__chips" aria-label="Pending changes">
          {chips.map((chip) => (
            <span key={chip.key} className="editor-chip">
              <button
                type="button"
                className="editor-chip__label"
                disabled={locked}
                onClick={() => onSelectTool(chip.tool)}
              >
                {chip.label}
              </button>
              <button
                type="button"
                className="editor-chip__remove"
                aria-label={`Remove ${chip.label}`}
                disabled={locked}
                onClick={chip.onRemove}
              >
                <Icon icon={iconX} />
              </button>
            </span>
          ))}
        </div>

        {applying && applyingNode ? (
          applyingNode
        ) : (
          <div className="editor__actions">
            {hasBackup && (
              <Tooltip content="Bring back the original file">
                <Button variant="danger" disabled={locked} onClick={onRevertRequested}>
                  Revert
                </Button>
              </Tooltip>
            )}
            {onClose ? (
              <Button disabled={applying} onClick={onClose}>
                Close
              </Button>
            ) : (
              onResetDraft && (
                <Button disabled={locked || (!dirty && !pending)} onClick={onResetDraft}>
                  Reset
                </Button>
              )
            )}
            <Button
              variant="primary"
              className="editor__apply"
              shortcut={SHORTCUTS.applyEdit}
              disabled={locked || !dirty || pending}
              onClick={onApply}
            >
              Apply
            </Button>
          </div>
        )}
      </footer>
    </div>
  );
}
