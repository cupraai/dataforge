import { formatDuration } from "@/entities/operation/jobs";
import type { StudioRender } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";

interface RenderProgressProps {
  /** In line order, the ones being rendered among them. */
  line: readonly StudioRender[];
  /** What the prompt of a render is called. */
  nameOf: (promptId: string) => string;
  /** How long a prompt usually renders, in seconds; null when nothing says so. */
  estimateOf: (promptId: string) => number | null;
}

/** What is being rendered and what waits behind it, with a way to stop all of it. */
export function RenderProgress({ line, nameOf, estimateOf }: RenderProgressProps) {
  const { renders } = useStudio();
  const now = line.find(({ running }) => running);
  const waiting = line.length - (now ? 1 : 0);
  const share = now?.step && now.steps ? now.step / now.steps : 0;

  let left: number | null = 0;
  for (const render of line) {
    const usual = estimateOf(render.prompt_id);
    left = usual === null || left === null ? null : left + usual * (render === now ? 1 - share : 1);
  }
  return (
    <div className="studio-progress" role="group" aria-label="Rendering">
      <span className="studio-progress__name">
        {now ? `Rendering ${nameOf(now.prompt_id)}` : "Waiting for ComfyUI"}
      </span>
      <ProgressBar value={share * 100} label="Progress of this prompt" />
      <span className="studio-progress__rest">
        {[
          waiting > 0 && `${waiting} in line`,
          left !== null && `about ${formatDuration(left)} left`,
        ]
          .filter(Boolean)
          .join(", ")}
      </span>
      <Button size="xs" onClick={renders.stop}>
        Stop
      </Button>
    </div>
  );
}
