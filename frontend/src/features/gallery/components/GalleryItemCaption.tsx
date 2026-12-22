import { useEffect, useMemo, useState } from "react";
import { fetchCaption } from "@/features/gallery/api/captions";
import type { useGalleryItemCaption } from "@/features/gallery/hooks/useGalleryItemCaption";
import { getGalleryItemCaptionDisplay } from "@/features/gallery/lib/captionStatus";
import { mediaLabelFor } from "@/features/gallery/lib/itemKind";
import type { VocabularyEntry } from "@/features/gallery/lib/captionVocabulary";
import { cleanFindings, flaggedCaptionPhrases } from "@/features/gallery/lib/issues";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import {
  iconArchiveRestore,
  iconCaptions,
  iconCheck,
  iconCircleAlert,
  iconCircleCheck,
  iconCopy,
  iconFileDiff,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { editsAsIdeogram } from "@/shared/lib/ideogramCaption";
import { isJsonCaption, jsonCaptionNote } from "@/shared/lib/jsonCaption";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { useEditorOptions } from "@/shared/preferences/editorPreferences";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import { CaptionEditor } from "@/shared/ui/CaptionEditor";
import { CaptionWordDiff } from "@/shared/ui/CaptionWordDiff";
import { TokenEstimate } from "@/shared/ui/TokenEstimate";
import { CaptionSaveStatus } from "./CaptionSaveStatus";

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
  showingBackupDiff: boolean;
  onToggleComparison: () => void;
  onLeaveComparison: () => void;
  hasFindings?: boolean;
  onAutoCaption?: () => void;
  onSaveAndNext?: () => void;
  onNextUncaptioned?: () => void;
  canPage?: boolean;
  /** The Ideogram element the caption's cursor is in, for the image's boxes. */
  onActiveElementChange?: (index: number | null) => void;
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
  showingBackupDiff,
  onToggleComparison,
  onLeaveComparison,
  hasFindings = false,
  onAutoCaption,
  onSaveAndNext,
  onNextUncaptioned,
  canPage = true,
  onActiveElementChange,
  leaveFailure,
}: GalleryItemCaptionProps) {
  const { caption, saveState, conflict } = editor;
  const { issue_fixes: issueFixes, rule_findings: ruleFindings } = item;
  const [jsonNoteExpanded, setJsonNoteExpanded] = useState(false);

  // On a conflict, what the file holds now, so Reload and Overwrite are not chosen blind.
  const [diskCaption, setDiskCaption] = useState<{ path: string; text: string } | null>(null);
  const itemPath = item.path;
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
  const captionDisplay = getGalleryItemCaptionDisplay(item, mediaLabelFor(item));
  const placeholder =
    captionDisplay.variant === "success" ? "Describe this file..." : captionDisplay.message;
  const canRestoreBackup = backupCaption !== null && backupCaption.trim() !== caption.trim();
  const json = isJsonCaption(caption, item.caption_extension);
  const ideogram = json && editsAsIdeogram(caption);
  const jsonNote = json ? jsonCaptionNote(caption) : null;
  const { showIdeogramBoxes } = useEditorOptions();
  const words = useMemo(() => countWords(caption), [caption]);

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
                  ? `Back to editing the caption for ${item.name}`
                  : `Compare the caption for ${item.name} with its backup`
              }
              tooltip={showingBackupDiff ? "Back to editing" : "Compare with backup"}
              onClick={onToggleComparison}
            />
          )}
          {onAutoCaption && (
            <IconButton
              icon={iconCaptions}
              size="xs"
              variant="ghost"
              label={`Auto-caption ${item.name}`}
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
          <CaptionEditor
            // Fresh editor per item: CodeMirror maps selection through a document swap.
            key={item.path}
            id="gallery-item-caption"
            className={classNames(
              "gallery-item-dialog__caption-cm",
              json && "gallery-item-dialog__caption-cm--json",
            )}
            completions={completions}
            value={caption}
            placeholder={placeholder}
            variant={captionDisplay.variant}
            saveState={conflict ? "error" : saveState}
            searchQuery={searchQuery}
            searchRegex={searchRegex}
            highlightTerms={flaggedPhrases}
            aria-label={`Caption for ${item.name}`}
            aria-invalid={saveState === "error" || conflict}
            json={json}
            // The viewer draws boxes over still images only.
            boxMarkers={item.media_type === "image" && showIdeogramBoxes}
            onActiveElementChange={onActiveElementChange}
            onChange={editor.handleCaptionChange}
            editable={!leaving && !editor.captionLocked}
            autoFocus={autoFocus}
          />

          <div
            className={classNames(
              "gallery-item-dialog__caption-foot",
              jsonNoteExpanded && jsonNote && "gallery-item-dialog__caption-foot--long",
            )}
          >
            {saveState === "idle" && !editor.hasUnsavedChanges && caption.trim().length > 0 ? (
              <span className="gallery-item-dialog__caption-saved" aria-hidden="true">
                <Icon icon={iconCheck} className="gallery-item-dialog__caption-saved-icon" />
                Saved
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
            ) : (
              <div className="gallery-item-dialog__caption-counts">
                <span>
                  {formatCount(words)} {words === 1 ? "word" : "words"}
                </span>
                <TokenEstimate text={caption} className="gallery-item-dialog__caption-tokens" />
              </div>
            )}
          </div>
        </div>

        {showingBackupDiff && (
          <div
            className="gallery-item-dialog__caption-compare"
            role="region"
            aria-label={`Caption compared with its backup for ${item.name}`}
            tabIndex={0}
          >
            <div className="gallery-item-dialog__caption-compare-body">
              {backupCaption === null ? null : canRestoreBackup ? (
                <CaptionWordDiff
                  before={caption.trim()}
                  after={backupCaption.trim()}
                  legend={{ removed: "This caption", added: "Backup" }}
                  addedVerb="restored"
                  json={json || isJsonCaption(backupCaption, null)}
                />
              ) : (
                <p className="gallery-item-dialog__caption-compare-note">
                  <Icon icon={iconCircleCheck} className="gallery-item-dialog__caption-same-icon" />
                  <span>Matches the backup.</span>
                </p>
              )}
            </div>
            <div className="gallery-item-dialog__caption-compare-foot">
              <span className="gallery-item-dialog__caption-compare-grow" aria-hidden="true" />
              <Button
                variant="text"
                size="xs"
                icon={iconArchiveRestore}
                disabled={busy || !canRestoreBackup}
                aria-label={`Restore the backed up caption for ${item.name}`}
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
          aria-label={`Your caption compared with the file on disk for ${item.name}`}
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
