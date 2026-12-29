import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchCaption } from "@/entities/caption/api/captions";
import type { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import { captionPlaceholder } from "@/entities/asset/model/captionStatus";
import { mediaLabelFor } from "@/entities/asset/model/itemKind";
import type { VocabularyEntry } from "@/entities/caption/captionVocabulary";
import { cleanFindings, flaggedCaptionPhrases } from "@/entities/asset/model/issues";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import {
  iconArchiveRestore,
  iconCheck,
  iconCircleAlert,
  iconCopy,
  iconFileDiff,
  iconMessageSquareSparkle,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { captionPictureOf } from "@/features/captions/captionPicture";
import { diffCaptionWords } from "@/entities/caption/captionWordDiff";
import { captionNotePosition } from "@/entities/caption/editor/codeEditorIdeogramParts";
import { formatCount, formatShortDate } from "@/shared/lib/format";
import { editsAsIdeogram } from "@/entities/caption/ideogramCaption";
import { isJsonCaption, jsonCaptionNote } from "@/entities/caption/jsonCaption";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import { CaptionEditor } from "@/entities/caption/ui/CaptionEditor";
import {
  CaptionDiffKey,
  CaptionDiffView,
  CaptionWordDiff,
} from "@/entities/caption/ui/CaptionWordDiff";
import { TokenEstimate } from "@/shared/ui/TokenEstimate";
import { CaptionSaveStatus } from "./CaptionSaveStatus";
import { JsonCaptionEditor } from "./JsonCaptionEditor";

const NEXT_UNCAPTIONED_FORWARD_SHORTCUT = {
  ...SHORTCUTS.nextUncaptioned,
  chords: [SHORTCUTS.nextUncaptioned.chords[0]],
};

const NO_PHRASES: readonly string[] = [];

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/** A leave whose caption save failed, waiting on the user. */
interface LeaveFailure {
  /** The caption changed elsewhere, so retrying overwrites it. */
  conflict: boolean;
  leaving: boolean;
  saving: boolean;
  onRetry: () => void;
  onDiscard: () => void;
  onKeep: () => void;
}

interface GalleryItemCaptionProps {
  item: GalleryItem;
  editor: ReturnType<typeof useGalleryItemCaption>;
  completions: readonly VocabularyEntry[];
  searchQuery: string;
  searchRegex: boolean;
  busy: boolean;
  leaving: boolean;
  autoFocus: boolean;
  backupCaption: string | null;
  /** When that backup was made. */
  backupCreatedAt?: string | null;
  showingBackupDiff: boolean;
  onToggleComparison: () => void;
  onLeaveComparison: () => void;
  hasFindings?: boolean;
  onAutoCaption?: () => void;
  onSaveAndNext?: () => void;
  onNextUncaptioned?: () => void;
  canPage?: boolean;
  /** The Ideogram element chosen in the caption or on the picture, and the one pointed at. */
  activeElement?: number | null;
  hotElement?: number | null;
  onActiveElementChange?: (index: number | null) => void;
  onHotElementChange?: (index: number | null) => void;
  leaveFailure: LeaveFailure | null;
}

/** Inspector caption box: recessed editor, footer, in-place backup diff, and next actions. */
export function GalleryItemCaption({
  item,
  editor,
  completions,
  searchQuery,
  searchRegex,
  busy,
  leaving,
  autoFocus,
  backupCaption,
  backupCreatedAt,
  showingBackupDiff,
  onToggleComparison,
  onLeaveComparison,
  hasFindings = false,
  onAutoCaption,
  onSaveAndNext,
  onNextUncaptioned,
  canPage = true,
  activeElement,
  hotElement,
  onActiveElementChange,
  onHotElementChange,
  leaveFailure,
}: GalleryItemCaptionProps) {
  const { caption, saveState, conflict } = editor;
  const { issue_fixes: issueFixes, rule_findings: ruleFindings } = item.review;
  const [jsonNoteExpanded, setJsonNoteExpanded] = useState(false);

  // On a conflict, what the file holds now, so Reload and Overwrite are not chosen blind.
  const [diskCaption, setDiskCaption] = useState<{ path: string; text: string } | null>(null);
  const itemPath = item.file.path;
  useEffect(() => {
    if (!conflict) return;
    let current = true;
    fetchCaption(itemPath)
      .then((fresh) => {
        if (current) setDiskCaption({ path: itemPath, text: fresh.description ?? "" });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [conflict, itemPath]);
  const conflictDiskText =
    conflict && diskCaption?.path === itemPath ? diskCaption.text.trim() : null;

  const flaggedPhrases = useMemo(
    () =>
      hasFindings
        ? flaggedCaptionPhrases([...cleanFindings(issueFixes), ...cleanFindings(ruleFindings)])
        : NO_PHRASES,
    [hasFindings, issueFixes, ruleFindings],
  );
  const { copyState, copyLabel, copyText } = useCopyFeedback();
  const backupText = backupCaption?.trim() ?? "";
  const canRestoreBackup = backupCaption !== null && backupText !== caption.trim();
  const backupSegments = useMemo(
    () => (showingBackupDiff ? diffCaptionWords(caption.trim(), backupText) : []),
    [backupText, caption, showingBackupDiff],
  );
  const backupDate = formatShortDate(backupCreatedAt);
  const json = isJsonCaption(caption, item.caption.extension);
  const ideogram = json && editsAsIdeogram(caption);
  const jsonNote = json ? jsonCaptionNote(caption) : null;
  const words = useMemo(() => countWords(caption), [caption]);

  const picture = useMemo(() => captionPictureOf(item), [item]);
  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const showNotePlace = () => {
    const view = editorRef.current?.view;
    if (!view) return;
    view.focus();
    view.dispatch({
      selection: { anchor: Math.min(captionNotePosition(caption), view.state.doc.length) },
      scrollIntoView: true,
    });
  };
  const editorProps = {
    id: "gallery-item-caption",
    value: caption,
    placeholder: captionPlaceholder(item, mediaLabelFor(item)),
    saveState: conflict ? ("error" as const) : saveState,
    searchQuery,
    searchRegex,
    "aria-label": `Caption for ${item.file.name}`,
    "aria-invalid": saveState === "error" || conflict,
    onChange: editor.handleCaptionChange,
    editable: !leaving && !editor.captionLocked,
    autoFocus,
  };

  return (
    <section className="gallery-item-dialog__caption-editor" aria-label="Caption">
      <header className="gallery-item-dialog__caption-toolbar">
        <div className="gallery-item-dialog__caption-heading">
          <label htmlFor="gallery-item-caption" className="gallery-item-dialog__caption-label">
            Caption
          </label>
          {json && (
            <span className="gallery-item-dialog__caption-tag">
              {ideogram ? "Ideogram 4 JSON" : "JSON"}
            </span>
          )}
        </div>
        <div className="gallery-item-dialog__caption-actions">
          {(backupCaption !== null || showingBackupDiff) && (
            <IconButton
              icon={iconFileDiff}
              size="xs"
              variant="ghost"
              pressed={showingBackupDiff}
              label={
                showingBackupDiff
                  ? `Back to editing the caption for ${item.file.name}`
                  : `Compare the caption for ${item.file.name} with its backup`
              }
              tooltip={
                showingBackupDiff
                  ? "Back to editing"
                  : backupDate
                    ? `Compare with the backup of ${backupDate}`
                    : "Compare with backup"
              }
              onClick={onToggleComparison}
            />
          )}
          {onAutoCaption && (
            <IconButton
              icon={iconMessageSquareSparkle}
              size="xs"
              variant="ghost"
              label={`Auto-caption ${item.file.name}`}
              tooltip="Auto-caption this file"
              disabled={busy || leaving}
              onClick={onAutoCaption}
            />
          )}
          <IconButton
            icon={iconCopy}
            size="xs"
            variant="ghost"
            feedback={copyState}
            label={copyState === "idle" ? "Copy" : copyLabel}
            tooltip={copyState === "idle" ? "Copy caption" : copyLabel}
            disabled={caption.length === 0}
            onClick={() => {
              void copyText(caption);
            }}
          />
        </div>
      </header>

      <div
        className={classNames(
          "gallery-item-dialog__caption-wrap",
          showingBackupDiff && "gallery-item-dialog__caption-wrap--comparing",
        )}
      >
        <div
          className={classNames(
            "gallery-item-dialog__caption-box",
            (saveState === "error" || conflict) && "gallery-item-dialog__caption-box--error",
            saveState === "saved" && "gallery-item-dialog__caption-box--saved",
          )}
        >
          {json ? (
            <JsonCaptionEditor
              {...editorProps}
              // Fresh editor per item: CodeMirror maps selection through a document swap.
              key={item.file.path}
              ref={editorRef}
              className="gallery-item-dialog__caption-cm gallery-item-dialog__caption-cm--json"
              picture={picture}
              activeElement={activeElement}
              hotElement={hotElement}
              onActiveElementChange={onActiveElementChange}
              onHotElementChange={onHotElementChange}
            />
          ) : (
            <CaptionEditor
              {...editorProps}
              key={item.file.path}
              className="gallery-item-dialog__caption-cm"
              completions={completions}
              highlightTerms={flaggedPhrases}
            />
          )}

          <div
            className={classNames(
              "gallery-item-dialog__caption-foot",
              jsonNoteExpanded && jsonNote && "gallery-item-dialog__caption-foot--long",
              saveState === "error" && "gallery-item-dialog__caption-foot--error",
            )}
          >
            {saveState === "idle" && !editor.hasUnsavedChanges ? (
              <span className="gallery-item-dialog__caption-saved">
                {caption.trim().length > 0 ? (
                  <>
                    <Icon icon={iconCheck} className="gallery-item-dialog__caption-saved-icon" />
                    Saved
                  </>
                ) : (
                  "No caption"
                )}
              </span>
            ) : (
              <CaptionSaveStatus
                state={saveState}
                error={editor.saveError}
                onRetry={editor.retrySave}
                onReload={() => void editor.reloadCaption()}
                onOverwrite={() => void editor.overwriteCaption()}
              />
            )}
            {jsonNote !== null && !showingBackupDiff ? (
              <>
                <Tooltip content={jsonNote} disabled={jsonNoteExpanded} whenTruncated>
                  <button
                    type="button"
                    className="gallery-item-dialog__json-error"
                    aria-expanded={jsonNoteExpanded}
                    onClick={() => setJsonNoteExpanded((current) => !current)}
                  >
                    <Icon icon={iconCircleAlert} className="gallery-item-dialog__json-error-icon" />
                    <span className="gallery-item-dialog__json-error-text">{jsonNote}</span>
                  </button>
                </Tooltip>
                <Button
                  variant="text"
                  size="xs"
                  className="gallery-item-dialog__json-show"
                  onClick={showNotePlace}
                >
                  Show
                </Button>
              </>
            ) : (
              // Its two buttons take the room of the counts.
              saveState !== "conflict" && (
                <div className="gallery-item-dialog__caption-counts">
                  <span>
                    {formatCount(words)} {words === 1 ? "word" : "words"}
                  </span>
                  <TokenEstimate text={caption} className="gallery-item-dialog__caption-tokens" />
                </div>
              )
            )}
          </div>
        </div>

        {showingBackupDiff && (
          <div
            className="gallery-item-dialog__caption-compare"
            role="region"
            aria-label={`Caption compared with its backup for ${item.file.name}`}
          >
            <div className="gallery-item-dialog__caption-compare-body">
              {backupCaption !== null && (
                <CaptionDiffView
                  segments={backupSegments}
                  json={json || isJsonCaption(backupCaption, null)}
                />
              )}
            </div>
            <div className="gallery-item-dialog__caption-foot gallery-item-dialog__caption-foot--compare">
              {canRestoreBackup ? (
                <CaptionDiffKey
                  removed="This caption"
                  added={backupDate ? `Backup, ${backupDate}` : "Backup"}
                />
              ) : (
                <span className="gallery-item-dialog__caption-saved">
                  <Icon icon={iconCheck} className="gallery-item-dialog__caption-saved-icon" />
                  Same as the backup
                </span>
              )}
              <Button
                variant="text"
                size="xs"
                icon={iconArchiveRestore}
                disabled={busy || !canRestoreBackup}
                aria-label={`Restore the backed up caption for ${item.file.name}`}
                onClick={() => {
                  if (backupCaption === null) return;
                  editor.handleCaptionChange(backupCaption);
                  onLeaveComparison();
                }}
              >
                Restore
              </Button>
            </div>
          </div>
        )}
      </div>

      {editor.readError && (
        <div className="workspace-save-error" role="alert">
          <p>
            {editor.readError === "encoding"
              ? "Replacing it writes a new UTF-8 caption over the file."
              : "Close the program that has it open, then try again."}
          </p>
          {editor.readError === "encoding" ? (
            <Button onClick={editor.replaceUnreadableCaption}>Replace caption</Button>
          ) : (
            <Button onClick={() => void editor.reloadCaption()}>Try again</Button>
          )}
        </div>
      )}

      {conflictDiskText !== null && !showingBackupDiff && (
        <div
          className="gallery-item-dialog__caption-conflict"
          role="region"
          aria-label={`Your caption compared with the file on disk for ${item.file.name}`}
          tabIndex={0}
        >
          {conflictDiskText === caption.trim() ? (
            <p className="gallery-item-dialog__caption-compare-note">
              The file on disk now matches your caption.
            </p>
          ) : (
            <CaptionWordDiff
              before={caption.trim()}
              after={conflictDiskText}
              legend={{ removed: "Only in yours", added: "On disk now" }}
              addedVerb="on disk"
              json={json || isJsonCaption(conflictDiskText, null)}
            />
          )}
        </div>
      )}

      {leaveFailure && (
        <div className="workspace-save-error" role="alert">
          <p>
            {leaveFailure.conflict
              ? "The caption changed elsewhere since it was loaded. Overwrite it with yours or discard your changes to continue."
              : "The caption could not be saved. Retry saving or discard the unsaved changes to continue."}
          </p>
          <Button disabled={leaveFailure.leaving} onClick={leaveFailure.onRetry}>
            {leaveFailure.conflict ? "Overwrite and continue" : "Retry and continue"}
          </Button>
          <Button
            disabled={leaveFailure.leaving || leaveFailure.saving}
            onClick={leaveFailure.onDiscard}
          >
            Discard and continue
          </Button>
          <Button onClick={leaveFailure.onKeep}>Keep editing</Button>
        </div>
      )}

      {canPage && (onSaveAndNext || onNextUncaptioned) && (
        <div className="gallery-item-dialog__caption-nav">
          {onSaveAndNext && (
            <Button shortcut={SHORTCUTS.saveAndNext} disabled={busy} onClick={onSaveAndNext}>
              Next
            </Button>
          )}
          {onNextUncaptioned && (
            <Button
              variant="text"
              shortcut={NEXT_UNCAPTIONED_FORWARD_SHORTCUT}
              disabled={busy}
              onClick={onNextUncaptioned}
            >
              Next without caption
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
