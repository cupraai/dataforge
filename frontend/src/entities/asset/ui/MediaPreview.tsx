import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import type { ComfyMediaKind } from "@/shared/types";

/** A file's thumbnail; for a sound its wave, in the colour of the place it stands in. */
export function MediaPreview({ kind, src }: { kind: ComfyMediaKind; src: string }) {
  return kind === "audio" ? (
    <AudioWaveform src={src} className="media-preview__wave" />
  ) : (
    <img src={src} alt="" loading="lazy" draggable={false} />
  );
}
