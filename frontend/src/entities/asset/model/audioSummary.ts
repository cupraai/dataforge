import type { MediaAudioInfoResponse } from "@/shared/types";

const CODEC_LABELS: Readonly<Record<string, string>> = {
  aac: "AAC",
  ac3: "AC-3",
  alac: "ALAC",
  eac3: "E-AC-3",
  flac: "FLAC",
  mp2: "MP2",
  mp3: "MP3",
  opus: "Opus",
  vorbis: "Vorbis",
  wmav2: "WMA",
};

function formatCodec(codec: string): string {
  const normalized = codec.trim().toLowerCase();
  if (normalized.startsWith("pcm_")) return "PCM";
  return CODEC_LABELS[normalized] ?? normalized.toUpperCase();
}

function formatChannels(channels: string): string {
  const trimmed = channels.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "mono" || lower === "1 channels" || lower === "1 channel") return "Mono";
  if (lower === "stereo" || lower === "2 channels") return "Stereo";
  // Strip FFmpeg layout suffixes such as "5.1(side)" or "quad(side)".
  const cleaned = trimmed.replace(/\([^)]*\)$/, "").trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : trimmed;
}

function formatSampleRate(hz: number): string {
  const khz = hz / 1000;
  const formatted = Number.isInteger(khz) ? String(khz) : String(Number(khz.toFixed(1)));
  return `${formatted} kHz`;
}

/** Compact one-line summary of an audio stream for the inspector's Details section. */
export function formatAudioSummary(info: MediaAudioInfoResponse): string {
  if (!info.has_audio) return "None";
  const parts: string[] = [];
  if (info.codec) parts.push(formatCodec(info.codec));
  if (info.channels) parts.push(formatChannels(info.channels));
  if (info.sample_rate && info.sample_rate > 0) parts.push(formatSampleRate(info.sample_rate));
  if (info.kbps && info.kbps > 0) parts.push(`${info.kbps} kb/s`);
  return parts.length > 0 ? parts.join(" · ") : "Present";
}
