import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { classNames } from "@/shared/lib/classNames";
import { sampleRoundLabel, type TrainingSampleRound } from "@/features/jobs/lib/trainingSamples";
import { Tooltip } from "@/shared/ui/Tooltip";
import { TrainingSampleDialog } from "./TrainingSampleDialog";

const SAMPLE_THUMBNAIL_WIDTH = 240;

function withPath(paths: ReadonlySet<string>, path: string): ReadonlySet<string> {
  if (paths.has(path)) return paths;
  return new Set(paths).add(path);
}

interface TrainingSamplesProps {
  round: TrainingSampleRound;
  /** Small thumbnails for the narrow job cards in the drawer. */
  compact?: boolean;
  /** Lets a focus-trapping host stand down while the lightbox is up. */
  onLightboxOpenChange?: (open: boolean) => void;
}

/** The sample images a trainer rendered at its latest sampled step or epoch. */
export function TrainingSamples({
  round,
  compact = false,
  onLightboxOpenChange,
}: TrainingSamplesProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [loadedPaths, setLoadedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [missingPaths, setMissingPaths] = useState<ReadonlySet<string>>(() => new Set());
  const reportedOpenRef = useRef(false);

  // Trainers prune older samples, so a listed file can be gone by the time it is fetched.
  const availableSamples = useMemo(
    () => round.samples.filter((sample) => !missingPaths.has(sample.path)),
    [missingPaths, round.samples],
  );

  // A poll or a missing file can drop samples out from under an open lightbox.
  const activeIndex = openIndex !== null && openIndex < availableSamples.length ? openIndex : null;
  if (openIndex !== activeIndex) setOpenIndex(null);

  const isOpen = activeIndex !== null;
  useEffect(() => {
    if (reportedOpenRef.current === isOpen) return;
    reportedOpenRef.current = isOpen;
    onLightboxOpenChange?.(isOpen);
  }, [isOpen, onLightboxOpenChange]);

  useEffect(
    () => () => {
      if (reportedOpenRef.current) {
        reportedOpenRef.current = false;
        onLightboxOpenChange?.(false);
      }
    },
    [onLightboxOpenChange],
  );

  const setOpen = useCallback((index: number | null) => {
    setOpenIndex(index);
  }, []);

  if (availableSamples.length === 0) return null;

  const at = sampleRoundLabel(round);

  return (
    <div className={classNames("training-samples", compact && "training-samples--compact")}>
      <div className="training-samples__header">
        <p className="training-samples__label">{at ? `Samples ${at}` : "Samples"}</p>
        <span className="training-samples__count">{availableSamples.length}</span>
      </div>

      <div className="training-samples__panel">
        <ul className="training-samples__list" data-scroll-lock-allow>
          {availableSamples.map((sample, index) => (
            <li key={sample.path} className="training-samples__item">
              <Tooltip content={sample.prompt}>
                <button
                  type="button"
                  className="training-samples__button"
                  onClick={() => setOpen(index)}
                  aria-label={`View training sample ${index + 1} of ${availableSamples.length}`}
                >
                  <img
                    className={classNames(
                      "training-samples__image",
                      loadedPaths.has(sample.path) && "training-samples__image--ready",
                    )}
                    src={optionalThumbnailUrl(sample.path, SAMPLE_THUMBNAIL_WIDTH, sample.name)}
                    alt={sample.prompt}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onLoad={() => setLoadedPaths((paths) => withPath(paths, sample.path))}
                    onError={() => setMissingPaths((paths) => withPath(paths, sample.path))}
                  />
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      </div>

      {activeIndex !== null && (
        <TrainingSampleDialog
          samples={availableSamples}
          title={at ? `Sample ${at}` : "Sample"}
          index={activeIndex}
          onIndexChange={setOpenIndex}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
