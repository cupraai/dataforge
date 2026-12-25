import type { VideoProjectTrackKind } from "@/shared/types";
import type { Track } from "./timeline";

/** How tall every track is drawn: small for an overview, large for work on the sound. */
export type LaneSize = "small" | "medium" | "large";

export const LANE_SIZES: readonly { value: LaneSize; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

const LANE_PX: Record<LaneSize, Record<VideoProjectTrackKind, number>> = {
  small: { video: 30, audio: 30 },
  medium: { video: 52, audio: 44 },
  large: { video: 92, audio: 76 },
};

/** A folded track shows one row of clip names. */
const FOLDED_LANE_PX = 24;

export function laneHeight(track: Track, size: LaneSize): number {
  return track.collapsed ? FOLDED_LANE_PX : LANE_PX[size][track.kind];
}

export interface Lane {
  track: Track;
  top: number;
  height: number;
}

/** Where each track's lane sits, in the tracks' own order. */
export function lanesOf(tracks: readonly Track[], size: LaneSize): Lane[] {
  let top = 0;
  return tracks.map((track) => {
    const lane = { track, top, height: laneHeight(track, size) };
    top += lane.height;
    return lane;
  });
}
