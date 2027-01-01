import { describe, expect, it } from "vite-plus/test";
import { formatAudioSummary } from "./audioSummary";

describe("formatAudioSummary", () => {
  it("reports None when a file has no audio track", () => {
    expect(formatAudioSummary({ path: "/clip.mp4", has_audio: false })).toBe("None");
  });

  it("formats codec, channels, sample rate, and bitrate", () => {
    expect(
      formatAudioSummary({
        path: "/clip.mp4",
        has_audio: true,
        codec: "aac",
        channels: "stereo",
        sample_rate: 48000,
        kbps: 192,
      }),
    ).toBe("AAC · Stereo · 48 kHz · 192 kb/s");
  });

  it("formats fractional kHz, PCM variants, and surround layouts cleanly", () => {
    expect(
      formatAudioSummary({
        path: "/clip.mkv",
        has_audio: true,
        codec: "pcm_s16le",
        channels: "5.1(side)",
        sample_rate: 44100,
        kbps: null,
      }),
    ).toBe("PCM · 5.1 · 44.1 kHz");

    expect(
      formatAudioSummary({
        path: "/voice.webm",
        has_audio: true,
        codec: "opus",
        channels: "mono",
        sample_rate: 48000,
        kbps: null,
      }),
    ).toBe("Opus · Mono · 48 kHz");
  });

  it("falls back to Present when stream metadata fields are absent", () => {
    expect(formatAudioSummary({ path: "/clip.mp4", has_audio: true })).toBe("Present");
  });
});
