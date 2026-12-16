import { Fragment, useMemo, type ReactNode } from "react";
import {
  countChangedWords,
  diffCaptionWords,
  type CaptionDiffSegment,
} from "@/shared/lib/captionWordDiff";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { Tooltip } from "@/shared/ui/Tooltip";

export type CaptionDiffLayout = "inline" | "split";

interface CaptionWordDiffProps {
  before: string;
  after: string;
  /** What the two tints mean here; shown above the text with the changed-word counts. */
  legend: { removed: string; added: string };
  /** What the added words are called in the counts' tooltip, e.g. "restored". */
  addedVerb?: string;
  /** Sets the text in the code font, for a JSON caption. */
  json?: boolean;
}

/** `before` with dropped words struck and added words highlighted, under a legend. */
export function CaptionWordDiff({ before, after, legend, addedVerb, json }: CaptionWordDiffProps) {
  const segments = useMemo(() => diffCaptionWords(before, after), [before, after]);
  return (
    <>
      <div className="caption-diff-summary">
        <CaptionDiffLegend removed={legend.removed} added={legend.added} />
        <CaptionDiffStat segments={segments} addedVerb={addedVerb} />
      </div>
      <CaptionDiffView segments={segments} json={json} />
    </>
  );
}

interface CaptionDiffViewProps {
  segments: CaptionDiffSegment[];
  layout?: CaptionDiffLayout;
  /** Split only: shown in a side that has no text, so it does not read as a gap. */
  emptySideLabel?: string;
  /** Sets the text in the code font, for a JSON caption. */
  json?: boolean;
  className?: string;
}

/** Renders segments already computed, for callers that also read them (word counts). */
export function CaptionDiffView({
  segments,
  layout = "inline",
  emptySideLabel,
  json = false,
  className,
}: CaptionDiffViewProps) {
  if (layout === "split") {
    return (
      <CaptionDiffSplit
        className={className}
        json={json}
        before={<SplitSide segments={segments} omit="added" emptyLabel={emptySideLabel} />}
        after={<SplitSide segments={segments} omit="removed" emptyLabel={emptySideLabel} />}
      />
    );
  }

  // A rewrite shares nothing, so the two captions stack instead of running together.
  const rewrite = segments.length === 2 && segments.every((segment) => segment.kind !== "same");
  return (
    <p
      className={classNames(
        "caption-diff",
        rewrite && "caption-diff--rewrite",
        json && "caption-diff--json",
        className,
      )}
    >
      {renderSegments(segments)}
    </p>
  );
}

interface CaptionDiffSplitProps {
  before: ReactNode;
  after: ReactNode;
  /** Colours the `before` side as a problem rather than as the text being replaced. */
  beforeError?: boolean;
  /** Sets the text in the code font, for a JSON caption; never an error's message. */
  json?: boolean;
  className?: string;
}

/** The two-column frame, for callers whose sides are not both diffable text. */
export function CaptionDiffSplit({
  before,
  after,
  beforeError,
  json = false,
  className,
}: CaptionDiffSplitProps) {
  return (
    <div className={classNames("caption-diff-split", className)}>
      <p
        className={classNames(
          "caption-diff caption-diff-split__side caption-diff-split__side--before",
          beforeError && "caption-diff-split__side--error",
          json && !beforeError && "caption-diff--json",
        )}
      >
        {before}
      </p>
      <p
        className={classNames(
          "caption-diff caption-diff-split__side caption-diff-split__side--after",
          json && "caption-diff--json",
        )}
      >
        {after}
      </p>
    </div>
  );
}

function SplitSide({
  segments,
  omit,
  emptyLabel,
}: {
  segments: CaptionDiffSegment[];
  omit: "removed" | "added";
  emptyLabel?: string;
}) {
  segments = withoutRepeatedGaps(segments, omit);
  const empty = segments.every((segment) => segment.kind === omit || !segment.text.trim());
  if (empty && emptyLabel) return <span className="caption-diff-split__empty">{emptyLabel}</span>;
  // Nothing shared: marking every word adds noise once the side itself says what it is.
  const unrelated = !segments.some((segment) => segment.kind === "same" && segment.text.trim());
  if (unrelated) {
    return segments
      .filter((segment) => segment.kind !== omit)
      .map((segment) => segment.text)
      .join("");
  }
  return renderSegments(segments, omit);
}

/**
 * Drops a "…" line that follows another on this side with only line breaks between: lines hidden
 * on both sides of a change the side leaves out would otherwise show as two gaps.
 */
function withoutRepeatedGaps(
  segments: CaptionDiffSegment[],
  omit: "removed" | "added",
): CaptionDiffSegment[] {
  const dropped = new Set<number>();
  let afterGap = false;
  let between: number[] = [];
  segments.forEach((segment, index) => {
    if (segment.kind === omit) return;
    if (segment.gap) {
      if (afterGap) for (const skipped of [...between, index]) dropped.add(skipped);
      afterGap = true;
      between = [];
    } else if (afterGap && segment.kind === "same" && !segment.text.trim()) {
      between.push(index);
    } else {
      afterGap = false;
    }
  });
  return dropped.size > 0 ? segments.filter((_, index) => !dropped.has(index)) : segments;
}

function renderSegments(segments: CaptionDiffSegment[], omit?: "removed" | "added"): ReactNode[] {
  return segments.map((segment, index) => {
    if (segment.kind === omit) return null;
    if (segment.kind === "same") return segment.text;
    const previous = segments[index - 1];
    // Spaces swapped for a line break: the break's ↵ shows the change, a tinted gap adds nothing.
    const partner = segment.kind === "removed" ? segments[index + 1] : previous;
    if (isBlankOf(segment, false) && partner?.kind !== segment.kind && isBlankOf(partner, true)) {
      return segment.text;
    }
    // A swap with nothing between its halves: the only place two marks touch.
    const flush =
      !omit &&
      segment.kind === "added" &&
      previous?.kind === "removed" &&
      !/\s$/.test(previous.text) &&
      !/^\s/.test(segment.text);
    return (
      <ChangedText
        key={index}
        kind={segment.kind}
        text={segment.text}
        flush={flush}
        breaksChanged={!coversWholeLines(segments, index)}
      />
    );
  });
}

/** Whitespace only, holding a line break or none. */
function isBlankOf(segment: CaptionDiffSegment | undefined, withBreak: boolean): boolean {
  return (
    segment !== undefined &&
    segment.kind !== "same" &&
    !segment.text.trim() &&
    segment.text.includes("\n") === withBreak
  );
}

/**
 * Whether a change is whole lines of its side, so the breaks at its edges are those lines' own
 * rather than lines it joins or splits.
 */
function coversWholeLines(segments: CaptionDiffSegment[], index: number): boolean {
  const { kind, text } = segments[index];
  const neighbour = (step: 1 | -1) => {
    for (let i = index + step; i >= 0 && i < segments.length; i += step) {
      if (segments[i].kind === "same" || segments[i].kind === kind) return segments[i].text;
    }
    return null;
  };
  const before = neighbour(-1);
  const after = neighbour(1);
  const startsLine = before === null || before.endsWith("\n");
  const endsLine = after === null || after.startsWith("\n");
  return (startsLine && (endsLine || text.endsWith("\n"))) || (text.startsWith("\n") && endsLine);
}

/** A line break with the spaces around it, which a mark over several lines leaves untinted. */
const LINE_BREAK = /([^\S\r\n]*\r?\n\s*)/;

/** Tints the words only: a mark that carried its edge spaces would read as a wider change. */
function ChangedText({
  kind,
  text,
  flush,
  breaksChanged,
}: {
  kind: "removed" | "added";
  text: string;
  flush: boolean;
  /** The change joins or splits lines, so a line break at its edge changed too. */
  breaksChanged: boolean;
}) {
  const Mark = kind === "removed" ? "del" : "ins";
  const className = classNames(`caption-diff__${kind}`, flush && "caption-diff__added--flush");
  const core = text.trim();
  if (!core) {
    // A whitespace-only change has no word to tint; a line break gets a visible stand-in.
    return (
      <Mark className={className}>
        {/[\r\n]/.test(text) && <span className="caption-diff__break" aria-hidden="true" />}
        {text}
      </Mark>
    );
  }
  const start = text.indexOf(core);
  // Odd parts are the breaks between lines, which stay unmarked: struck indents read as dashes.
  const parts = core.split(LINE_BREAK);
  const lead = text.slice(0, start);
  const trail = text.slice(start + core.length);
  // Edges of a one-line change only: a change of several lines shows its breaks as lines.
  const marksBreak = (edge: string) => breaksChanged && parts.length === 1 && edge.includes("\n");
  const breakMark = (
    <Mark className={`caption-diff__${kind}`}>
      <span className="caption-diff__break" aria-hidden="true" />
    </Mark>
  );
  return (
    <Fragment>
      {marksBreak(lead) && breakMark}
      {lead}
      {parts.length === 1 ? (
        <>
          <Mark className={className}>{core}</Mark>
          {marksBreak(trail) && breakMark}
        </>
      ) : (
        // One element, so a stacked rewrite keeps its lines together.
        <span>
          {parts.map((part, index) =>
            index % 2 === 1 ? (
              part
            ) : (
              <Mark key={index} className={index === 0 ? className : `caption-diff__${kind}`}>
                {part}
              </Mark>
            ),
          )}
        </span>
      )}
      {trail}
    </Fragment>
  );
}

function words(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "word" : "words"}`;
}

interface CaptionDiffStatProps {
  segments: CaptionDiffSegment[];
  /** What the added words are called where they come from somewhere, e.g. "restored". */
  addedVerb?: string;
  className?: string;
}

/** How many words each side alone has, as "−3 +5". Renders nothing for identical text. */
export function CaptionDiffStat({
  segments,
  addedVerb = "added",
  className,
}: CaptionDiffStatProps) {
  const { removed, added } = useMemo(() => countChangedWords(segments), [segments]);
  if (removed === 0 && added === 0) return null;
  return (
    <Tooltip content={`${words(removed)} removed, ${words(added)} ${addedVerb}`}>
      <span className={classNames("caption-diff-stat", className)}>
        {removed > 0 && <span className="caption-diff-stat__removed">−{formatCount(removed)}</span>}
        {added > 0 && <span className="caption-diff-stat__added">+{formatCount(added)}</span>}
      </span>
    </Tooltip>
  );
}

interface CaptionDiffLegendProps {
  removed: ReactNode;
  added: ReactNode;
  className?: string;
}

/** Says what the two tints mean in this view; also labels the columns of a split view. */
export function CaptionDiffLegend({ removed, added, className }: CaptionDiffLegendProps) {
  return (
    <div className={classNames("caption-diff-legend", className)}>
      <span className="caption-diff-legend__item caption-diff-legend__item--removed">
        {removed}
      </span>
      <span className="caption-diff-legend__item caption-diff-legend__item--added">{added}</span>
    </div>
  );
}

interface CaptionDiffHeadingProps {
  name: string;
  /** Badges after the name. */
  children?: ReactNode;
  /** Pushed to the far edge; usually a `CaptionDiffStat`. */
  stat?: ReactNode;
  /** A control after the stat, such as a per-file button. */
  action?: ReactNode;
}

/** The line above one file's diff: its name, what kind of change it is, and how large. */
export function CaptionDiffHeading({ name, children, stat, action }: CaptionDiffHeadingProps) {
  return (
    <div className="caption-diff-heading">
      <Tooltip content={name} whenTruncated>
        <span className="caption-diff-heading__name">{name}</span>
      </Tooltip>
      {children}
      {stat && <span className="caption-diff-heading__stat">{stat}</span>}
      {action && <span className="caption-diff-heading__action">{action}</span>}
    </div>
  );
}

type CaptionDiffBadgeTone = "added" | "error" | "neutral";

export function CaptionDiffBadge({
  tone,
  children,
}: {
  tone: CaptionDiffBadgeTone;
  children: ReactNode;
}) {
  return <span className={`caption-diff-badge caption-diff-badge--${tone}`}>{children}</span>;
}
