import { useId, type RefObject } from "react";
import { formatAspectRatio } from "@/entities/asset/model/aspectRatio";
import { formatAudioSummary } from "@/entities/asset/model/audioSummary";
import { isAudio, isMotion, isVideo } from "@/entities/asset/model/itemKind";
import { modelKindLabel } from "@/entities/asset/model/modelKind";
import { galleryItemMediaUrl, galleryItemWaveformUrl } from "@/entities/asset/model/thumbnail";
import type { MediaAudioInfoState } from "@/entities/asset/model/useMediaAudioInfo";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import type { VocabularyEntry } from "@/entities/caption/captionVocabulary";
import type { IdeogramBox } from "@/entities/caption/ideogramCaption";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { CaptionFindings } from "@/features/captions/CaptionFindings";
import { GalleryItemCaption } from "@/features/captions/GalleryItemCaption";
import { IdeogramBoxOverlay } from "@/features/captions/IdeogramBoxOverlay";
import type { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import type { useIssueResolve } from "@/features/captions/useIssueResolve";
import { applyRememberedSound, rememberSound } from "@/features/editing/video/videoSound";
import type { useQualityKeep } from "@/features/review/useQualityKeep";
import { InspectorComfySummary } from "@/features/viewer/InspectorComfySummary";
import { ModelFactRows, ModelMetadata, ModelSummary } from "@/features/viewer/ModelInfoPanel";
import { QualityFindings } from "@/features/viewer/QualityFindings";
import { VideoAudioStrip } from "@/features/viewer/VideoAudioStrip";
import { useInspectorSection } from "@/features/viewer/useInspectorSection";
import { ANIMATION_MP4_FRAME_RATE } from "@/shared/constants";
import type { useMediaPlaybackProblem } from "@/shared/hooks/useMediaPlaybackProblem";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import {
  iconArrowUpRight,
  iconCamera,
  iconChevronLeft,
  iconChevronRight,
  iconClapperboard,
  iconFiles,
  iconFolderInput,
  iconFolderOpen,
  iconMaximize2,
  iconMinimize2,
  iconModel,
  iconSliders,
  iconStar,
  iconTrash2,
  iconVideo,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { folderLeafName, parentFolderPath } from "@/shared/lib/folderPath";
import {
  formatCount,
  formatDimensions,
  formatDurationPrecise,
  formatFileSize,
  formatFrameRate,
  formatMegapixelsPrecise,
  formatModifiedAt,
} from "@/shared/lib/format";
import { canTranscodeAway } from "@/shared/lib/mediaProblems";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DisclosureButton } from "@/shared/ui/Disclosure";
import { FindingsCard } from "@/shared/ui/FindingsCard";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { MediaProblemNotice } from "@/shared/ui/MediaProblemNotice";
import { Tooltip } from "@/shared/ui/Tooltip";

function relatedFilesFor(item: GalleryItem, hasBackupCaption: boolean): Array<[string, string]> {
  const dot = item.file.name.lastIndexOf(".");
  const stem = dot > 0 ? item.file.name.slice(0, dot) : item.file.name;
  const ext = item.caption.extension || ".txt";
  const rows: Array<[string, string]> = [];
  if (item.caption.has_caption_file) rows.push([`${stem}${ext}`, "Caption"]);
  if (hasBackupCaption) rows.push([`.backup/${stem}${ext}`, "Caption backup"]);
  if (item.review.has_issue_file) rows.push([`${item.file.name}.issue.json`, "Caption findings"]);
  if (item.review.quality_findings.length > 0)
    rows.push([`${item.file.name}.quality.json`, "Quality findings"]);
  if (item.review.has_duplicate_file)
    rows.push([`${item.file.name}.duplicate.json`, "Duplicate group"]);
  if (item.edit.has_backup) {
    rows.push([`${item.file.name}.bak`, "Kept original"]);
    rows.push([`${item.file.name}.edit.json`, "Edit settings"]);
  }
  return rows;
}

export interface GalleryItemInspectorHeaderProps {
  item: GalleryItem;
  index: number;
  itemCount: number;
  reviewLeft: string | null;
  busy: boolean;
  starred: boolean;
  toggleStar: (() => void) | undefined;
  onShowInFolder: ((item: GalleryItem) => void) | undefined;
  editKind: "video" | "audio" | "image" | null;
  editMode: boolean;
  playbackProblem: ReturnType<typeof useMediaPlaybackProblem>["problem"];
  onToggleEditMode: () => void;
  canTransfer: boolean;
  transferring: "move" | "copy" | null;
  onOpenTransfer: (mode: "move" | "copy") => void;
  onOpenDelete: () => void;
  itemIsModel: boolean;
  focusView: boolean;
  onFocusViewChange: ((focus: boolean) => void) | undefined;
  editing: boolean;
  frameMode: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  leave: (action: WorkspaceAction) => void | Promise<unknown>;
  flushAndLeave: (action: WorkspaceAction) => Promise<void>;
}

/** Header toolbar shared by the docked inspector and focus-view side panel. */
export function GalleryItemInspectorHeader({
  item,
  index,
  itemCount,
  reviewLeft,
  busy,
  starred,
  toggleStar,
  onShowInFolder,
  editKind,
  editMode,
  playbackProblem,
  onToggleEditMode,
  canTransfer,
  transferring,
  onOpenTransfer,
  onOpenDelete,
  itemIsModel,
  focusView,
  onFocusViewChange,
  editing,
  frameMode,
  onPrevious,
  onNext,
  onClose,
  leave,
  flushAndLeave,
}: GalleryItemInspectorHeaderProps) {
  return (
    <header className="inspector__head">
      <IconButton
        icon={iconChevronLeft}
        label="Previous item"
        tooltip="Previous file"
        shortcut={SHORTCUTS.previousItem}
        variant="ghost"
        onClick={() => void leave(onPrevious)}
        disabled={busy || itemCount < 2}
      />
      <IconButton
        icon={iconChevronRight}
        label="Next item"
        tooltip="Next file"
        shortcut={SHORTCUTS.nextItem}
        variant="ghost"
        onClick={() => void leave(onNext)}
        disabled={busy || itemCount < 2}
      />
      <Tooltip content={reviewLeft ? `Left in view: ${reviewLeft}` : ""} disabled={!reviewLeft}>
        <span className="inspector__counter gallery-item-dialog__counter">
          {index + 1} / {formatCount(itemCount)}
        </span>
      </Tooltip>
      <span className="inspector__grow" aria-hidden="true" />
      {toggleStar && (
        <IconButton
          icon={iconStar}
          label={`${starred ? "Unstar" : "Star"} ${item.file.name}`}
          tooltip={starred ? "Unstar" : "Star"}
          shortcut={SHORTCUTS.starItem}
          variant="ghost"
          className="gallery-item-dialog__star"
          pressed={starred}
          onClick={toggleStar}
        />
      )}
      {onShowInFolder && (
        <IconButton
          icon={iconFolderOpen}
          label={`Show ${item.file.name} in its folder`}
          tooltip={`Show in ${folderLeafName(parentFolderPath(item.file.path))}`}
          variant="ghost"
          onClick={() => void leave(() => onShowInFolder(item))}
          disabled={busy}
        />
      )}
      {editKind && (
        <IconButton
          icon={iconSliders}
          label={
            editMode ? `Exit ${editKind} editing for ${item.file.name}` : `Edit ${item.file.name}`
          }
          tooltip={editMode ? `Exit ${editKind} editing` : `Edit ${editKind}`}
          variant="ghost"
          pressed={editMode}
          shortcut={editMode ? undefined : SHORTCUTS.editItem}
          onClick={onToggleEditMode}
          disabled={busy || (editKind === "video" && playbackProblem !== null && !editMode)}
        />
      )}
      {canTransfer && (
        <>
          <IconButton
            icon={iconFolderInput}
            label={`Move ${item.file.name} to another folder`}
            tooltip="Move file"
            shortcut={SHORTCUTS.moveItem}
            variant="ghost"
            busy={transferring === "move"}
            onClick={() => void leave(() => onOpenTransfer("move"))}
            disabled={busy}
          />
          <IconButton
            icon={iconFiles}
            label={`Copy ${item.file.name} to another folder`}
            tooltip="Copy file"
            variant="ghost"
            busy={transferring === "copy"}
            onClick={() => void flushAndLeave(() => onOpenTransfer("copy"))}
            disabled={busy}
          />
        </>
      )}
      <IconButton
        icon={iconTrash2}
        label={`Delete ${item.file.name}`}
        tooltip="Delete file"
        shortcut={SHORTCUTS.deleteItem}
        variant="ghost"
        tone="danger"
        onClick={onOpenDelete}
        disabled={busy}
      />
      <span className="inspector__vr" aria-hidden="true" />
      {onFocusViewChange && !itemIsModel && (
        <IconButton
          icon={focusView ? iconMinimize2 : iconMaximize2}
          label={focusView ? "Minimize to caption inspector" : "Expand media view"}
          tooltip={focusView ? "Back to the gallery" : "Expand"}
          shortcut={SHORTCUTS.toggleFocusView}
          variant="ghost"
          disabled={busy || editing || frameMode}
          onClick={() => onFocusViewChange(!focusView)}
        />
      )}
      <IconButton
        icon={iconX}
        label="Close"
        tooltip="Close"
        shortcut={SHORTCUTS.close}
        variant="ghost"
        onClick={onClose}
        disabled={busy}
      />
    </header>
  );
}

interface GalleryItemInspectorBodyProps {
  item: GalleryItem;
  itemCount: number;
  inline: boolean;
  itemIsModel: boolean;
  audioInfo: MediaAudioInfoState;
  videoDuration: number | undefined;
  itemIsAnimated: boolean;
  modelArchitecture: string | null;
  resolution: { width: number; height: number } | undefined;
  selected: boolean;
  busy: boolean;
  leaving: boolean;
  editing: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  videoSrc: string | undefined;
  playback: ReturnType<typeof useMediaPlaybackProblem>;
  canEditVideoItem: boolean;
  convertingToPlayable: boolean;
  onConvertToPlayable: () => void;
  onRecordResolution: (width: number, height: number, path: string) => void;
  onRecordVideoDuration: (duration: number, path: string) => void;
  onFocusViewChange: ((focus: boolean) => void) | undefined;
  captionBoxes: readonly IdeogramBox[];
  activeBox: number | null;
  hotBox: number | null;
  onHotBoxChange: (index: number | null) => void;
  onActiveElementChange: (index: number | null) => void;
  onRenameClick: (() => void) | undefined;
  hasIssue: boolean;
  issueResolve: ReturnType<typeof useIssueResolve>;
  onResolveIssue: (() => void) | undefined;
  qualityKeep: ReturnType<typeof useQualityKeep>;
  onReviewQuality: (() => void) | undefined;
  canResolveDuplicate: boolean;
  onResolveDuplicate: () => void;
  canReviewCandidate: boolean;
  onReviewCandidate: () => void;
  captionEditor: ReturnType<typeof useGalleryItemCaption>;
  captionCompletions: readonly VocabularyEntry[];
  searchQuery: string;
  searchRegex: boolean;
  autoFocusCaption: boolean;
  backupCaption: string | null;
  backupCreatedAt: string | null;
  showingBackupDiff: boolean;
  onToggleComparison: () => void;
  onLeaveComparison: () => void;
  onAutoCaptionItem: ((item: GalleryItem) => void) | undefined;
  onSaveAndNext: () => void;
  onNextUncaptioned: (() => void) | undefined;
  leaveFailure: {
    conflict: boolean;
    leaving: boolean;
    saving: boolean;
    onRetry: () => void;
    onDiscard: () => void;
    onKeep: () => void;
  } | null;
  onShowcaseModel: (() => void) | undefined;
  viewerError: string | null;
  openingInViewer: boolean;
  onOpenInViewer: () => void;
  canOpenInVideoEditor: boolean;
  onOpenInVideoEditor: () => void;
  canCaptureFrame: boolean;
  frameMode: boolean;
  onToggleFrameMode: () => void;
  convertingAnimation: boolean;
  onConvertAnimation: () => void;
  hasComfyWorkflow: boolean;
  onShowComfyWorkflow: () => void;
  onGenerateFromWorkflow: ((workflow: EmbeddedGenerateWorkflow) => void) | undefined;
}

/** Scrollable inspector body: preview (when docked), title, findings, caption, and metadata. */
export function GalleryItemInspectorBody({
  item,
  itemCount,
  inline,
  itemIsModel,
  audioInfo,
  videoDuration,
  itemIsAnimated,
  modelArchitecture,
  resolution,
  selected,
  busy,
  leaving,
  editing,
  videoRef,
  videoSrc,
  playback,
  canEditVideoItem,
  convertingToPlayable,
  onConvertToPlayable,
  onRecordResolution,
  onRecordVideoDuration,
  onFocusViewChange,
  captionBoxes,
  activeBox,
  hotBox,
  onHotBoxChange,
  onActiveElementChange,
  onRenameClick,
  hasIssue,
  issueResolve,
  onResolveIssue,
  qualityKeep,
  onReviewQuality,
  canResolveDuplicate,
  onResolveDuplicate,
  canReviewCandidate,
  onReviewCandidate,
  captionEditor,
  captionCompletions,
  searchQuery,
  searchRegex,
  autoFocusCaption,
  backupCaption,
  backupCreatedAt,
  showingBackupDiff,
  onToggleComparison,
  onLeaveComparison,
  onAutoCaptionItem,
  onSaveAndNext,
  onNextUncaptioned,
  leaveFailure,
  onShowcaseModel,
  viewerError,
  openingInViewer,
  onOpenInViewer,
  canOpenInVideoEditor,
  onOpenInVideoEditor,
  canCaptureFrame,
  frameMode,
  onToggleFrameMode,
  convertingAnimation,
  onConvertAnimation,
  hasComfyWorkflow,
  onShowComfyWorkflow,
  onGenerateFromWorkflow,
}: GalleryItemInspectorBodyProps) {
  const [detailsOpen, toggleDetails] = useInspectorSection("details");
  const [relatedOpen, toggleRelated] = useInspectorSection("relatedFiles");
  const detailsBodyId = useId();
  const relatedBodyId = useId();

  const itemIsAudio = isAudio(item);
  const itemIsVideo = isVideo(item);
  const durationText = formatDurationPrecise(
    item.file.duration ?? (audioInfo.status === "ready" ? audioInfo.info.duration : null),
  );
  const frameRateText = itemIsVideo
    ? formatFrameRate(
        item.file.frame_rate ?? (audioInfo.status === "ready" ? audioInfo.info.frame_rate : null),
      )
    : "";
  const audioSummary = audioInfo.status === "ready" ? formatAudioSummary(audioInfo.info) : null;
  const sizeText = item.file.size ? formatFileSize(item.file.size) : null;
  const modifiedText = item.file.modified_at ? formatModifiedAt(item.file.modified_at) : null;
  const subtitleParts = [
    itemIsModel ? modelKindLabel(item.model.kind) : null,
    modelArchitecture,
    resolution ? formatDimensions(resolution.width, resolution.height) : null,
    durationText || null,
    sizeText,
  ].filter(Boolean);

  const relatedFiles = relatedFilesFor(item, backupCaption !== null);
  const showImagePreviewAction = !isMotion(item) && !itemIsAudio && !itemIsModel;
  const hasSecondaryActions =
    showImagePreviewAction || itemIsAnimated || canCaptureFrame || canOpenInVideoEditor;

  const dockedPreview = (
    <div className="inspector__preview-wrap">
      {itemIsAudio ? (
        <div className="inspector__audio">
          <AudioWaveform src={galleryItemWaveformUrl(item.file)} className="inspector__waveform" />
          <audio
            key={item.file.path}
            className="inspector__audio-player"
            src={galleryItemMediaUrl(item.file)}
            controls
            preload="metadata"
          />
        </div>
      ) : itemIsVideo ? (
        <>
          <div className="inspector__preview inspector__preview--video">
            <video
              key={`${item.file.path}#${playback.retryKey}`}
              ref={videoRef}
              className="inspector__video"
              src={videoSrc}
              {...playback.mediaProps}
              controls
              autoPlay
              loop
              muted
              playsInline
              onLoadedMetadata={(event) => {
                const video = event.currentTarget;
                playback.noteMetadata(video);
                onRecordResolution(video.videoWidth, video.videoHeight, item.file.path);
                onRecordVideoDuration(video.duration, item.file.path);
                applyRememberedSound(video);
              }}
              onDurationChange={(event) => {
                onRecordVideoDuration(event.currentTarget.duration, item.file.path);
              }}
              onVolumeChange={(event) => rememberSound(event.currentTarget)}
            />
            {playback.problem && (
              <MediaProblemNotice
                problem={playback.problem}
                onRetry={playback.retry}
                action={
                  canEditVideoItem && canTranscodeAway(playback.problem) ? (
                    <Tooltip content="Re-encodes it in place; Revert original brings it back">
                      <Button size="xs" onClick={onConvertToPlayable} disabled={busy}>
                        {convertingToPlayable ? "Converting..." : "Convert to H.264"}
                      </Button>
                    </Tooltip>
                  ) : undefined
                }
              />
            )}
          </div>
          <VideoAudioStrip
            item={item}
            videoRef={videoRef}
            audioInfo={audioInfo}
            variant="inspector"
            videoKey={`${item.file.path}#${playback.retryKey}`}
            videoDuration={videoDuration}
          />
        </>
      ) : (
        <button
          type="button"
          className="inspector__preview"
          aria-label={`Expand ${item.file.name}`}
          onClick={() => onFocusViewChange?.(true)}
        >
          <span className="inspector__pic">
            <img
              className="inspector__img"
              src={galleryItemMediaUrl(item.file)}
              alt={item.file.name}
              draggable={false}
              onLoad={(event) => {
                const img = event.currentTarget;
                onRecordResolution(img.naturalWidth, img.naturalHeight, item.file.path);
              }}
            />
            {captionBoxes.length > 0 && (
              <IdeogramBoxOverlay boxes={captionBoxes} activeIndex={activeBox} hotIndex={hotBox} />
            )}
          </span>
        </button>
      )}
    </div>
  );

  return (
    <div className="inspector__scroll">
      {inline && !itemIsModel && dockedPreview}

      <div className={classNames("inspector__title", itemIsModel && "inspector__title--model")}>
        {itemIsModel && (
          <span className="inspector__model-tile" aria-hidden="true">
            <Icon icon={iconModel} />
          </span>
        )}
        <h2 className="inspector__heading" aria-label={item.file.name}>
          {onRenameClick ? (
            <Tooltip content="Rename" shortcut={SHORTCUTS.renameItem}>
              <button
                type="button"
                className="inspector__name"
                aria-label={`Rename ${item.file.name}`}
                disabled={busy}
                onClick={onRenameClick}
              >
                {item.file.name}
              </button>
            </Tooltip>
          ) : (
            <span className="inspector__name inspector__name--static">{item.file.name}</span>
          )}
        </h2>
        {(subtitleParts.length > 0 || selected) && (
          <div className="inspector__subtitle">
            {subtitleParts.length > 0 && <span>{subtitleParts.join(" · ")}</span>}
            {selected && <span className="gallery-item-dialog__selected">Selected</span>}
          </div>
        )}
      </div>

      <div className="inspector__body">
        {!itemIsModel && (
          <>
            {(hasIssue || qualityKeep.shown || canResolveDuplicate || canReviewCandidate) && (
              <div className="inspector__findings">
                {hasIssue && (
                  <CaptionFindings
                    item={item}
                    resolving={issueResolve.resolving}
                    disabled={busy || leaving || captionEditor.captionLocked}
                    error={issueResolve.error}
                    onMarkResolved={() => void issueResolve.resolve()}
                    onReview={onResolveIssue}
                  />
                )}
                {qualityKeep.shown && (
                  <QualityFindings
                    item={item}
                    keeping={qualityKeep.keeping}
                    disabled={busy || leaving}
                    error={qualityKeep.error}
                    onKeep={() => void qualityKeep.keep()}
                    onReview={onReviewQuality}
                  />
                )}
                {canResolveDuplicate && (
                  <FindingsCard
                    label={`Duplicate finding for ${item.file.name}`}
                    summary="Looks like another file"
                    actions={
                      <Button
                        size="xs"
                        disabled={busy}
                        aria-label={`Resolve duplicate for ${item.file.name}`}
                        onClick={onResolveDuplicate}
                      >
                        Compare
                      </Button>
                    }
                  />
                )}
                {canReviewCandidate && (
                  <FindingsCard
                    label={`Candidate for ${item.file.name}`}
                    tone="accent"
                    summary="Candidate waiting"
                    aside={
                      item.candidate.preset && (
                        <Tooltip content={item.candidate.preset} whenTruncated>
                          <span className="findings-card__aside">{item.candidate.preset}</span>
                        </Tooltip>
                      )
                    }
                    actions={
                      <Button
                        size="xs"
                        disabled={busy}
                        aria-label={`Review candidate for ${item.file.name}`}
                        onClick={onReviewCandidate}
                      >
                        Compare
                      </Button>
                    }
                  />
                )}
              </div>
            )}

            <GalleryItemCaption
              item={item}
              editor={captionEditor}
              completions={captionCompletions}
              searchQuery={searchQuery}
              searchRegex={searchRegex}
              busy={busy}
              leaving={leaving}
              autoFocus={autoFocusCaption}
              backupCaption={backupCaption}
              backupCreatedAt={backupCreatedAt}
              showingBackupDiff={showingBackupDiff}
              onToggleComparison={onToggleComparison}
              onLeaveComparison={onLeaveComparison}
              hasFindings={hasIssue}
              onAutoCaption={onAutoCaptionItem ? () => onAutoCaptionItem(item) : undefined}
              onSaveAndNext={onSaveAndNext}
              onNextUncaptioned={onNextUncaptioned}
              canPage={itemCount > 0}
              activeElement={activeBox}
              hotElement={hotBox}
              onActiveElementChange={onActiveElementChange}
              onHotElementChange={onHotBoxChange}
              leaveFailure={leaveFailure}
            />
          </>
        )}

        {itemIsModel && <ModelSummary item={item} onShowcase={onShowcaseModel} />}

        <div className="inspector__disclosures">
          <section className="inspector__disc" aria-label="Details">
            <DisclosureButton
              className="inspector__disc-head"
              open={detailsOpen}
              controls={detailsBodyId}
              label="Details"
              onClick={toggleDetails}
            />
            {detailsOpen && (
              <div id={detailsBodyId} className="inspector__disc-body">
                <dl
                  className="inspector__facts"
                  aria-label={itemIsModel ? "Model details" : "Media details"}
                >
                  {itemIsModel && <ModelFactRows item={item} />}
                  {resolution && (
                    <>
                      <div className="inspector__fact">
                        <dt>Dimensions</dt>
                        <dd>{formatDimensions(resolution.width, resolution.height)}</dd>
                      </div>
                      <div className="inspector__fact">
                        <dt>Aspect ratio</dt>
                        <dd>{formatAspectRatio(resolution.width, resolution.height)}</dd>
                      </div>
                      <div className="inspector__fact">
                        <dt>Megapixels</dt>
                        <dd>{formatMegapixelsPrecise(resolution.width, resolution.height)}</dd>
                      </div>
                    </>
                  )}
                  {durationText && (
                    <div className="inspector__fact">
                      <dt>Duration</dt>
                      <dd>{durationText}</dd>
                    </div>
                  )}
                  {frameRateText && (
                    <div className="inspector__fact">
                      <dt>Frame rate</dt>
                      <dd>{frameRateText}</dd>
                    </div>
                  )}
                  {audioSummary && (
                    <div className="inspector__fact">
                      <dt>Audio</dt>
                      <dd>{audioSummary}</dd>
                    </div>
                  )}
                  {sizeText && (
                    <div className="inspector__fact">
                      <dt>File size</dt>
                      <dd>{sizeText}</dd>
                    </div>
                  )}
                  {modifiedText && (
                    <div className="inspector__fact">
                      <dt>Modified</dt>
                      <dd>{modifiedText}</dd>
                    </div>
                  )}
                </dl>

                {hasSecondaryActions && (
                  <div className="inspector__disc-actions">
                    {showImagePreviewAction && (
                      <Tooltip content={viewerError ?? "Open in image preview"}>
                        <Button
                          size="xs"
                          variant="text"
                          icon={iconArrowUpRight}
                          busy={openingInViewer}
                          disabled={busy}
                          onClick={onOpenInViewer}
                        >
                          Open in image preview
                        </Button>
                      </Tooltip>
                    )}
                    {canOpenInVideoEditor && (
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconClapperboard}
                        aria-label={`Open ${item.file.name} in the video editor`}
                        disabled={busy || editing}
                        onClick={onOpenInVideoEditor}
                      >
                        Open in video editor
                      </Button>
                    )}
                    {canCaptureFrame && (
                      <Tooltip content="Save a frame as JPG" shortcut={SHORTCUTS.captureFrame}>
                        <Button
                          size="xs"
                          variant="text"
                          icon={iconCamera}
                          aria-label={
                            frameMode
                              ? `Exit frame capture for ${item.file.name}`
                              : `Save a frame from ${item.file.name}`
                          }
                          disabled={busy || (playback.problem !== null && !frameMode)}
                          onClick={onToggleFrameMode}
                        >
                          Save frame
                        </Button>
                      </Tooltip>
                    )}
                    {itemIsAnimated && (
                      <Tooltip content={`Convert to MP4 (${ANIMATION_MP4_FRAME_RATE} fps)`}>
                        <Button
                          size="xs"
                          variant="text"
                          icon={iconVideo}
                          aria-label={`Convert ${item.file.name} to MP4`}
                          busy={convertingAnimation}
                          disabled={busy}
                          onClick={onConvertAnimation}
                        >
                          Convert to MP4
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {itemIsModel && <ModelMetadata item={item} />}

          {hasComfyWorkflow && (
            <InspectorComfySummary
              mediaPath={item.file.path}
              mediaName={item.file.name}
              busy={busy}
              onShowWorkflow={onShowComfyWorkflow}
              onGenerate={onGenerateFromWorkflow}
            />
          )}

          {relatedFiles.length > 0 && (
            <section className="inspector__disc" aria-label="Related files">
              <DisclosureButton
                className="inspector__disc-head"
                open={relatedOpen}
                controls={relatedBodyId}
                label="Related files"
                onClick={toggleRelated}
              >
                <span className="inspector__disc-count">{relatedFiles.length}</span>
              </DisclosureButton>
              {relatedOpen && (
                <div id={relatedBodyId} className="inspector__disc-body">
                  <ul className="inspector__related">
                    {relatedFiles.map(([fileName, role]) => (
                      <li key={fileName}>
                        <Tooltip content={fileName} whenTruncated>
                          <code>{fileName}</code>
                        </Tooltip>
                        <span className="inspector__related-role">{role}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
