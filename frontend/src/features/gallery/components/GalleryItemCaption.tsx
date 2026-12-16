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
  iconCircleAlert,
  iconCopy,
  iconFileDiff,
  iconPencilLine,
} from "@/shared/icons";
import { isJsonCaption, jsonCaptionNote } from "@/shared/lib/jsonCaption";
import { useEditorOptions } from "@/shared/preferences/editorPreferences";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { CaptionEditor } from "@/shared/ui/CaptionEditor";
import { CaptionWordDiff } from "@/shared/ui/CaptionWordDiff";
import { TokenEstimate } from "@/shared/ui/TokenEstimate";
import { CaptionSaveStatus } from "./CaptionSaveStatus";
import { CaptionFindings } from "./CaptionFindings";
import { QualityFindings } from "./QualityFindings";

const NO_PHRASES: readonly string[] = [];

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
  /** Set while the file has findings: a card above the label, their phrases marked in the text. */
  findings?: {
    resolving: boolean;
    error: string | null;
    onMarkResolved: () => void;
    /** Opens the issue resolver on the file. */
    onReview?: () => void;
  };
  /** Set while the file has quality findings: shown in the same place as caption findings. */
  quality?: {
    keeping: boolean;
    error: string | null;
    onKeep: () => void;
    onReview?: () => void;
  };
  /** The Ideogram element the caption's cursor is in, for the image's boxes. */
  onActiveElementChange?: (index: number | null) => void;
  leaveFailure: LeaveFailure | null;
}

/** The viewer's caption: editor, backup comparison, save status and a failed leave's choices. */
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
  findings,
  quality,
  onActiveElementChange,
  leaveFailure,
}: GalleryItemCaptionProps) {
  const { caption, saveState, conflict } = editor;
  // Kept across files so a review pass reads every file's findings the same way.
  const [findingsExpanded, setFindingsExpanded] = useState(false);
  const [qualityExpanded, setQualityExpanded] = useState(false);
  const { issue_fixes: issueFixes, rule_findings: ruleFindings } = item;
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
  const hasFindings = findings !== undefined;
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
    captionDisplay.variant === "success" ? "Add a caption..." : captionDisplay.message;
  const canRestoreBackup = backupCaption !== null && backupCaption.trim() !== caption.trim();
  const json = isJsonCaption(caption, item.caption_extension);
  const jsonNote = json ? jsonCaptionNote(caption) : null;
  const { showIdeogramBoxes } = useEditorOptions();

  return (
    <div className="gallery-item-dialog__caption-editor">
      {/* Above the label: they are about the file, and the caption below is what they flag. */}
      {quality && !showingBackupDiff && (
        <QualityFindings
          item={item}
          expanded={qualityExpanded}
          onToggle={() => setQualityExpanded((current) => !current)}
          keeping={quality.keeping}
          disabled={busy || leaving}
          error={quality.error}
          onKeep={quality.onKeep}
          onReview={quality.onReview}
        />
      )}
      {findings && !showingBackupDiff && (
        <CaptionFindings
          item={item}
          expanded={findingsExpanded}
          onToggle={() => setFindingsExpanded((current) => !current)}
          resolving={findings.resolving}
          disabled={busy || leaving || editor.captionLocked}
          error={findings.error}
          onMarkResolved={findings.onMarkResolved}
          onReview={findings.onReview}
        />
      )}
      <div className="gallery-item-dialog__caption-toolbar">
        <div className="gallery-item-dialog__caption-heading">
          <label htmlFor="gallery-item-caption" className="gallery-item-dialog__caption-label">
            Caption
          </label>
          <TokenEstimate text={caption} className="gallery-item-dialog__caption-tokens" />
        </div>
        <div className="gallery-item-dialog__caption-actions">
          {(backupCaption !== null || showingBackupDiff) && (
            <Button
              icon={showingBackupDiff ? iconPencilLine : iconFileDiff}
              onClick={onToggleComparison}
              // The label names the action, not a state: a toggle that renames itself
              // would contradict aria-pressed.
              aria-label={
                showingBackupDiff
                  ? `Back to editing the caption for ${item.name}`
                  : `Compare the caption for ${item.name} with its backup`
              }
              size="xs"
            >
              {showingBackupDiff ? "Back to editing" : "Compare"}
            </Button>
          )}
          {/* Copy acts on the editor's text, which the comparison hides. Restoring
              takes its slot. */}
          {showingBackupDiff ? (
            <Button
              icon={iconArchiveRestore}
              onClick={() => {
                if (backupCaption === null) return;
                editor.handleCaptionChange(backupCaption);
                onLeaveComparison();
              }}
              disabled={busy || !canRestoreBackup}
              aria-label={`Restore the backed up caption for ${item.name}`}
              size="xs"
            >
              Restore
            </Button>
          ) : (
            <Button
              icon={iconCopy}
              feedback={copyState}
              onClick={() => {
                void copyText(caption);
              }}
              disabled={caption.length === 0}
              aria-label={copyLabel}
              size="xs"
            >
              {copyLabel}
            </Button>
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
          {backupCaption === null ? null : canRestoreBackup ? (
            <CaptionWordDiff
              before={caption.trim()}
              after={backupCaption.trim()}
              legend={{ removed: "Only in this caption", added: "From the backup" }}
              addedVerb="restored"
              json={json || isJsonCaption(backupCaption, null)}
            />
          ) : (
            <p className="gallery-item-dialog__caption-compare-note">Matches the backup.</p>
          )}
        </div>
      )}
      <CaptionEditor
        // Fresh editor per item: CodeMirror maps selection through a document swap.
        key={item.path}
        id="gallery-item-caption"
        // Hidden, not unmounted, so comparing keeps the editor's undo history.
        className={showingBackupDiff ? "gallery-item-dialog__hidden-editor" : undefined}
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
      {editor.readError && (
        <div className="workspace-save-error" role="alert">
          {/* The placeholder already says why; this says what the button does. */}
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
          className="gallery-item-dialog__caption-compare"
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
      <div className="gallery-item-dialog__caption-status">
        <CaptionSaveStatus
          state={saveState}
          error={editor.saveError}
          onRetry={editor.retrySave}
          onReload={() => void editor.reloadCaption()}
          onOverwrite={() => void editor.overwriteCaption()}
        />
        {/* Outside the save state's live region: it changes with every keystroke. */}
        {jsonNote !== null && !showingBackupDiff && (
          <p className="gallery-item-dialog__json-error">
            <Icon icon={iconCircleAlert} className="gallery-item-dialog__json-error-icon" />
            <Tooltip content={jsonNote} whenTruncated>
              <span className="gallery-item-dialog__json-error-text">{jsonNote}</span>
            </Tooltip>
          </p>
        )}
      </div>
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
    </div>
  );
}
