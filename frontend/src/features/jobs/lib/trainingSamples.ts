import type { TrainingSamplesResponse } from "@/shared/types";

/** The samples a training run rendered at its latest sampled step or epoch. */
export type TrainingSampleRound = Pick<TrainingSamplesResponse, "samples" | "unit" | "position">;

export const NO_SAMPLE_ROUND: TrainingSampleRound = { samples: [], unit: "step", position: null };

/** "at step 500", "at epoch 3" or "before training"; null when the trainer did not say. */
export function sampleRoundLabel(round: TrainingSampleRound): string | null {
  if (round.position == null) return null;
  return round.position === 0 ? "before training" : `at ${round.unit} ${round.position}`;
}
