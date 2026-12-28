import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import {
  LOSS_GRAPH_HEIGHT,
  LOSS_GRAPH_WIDTH,
  lossGraphGeometry,
  nearestPointIndex,
  type LossGraphGeometry,
} from "@/entities/operation/lossGraph";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { TrainingLossPoint } from "@/shared/types";

const LOSS_DIGITS = 4;

interface LossGraphProps {
  points: readonly TrainingLossPoint[];
}

/** Places a dot over point `index`; dots sit outside the stretched SVG, so they stay round. */
function pointPosition(geometry: LossGraphGeometry, index: number): CSSProperties {
  return {
    left: `${(geometry.xs[index] / LOSS_GRAPH_WIDTH) * 100}%`,
    top: `${(geometry.rawYs[index] / LOSS_GRAPH_HEIGHT) * 100}%`,
  };
}

/** A card-wide sparkline of a run's loss: each point faint, the smoothed trend on top. */
export function LossGraph({ points }: LossGraphProps) {
  const geometry = useMemo(() => lossGraphGeometry(points), [points]);
  const [hovered, setHovered] = useState<number | null>(null);
  if (!geometry) return null;

  // A poll can shorten the list under a held pointer.
  const index = hovered !== null && hovered < points.length ? hovered : null;
  const first = points[0];
  const last = points[points.length - 1];
  const lowest = points[geometry.lowestIndex];

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || !geometry) return;
    const x = ((event.clientX - box.left) / box.width) * LOSS_GRAPH_WIDTH;
    setHovered(nearestPointIndex(geometry.xs, x));
  }

  return (
    <div className="loss-graph">
      <svg
        className="loss-graph__plot"
        viewBox={`0 0 ${LOSS_GRAPH_WIDTH} ${LOSS_GRAPH_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Loss from step ${formatCount(first.step)} to step ${formatCount(last.step)}, lowest ${lowest.loss.toFixed(LOSS_DIGITS)} at step ${formatCount(lowest.step)}`}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHovered(null)}
      >
        <path className="loss-graph__area" d={geometry.areaPath} />
        <path className="loss-graph__raw" d={geometry.rawPath} vectorEffect="non-scaling-stroke" />
        <path
          className="loss-graph__trend"
          d={geometry.trendPath}
          vectorEffect="non-scaling-stroke"
        />
        {index !== null && (
          <line
            className="loss-graph__crosshair"
            x1={geometry.xs[index]}
            x2={geometry.xs[index]}
            y1={0}
            y2={LOSS_GRAPH_HEIGHT}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <span className="loss-graph__lowest" style={pointPosition(geometry, geometry.lowestIndex)} />
      {index !== null && (
        <>
          <span className="loss-graph__marker" style={pointPosition(geometry, index)} />
          <span
            className={classNames(
              "loss-graph__readout",
              // Away from the pointer, so it never covers the point it reads out.
              geometry.xs[index] > LOSS_GRAPH_WIDTH / 2 && "loss-graph__readout--start",
            )}
          >
            Step {formatCount(points[index].step)}
            <span className="loss-graph__readout-value">
              {points[index].loss.toFixed(LOSS_DIGITS)}
            </span>
          </span>
        </>
      )}
    </div>
  );
}
