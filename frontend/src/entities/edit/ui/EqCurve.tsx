import { eqCurve, eqPosition } from "@/entities/edit/eqCurve";
import { AUDIO_EQ_MAX_DB } from "@/shared/constants";
import type { AudioEffects } from "@/shared/types";

const CURVE_WIDTH = 256;
const CURVE_HEIGHT = 80;
const CURVE_POINTS = 97;
/** A little more than the bands reach, so a full boost stays inside the picture. */
const CURVE_DB = AUDIO_EQ_MAX_DB + 3;
const CURVE_MARKS = [
  { hertz: 100, label: "100 Hz" },
  { hertz: 1000, label: "1 kHz" },
  { hertz: 10000, label: "10 kHz" },
] as const;

/** What the equalizer settings do to low, middle and high tones, drawn as one curve. */
export function EqCurve({ effects }: { effects: AudioEffects }) {
  const middle = CURVE_HEIGHT / 2;
  const line = eqCurve(effects, CURVE_POINTS)
    .map((level, index) => {
      const x = (index / (CURVE_POINTS - 1)) * CURVE_WIDTH;
      const y = middle - (level / CURVE_DB) * middle;
      return `${x.toFixed(1)} ${Math.min(CURVE_HEIGHT + 4, Math.max(1, y)).toFixed(1)}`;
    })
    .join("L");
  const marks = CURVE_MARKS.map(({ hertz }) => `M${eqPosition(hertz) * CURVE_WIDTH} 0V80`);
  return (
    <div className="editor-eq" aria-hidden="true">
      <svg viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`} preserveAspectRatio="none">
        <path className="editor-eq__grid" d={`M0 ${middle}H${CURVE_WIDTH}${marks.join("")}`} />
        <path className="editor-eq__line" d={`M${line}`} />
      </svg>
      {CURVE_MARKS.map(({ hertz, label }) => {
        const share = eqPosition(hertz) * 100;
        // The last mark has no room on the far side of its gridline.
        const style = share > 80 ? { right: `${100 - share}%` } : { left: `${share}%` };
        return (
          <span key={hertz} style={style}>
            {label}
          </span>
        );
      })}
    </div>
  );
}
