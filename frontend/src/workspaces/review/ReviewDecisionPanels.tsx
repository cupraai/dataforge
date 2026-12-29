import { useMemo, useState, type ReactNode } from "react";
import {
  differenceLabel,
  formatResolutionGain,
  isOrphanedCandidate,
  isVideoEntry,
  type CandidateReviewEntry,
} from "@/entities/asset/model/candidateReview";
import { captionPictureOf } from "@/features/captions/captionPicture";
import { captionPlaceholder } from "@/entities/asset/model/captionStatus";
import type { VocabularyEntry } from "@/entities/caption/captionVocabulary";
import { cleanFindings, flaggedCaptionPhrases } from "@/entities/asset/model/issues";
import { mediaLabelFor } from "@/entities/asset/model/itemKind";
import { qualityCheckLabel } from "@/entities/asset/model/quality";
import {
  iconCheck,
  iconCircleAlert,
  iconCrop,
  iconInfo,
  iconMessageSquareSquiggle,
  iconMessageSquareWarning,
  iconPencil,
  iconTriangleAlert,
  iconWorkflow,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import {
  formatCount,
  formatDimensions,
  formatDurationPrecise,
  formatFileSize,
  formatMegapixelsPrecise,
} from "@/shared/lib/format";
import { editsAsIdeogram } from "@/entities/caption/ideogramCaption";
import { isJsonCaption } from "@/entities/caption/jsonCaption";
import { trashName } from "@/shared/lib/platform";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { ComfyCandidateStateResponse, GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { CaptionEditor } from "@/entities/caption/ui/CaptionEditor";
import { CaptionWordDiff } from "@/entities/caption/ui/CaptionWordDiff";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Icon } from "@/shared/ui/Icon";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { TokenEstimate } from "@/shared/ui/TokenEstimate";
import { Tooltip } from "@/shared/ui/Tooltip";
import { JsonCaptionEditor } from "@/features/captions/JsonCaptionEditor";
import type { CandidateCompareMode } from "./CandidateCompareStage";
import {
  buildFileFacts,
  buildReviewIssueFindings,
  countWords,
  formatFileSubtitle,
  isEditableQualityItem,
} from "./reviewHelpers";

const COMPARE_MODE_OPTIONS: ReadonlyArray<{ value: CandidateCompareMode; label: string }> = [
  { value: "slide", label: "Slider" },
  { value: "side", label: "Side by side" },
  { value: "hold", label: "Flip" },
];

export function ReviewNotice({
  tone = "neutral",
  title,
  children,
}: {
  tone?: "neutral" | "warning" | "danger";
  title?: string;
  children: ReactNode;
}) {
  const icon =
    tone === "danger" ? iconCircleAlert : tone === "warning" ? iconTriangleAlert : iconInfo;
  return (
    <div
      className={classNames("review-notice", tone !== "neutral" && `review-notice--${tone}`)}
      role={tone === "danger" ? "alert" : "status"}
    >
      <Icon icon={icon} className="review-notice__icon" />
      <div className="review-notice__body">
        {title && <strong className="review-notice__title">{title}</strong>}
        <p className="review-notice__text">{children}</p>
      </div>
    </div>
  );
}

export function ReviewFileHeader({
  item,
  resolution,
  hasComfyWorkflow,
  onInspectComfyWorkflow,
}: {
  item: GalleryItem;
  resolution?: { width: number; height: number } | null;
  hasComfyWorkflow?: boolean;
  onInspectComfyWorkflow?: () => void;
}) {
  const subtitle = formatFileSubtitle(item, resolution);
  return (
    <>
      <div className="review-panel__title">
        <Tooltip content={item.file.name} whenTruncated>
          <h2 className="review-panel__name">{item.file.name}</h2>
        </Tooltip>
        {subtitle && <span className="review-panel__subtitle">{subtitle}</span>}
      </div>
      {hasComfyWorkflow && onInspectComfyWorkflow && (
        <div className="review-panel__row">
          <Button size="sm" icon={iconWorkflow} onClick={onInspectComfyWorkflow}>
            ComfyUI workflow
          </Button>
        </div>
      )}
    </>
  );
}

interface IssueReviewPanelProps {
  item: GalleryItem;
  resolution?: { width: number; height: number } | null;
  hasComfyWorkflow: boolean;
  onInspectComfyWorkflow: () => void;
  caption: string;
  hasUnsavedChanges: boolean;
  captionLocked: boolean;
  busy: boolean;
  saveError: string | null;
  completions: readonly VocabularyEntry[];
  onCaptionChange: (value: string) => void;
}

export function IssueReviewPanel({
  item,
  resolution,
  hasComfyWorkflow,
  onInspectComfyWorkflow,
  caption,
  hasUnsavedChanges,
  captionLocked,
  busy,
  saveError,
  completions,
  onCaptionChange,
}: IssueReviewPanelProps) {
  const findings = useMemo(() => buildReviewIssueFindings(item), [item]);
  const flaggedPhrases = useMemo(
    () =>
      flaggedCaptionPhrases([
        ...cleanFindings(item.review.issue_fixes),
        ...cleanFindings(item.review.rule_findings),
      ]),
    [item.review.issue_fixes, item.review.rule_findings],
  );
  const json = isJsonCaption(caption, item.caption.extension);
  const ideogram = json && editsAsIdeogram(caption);
  const words = useMemo(() => countWords(caption), [caption]);
  const picture = useMemo(() => captionPictureOf(item), [item]);
  const [activeElement, setActiveElement] = useState<number | null>(null);
  const editorProps = {
    id: "review-caption",
    value: caption,
    placeholder: captionPlaceholder(item, mediaLabelFor(item)),
    saveState: saveError !== null ? ("error" as const) : ("idle" as const),
    "aria-label": `Caption for ${item.file.name}`,
    "aria-invalid": saveError !== null,
    editable: !busy && !captionLocked,
    onChange: onCaptionChange,
  };

  return (
    <>
      <ReviewFileHeader
        item={item}
        resolution={resolution}
        hasComfyWorkflow={hasComfyWorkflow}
        onInspectComfyWorkflow={onInspectComfyWorkflow}
      />

      <ul className="review-says" aria-label="Caption findings">
        {findings.length > 0 ? (
          findings.map((finding) => (
            <li key={finding.id} className="review-says__item">
              <Icon
                icon={
                  finding.source === "rule" ? iconMessageSquareSquiggle : iconMessageSquareWarning
                }
                className="review-says__icon"
              />
              <div className="review-says__body">
                {finding.phrase && <b className="review-says__phrase">“{finding.phrase}”</b>}
                <p className="review-says__text">{finding.text}</p>
                <small className="review-says__source">
                  {finding.source === "rule" ? "Caption rule" : "Verify captions"}
                  {finding.stale && " · Caption changed since this check"}
                </small>
              </div>
            </li>
          ))
        ) : (
          <li className="review-says__item">
            <Icon icon={iconTriangleAlert} className="review-says__icon" />
            <div className="review-says__body">
              <b className="review-says__phrase">Caption issue</b>
              <p className="review-says__text">Error in issue file</p>
            </div>
          </li>
        )}
      </ul>

      <section className="review-caption" aria-label="Caption">
        <header className="review-caption__header">
          <label htmlFor="review-caption" className="review-caption__label">
            Caption
          </label>
          {json && (
            <span className="review-caption__tag">{ideogram ? "Ideogram 4 JSON" : "JSON"}</span>
          )}
        </header>

        <div
          className={classNames(
            "review-caption__box",
            saveError !== null && "review-caption__box--error",
          )}
        >
          {json ? (
            <JsonCaptionEditor
              {...editorProps}
              key={item.file.path}
              className="review-caption__editor review-caption__editor--json"
              picture={picture}
              activeElement={activeElement}
              onActiveElementChange={setActiveElement}
            />
          ) : (
            <CaptionEditor
              {...editorProps}
              key={item.file.path}
              className="review-caption__editor"
              completions={completions}
              highlightTerms={flaggedPhrases}
            />
          )}
          <div className="review-caption__foot">
            <span className="review-caption__status">
              {busy ? (
                "Resolving..."
              ) : hasUnsavedChanges ? (
                <>
                  <Icon icon={iconPencil} className="review-caption__status-icon" />
                  Unsaved
                </>
              ) : caption.trim().length > 0 ? (
                <>
                  <Icon icon={iconCheck} className="review-caption__status-icon" />
                  Saved
                </>
              ) : (
                "No caption"
              )}
            </span>
            <span className="review-caption__counts">
              <span>
                {formatCount(words)} {words === 1 ? "word" : "words"}
              </span>
              <TokenEstimate text={caption} className="review-caption__tokens" />
            </span>
          </div>
        </div>

        {captionLocked && (
          <ReviewNotice tone="warning" title="Caption unreadable">
            The caption file could not be read and cannot be resolved here.
          </ReviewNotice>
        )}
        {saveError && <ReviewNotice tone="danger">{saveError}</ReviewNotice>}
      </section>
    </>
  );
}

interface DuplicateReviewPanelProps {
  members: readonly GalleryItem[];
  keeper: GalleryItem;
  deletesToTrash: boolean;
  error: string | null;
}

export function DuplicateReviewPanel({
  members,
  keeper,
  deletesToTrash,
  error,
}: DuplicateReviewPanelProps) {
  const keeperCaption = keeper.caption.description?.trim() ?? "";
  const differing = useMemo(
    () =>
      members.filter(
        (member) =>
          member.file.path !== keeper.file.path &&
          (member.caption.description?.trim() ?? "") !== keeperCaption,
      ),
    [keeper.file.path, keeperCaption, members],
  );

  return (
    <>
      <ReviewFileHeader item={keeper} />

      <p className="review-panel__copy">
        {deletesToTrash
          ? `These files look alike. The one you keep stays as it is; the others go to the ${trashName()} with their captions.`
          : "These files look alike. The one you keep stays as it is; the others are deleted permanently with their captions."}
      </p>

      {differing.length === 0 ? (
        <ReviewNotice tone="neutral" title={keeperCaption ? "Same caption" : "No captions"}>
          {members.length === 2
            ? "Nothing is lost by deleting either file."
            : "Nothing is lost by deleting any of these files."}
        </ReviewNotice>
      ) : (
        <section className="review-caption-diff" aria-label="Caption difference">
          <h3 className="review-caption-diff__heading">Caption difference</h3>
          {differing.map((member) => {
            const discardedCaption = member.caption.description?.trim() ?? "";
            const json =
              isJsonCaption(keeperCaption, keeper.caption.extension) ||
              isJsonCaption(discardedCaption, member.caption.extension);
            return (
              <div key={member.file.path} className="review-caption-diff__block">
                {differing.length > 1 && (
                  <span className="review-caption-diff__name">{member.file.name}</span>
                )}
                <CaptionWordDiff
                  before={discardedCaption}
                  after={keeperCaption}
                  legend={{ removed: "Deleted", added: "Kept" }}
                  addedVerb="kept"
                  json={json}
                />
              </div>
            );
          })}
        </section>
      )}

      {error && <ReviewNotice tone="danger">{error}</ReviewNotice>}
    </>
  );
}

interface QualityReviewPanelProps {
  item: GalleryItem;
  resolution?: { width: number; height: number } | null;
  hasComfyWorkflow: boolean;
  onInspectComfyWorkflow: () => void;
  busy: boolean;
  error: string | null;
  onFixInEditor: () => void;
}

export function QualityReviewPanel({
  item,
  resolution,
  hasComfyWorkflow,
  onInspectComfyWorkflow,
  busy,
  error,
  onFixInEditor,
}: QualityReviewPanelProps) {
  const sortedFindings = useMemo(
    () =>
      [...item.review.quality_findings].sort((left, right) => {
        if (left.severity === right.severity) return 0;
        return left.severity === "error" ? -1 : 1;
      }),
    [item.review.quality_findings],
  );
  const editable = isEditableQualityItem(item);
  const facts = useMemo(() => buildFileFacts(item, resolution), [item, resolution]);

  return (
    <>
      <ReviewFileHeader
        item={item}
        resolution={resolution}
        hasComfyWorkflow={hasComfyWorkflow}
        onInspectComfyWorkflow={onInspectComfyWorkflow}
      />

      <ul className="review-says" aria-label="Quality findings">
        {sortedFindings.map((finding) => {
          const isError = finding.severity === "error";
          return (
            <li
              key={finding.check}
              className={classNames("review-says__item", isError && "review-says__item--bad")}
            >
              <Icon
                icon={isError ? iconCircleAlert : iconTriangleAlert}
                className="review-says__icon"
              />
              <div className="review-says__body">
                <b className="review-says__phrase">{qualityCheckLabel(finding)}</b>
                <p className="review-says__text">{finding.message}</p>
                <small className="review-says__source">{isError ? "Problem" : "Warning"}</small>
              </div>
            </li>
          );
        })}
      </ul>

      {editable && (
        <div className="review-panel__row">
          <Button
            icon={iconCrop}
            shortcut={SHORTCUTS.editItem}
            disabled={busy}
            onClick={onFixInEditor}
          >
            Fix in the editor
          </Button>
        </div>
      )}

      {facts.length > 0 && (
        <dl className="review-facts">
          {facts.map(([label, value]) => (
            <div key={label} className="review-facts__row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {error && <ReviewNotice tone="danger">{error}</ReviewNotice>}
    </>
  );
}

interface CandidateReviewPanelProps {
  entry: CandidateReviewEntry;
  details: ComfyCandidateStateResponse | null;
  hasComfyWorkflow: boolean;
  onInspectComfyWorkflow: () => void;
  compareMode: CandidateCompareMode;
  onCompareModeChange: (mode: CandidateCompareMode) => void;
  keepMetadata: boolean;
  onKeepMetadataChange: (keep: boolean) => void;
  busy: boolean;
  error: string | null;
}

function formatDimensionsCell(item: GalleryItem | null): string {
  if (!item?.file.width || !item.file.height) return "—";
  return formatDimensions(item.file.width, item.file.height);
}

function formatMegapixelsCell(item: GalleryItem | null): string {
  if (!item?.file.width || !item.file.height) return "—";
  return formatMegapixelsPrecise(item.file.width, item.file.height).replace(" MP", "");
}

export function CandidateReviewPanel({
  entry,
  details,
  hasComfyWorkflow,
  onInspectComfyWorkflow,
  compareMode,
  onCompareModeChange,
  keepMetadata,
  onKeepMetadataChange,
  busy,
  error,
}: CandidateReviewPanelProps) {
  const { source, candidate } = entry;
  const orphaned = isOrphanedCandidate(entry);
  const video = isVideoEntry(entry);
  const canToggleCompare = !orphaned && !video;
  const edited = source?.edit.has_backup === true;
  const preset = details?.preset ?? source?.candidate.preset ?? candidate.candidate.preset ?? null;
  const resolutionText = formatResolutionGain(entry);
  const difference = details?.difference_percent ?? null;
  const titleItem = source ?? candidate;

  const lengthsMessage =
    details?.duration_seconds != null && details.source_duration_seconds != null
      ? `This candidate runs ${formatDurationPrecise(details.duration_seconds)}; the original runs ${formatDurationPrecise(details.source_duration_seconds)}. Check the output node's frame rate.`
      : null;

  return (
    <>
      <ReviewFileHeader
        item={titleItem}
        hasComfyWorkflow={hasComfyWorkflow}
        onInspectComfyWorkflow={onInspectComfyWorkflow}
      />

      {canToggleCompare && (
        <SegmentedControl
          stretch
          label="Comparison"
          value={compareMode}
          options={COMPARE_MODE_OPTIONS}
          disabled={busy}
          onChange={onCompareModeChange}
        />
      )}

      <table className="review-vs" aria-label="Comparison details">
        <thead>
          <tr>
            <th scope="col" aria-label="Property" />
            <th scope="col">Now</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {(source?.file.width || candidate.file.width) && (
            <tr>
              <th scope="row">Dimensions</th>
              <td>{formatDimensionsCell(source)}</td>
              <td>{formatDimensionsCell(candidate)}</td>
            </tr>
          )}
          {(source?.file.width || candidate.file.width) && (
            <tr>
              <th scope="row">Megapixels</th>
              <td>{formatMegapixelsCell(source)}</td>
              <td>{formatMegapixelsCell(candidate)}</td>
            </tr>
          )}
          {candidate.file.size != null && (
            <tr>
              <th scope="row">File size</th>
              <td>{source?.file.size != null ? formatFileSize(source.file.size) : "—"}</td>
              <td>{formatFileSize(candidate.file.size)}</td>
            </tr>
          )}
          {video && details?.frame_rate != null && (
            <tr>
              <th scope="row">Frame rate</th>
              <td>
                {details.source_frame_rate != null ? `${details.source_frame_rate} fps` : "—"}
              </td>
              <td>{details.frame_rate} fps</td>
            </tr>
          )}
          {video && details?.duration_seconds != null && (
            <tr>
              <th scope="row">Duration</th>
              <td>
                {details.source_duration_seconds != null
                  ? formatDurationPrecise(details.source_duration_seconds)
                  : "—"}
              </td>
              <td>{formatDurationPrecise(details.duration_seconds)}</td>
            </tr>
          )}
        </tbody>
      </table>

      {(preset || resolutionText !== null || difference !== null) && (
        <dl className="review-facts">
          {preset && (
            <div className="review-facts__row">
              <dt>Preset</dt>
              <dd>{preset}</dd>
            </div>
          )}
          {resolutionText !== null && (
            <div className="review-facts__row">
              <dt>Resolution</dt>
              <dd>{resolutionText}</dd>
            </div>
          )}
          {difference !== null && (
            <div className="review-facts__row">
              <dt>Difference</dt>
              <dd>
                {difference.toFixed(1)}% ({differenceLabel(difference)})
              </dd>
            </div>
          )}
        </dl>
      )}

      {!orphaned && (
        <Checkbox
          variant="switch"
          label="Keep original metadata"
          hint="EXIF, XMP and the embedded workflow."
          checked={keepMetadata}
          disabled={busy}
          onChange={onKeepMetadataChange}
        />
      )}

      {orphaned && (
        <ReviewNotice tone="warning" title="Original file missing">
          The file this candidate was made from is no longer in the folder. It can only be rejected
          from here.
        </ReviewNotice>
      )}

      {edited && (
        <ReviewNotice tone="warning" title="This file has an edit">
          Accepting discards the edit and its kept original.
        </ReviewNotice>
      )}

      {details?.length_mismatch && lengthsMessage && (
        <ReviewNotice tone="warning" title="Length differs">
          {lengthsMessage}
        </ReviewNotice>
      )}

      {details?.dropped_audio && (
        <ReviewNotice tone="warning" title="Audio track removed">
          The original has an audio track and this candidate does not. Accepting keeps no copy of
          the original.
        </ReviewNotice>
      )}

      {error && <ReviewNotice tone="danger">{error}</ReviewNotice>}
    </>
  );
}
