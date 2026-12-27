import { useEffectEvent, useLayoutEffect, useRef, type PointerEventHandler } from "react";
import { ANVIL_BUDDY_PLAYS, type AnvilBuddyAnimation } from "@/shared/anvilBuddy/plays";
import {
  ART,
  COLOR_TOKENS,
  Stage,
  STAGE,
  TICK_MS,
  type ColorKey,
  type Play,
} from "@/shared/anvilBuddy/stage";
import { classNames } from "@/shared/lib/classNames";
import { prefersReducedMotion } from "@/shared/lib/motion";

const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;
// The stage around the art's box, which a place sizes to a whole multiple of 24×18.
const STAGE_BOX = {
  left: percent(STAGE.x, ART.w),
  top: percent(STAGE.y, ART.h),
  width: percent(STAGE.w, ART.w),
  height: percent(STAGE.h, ART.h),
};

/** Paints ticks of a play, or the buddy at rest for null, one canvas pixel per art pixel. */
function createPainter(canvas: HTMLCanvasElement, fade: boolean) {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const style = getComputedStyle(canvas);
  const colors = Object.fromEntries(
    Object.entries(COLOR_TOKENS).map(([key, token]) => [
      key,
      style.getPropertyValue(`--anvil-buddy-${token}`),
    ]),
  ) as Record<ColorKey, string>;
  const stage = new Stage();
  let shown = "";
  return (play: Play | null, tick: number) => {
    stage.clear();
    if (play) play.draw(stage, tick);
    else stage.buddy();
    if (fade) stage.dissolve();
    // Most ticks of a calm loop change nothing, so they need no new frame.
    const frame = `${stage.pixels.join()} ${stage.light.join()}`;
    if (frame === shown) return;
    shown = frame;
    context.clearRect(0, 0, STAGE.w, STAGE.h);
    stage.pixels.forEach((key, index) => {
      if (key === null) return;
      const [x, y] = [index % STAGE.w, Math.floor(index / STAGE.w)];
      context.fillStyle = colors[key];
      context.fillRect(x, y, 1, 1);
      if (stage.light[index] === 0) return;
      context.globalAlpha = stage.light[index];
      context.fillStyle = colors.w;
      context.fillRect(x, y, 1, 1);
      context.globalAlpha = 1;
    });
  };
}

interface AnvilBuddyProps {
  animation?: AnvilBuddyAnimation | null;
  /** Thins out the stage's edges, for a place without real edges for props to come in from. */
  fade?: boolean;
  className?: string;
  /** A one-shot `animation` finished; never called for a loop. */
  onDone?: () => void;
  onPointerDown?: PointerEventHandler<HTMLSpanElement>;
  onPointerEnter?: PointerEventHandler<HTMLSpanElement>;
  onPointerLeave?: PointerEventHandler<HTMLSpanElement>;
}

/** DataForge's anvil buddy, in pixel art. Its plays reach past its box but take no room. */
export function AnvilBuddy({
  animation = null,
  fade = false,
  className,
  onDone,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
}: AnvilBuddyProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const finish = useEffectEvent(() => onDone?.());

  useLayoutEffect(() => {
    if (!canvasRef.current) return;
    const paint = createPainter(canvasRef.current, fade);
    const play: Play | null = animation && ANVIL_BUDDY_PLAYS[animation];
    if (!play) {
      paint(null, 0);
      return;
    }
    // Under reduced motion a one-shot is over at once and a loop holds one picture.
    const calm = prefersReducedMotion();
    if (calm && !play.loop) {
      paint(null, 0);
      const timer = window.setTimeout(() => finish());
      return () => window.clearTimeout(timer);
    }
    if (calm && play.still !== undefined) {
      paint(play, play.still);
      return;
    }

    const start = performance.now();
    paint(play, 0);
    const timer = window.setInterval(() => {
      const tick = Math.round((performance.now() - start) / TICK_MS);
      if (play.loop || tick < play.ticks) {
        paint(play, tick % play.ticks);
        return;
      }
      window.clearInterval(timer);
      paint(null, 0);
      finish();
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [animation, fade]);

  return (
    <span
      className={classNames("anvil-buddy", className)}
      data-animation={animation ?? undefined}
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <canvas
        ref={canvasRef}
        width={STAGE.w}
        height={STAGE.h}
        style={STAGE_BOX}
        className="anvil-buddy__stage"
      />
    </span>
  );
}
