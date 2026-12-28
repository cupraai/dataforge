"""Edit one audio file in place from its original; NR and pitch come from the preview's proxy."""

from __future__ import annotations

import logging
from pathlib import Path
from time import monotonic

from pydantic import BaseModel

from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.edit_state import original_path_for, read_spec, restore_backup, staged_edit
from dataforge.assets.media_cache import MediaCache
from dataforge.assets.probe.audio_info import audio_duration
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.wire import OperationPlan, run_progress_payload
from dataforge.modules.editing.audio_effects import (
    AudioProbe,
    audio_fade_filters,
    audio_proxy,
    eq_filters,
    is_effects_identity,
    needs_proxy,
    probe_audio,
    volume_filter,
)
from dataforge.modules.editing.constants import AUDIO_COVER_MUXERS, AUDIO_EDIT_MUXERS
from dataforge.modules.editing.video import IDENTITY_EPSILON, atempo_chain
from dataforge.modules.editing.wire import AudioEditResponse, AudioEditSpec
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.loudness import MEASURE_FILTER, audio_level_filters, parse_loudness
from dataforge.platform.ffmpeg.run import (
    FFMPEG_QUIET_ARGS,
    ProgressCallback,
    ShouldCancel,
    run_ffmpeg,
)
from dataforge.platform.time_format import format_iso_timestamp

logger = logging.getLogger(__name__)

FFMPEG_MISSING_MESSAGE = "ffmpeg is required to edit audio"
AUDIO_EDIT_TIMEOUT_SECONDS = 1800

#: LAME's constant rates; a source's average snaps to the nearest.
MP3_BITRATES = (32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320)
#: LAME's high-quality variable rate, when the source reports no bitrate.
MP3_FALLBACK_QUALITY = "2"
#: The usual AAC rates. A source's average rounds up to one: easy sound undershoots its target.
AAC_BITRATES = (32, 48, 64, 96, 128, 160, 192, 256, 320)
#: Hard sound lands a little over its target, which must not round up a whole step.
AAC_OVERSHOOT = 1.05
#: The rest are for sources that report no bitrate.
AAC_FALLBACK_KBPS = 192
OPUS_FALLBACK_KBPS = 128
#: libvorbis's variable quality, about 192 kb/s.
VORBIS_FALLBACK_QUALITY = "6"


def read_audio_edit_spec(media: Path) -> AudioEditSpec | None:
    return read_spec(media, AudioEditSpec)


def is_identity_spec(spec: AudioEditSpec) -> bool:
    return (
        spec.trim_start < IDENTITY_EPSILON
        and spec.trim_end is None
        and spec.fade_in < IDENTITY_EPSILON
        and spec.fade_out < IDENTITY_EPSILON
        and abs(spec.volume - 1.0) < IDENTITY_EPSILON
        and spec.level == "unchanged"
        and abs(spec.speed - 1.0) < IDENTITY_EPSILON
        and spec.pitch == 0
        and is_effects_identity(spec.effects)
    )


def resolve_muxer(media: Path) -> str:
    muxer = AUDIO_EDIT_MUXERS.get(media.suffix.lower())
    if muxer is None:
        raise ValueError(f"{media.suffix} audio cannot be edited")
    return muxer


def expected_output_seconds(spec: AudioEditSpec, source_seconds: float | None) -> float | None:
    end = spec.trim_end if spec.trim_end is not None else source_seconds
    if end is None:
        return None
    return max(0.0, end - spec.trim_start) / spec.speed


def _seconds(value: float) -> str:
    return f"{value:.6f}"


def build_audio_filters(
    spec: AudioEditSpec, output_seconds: float | None, *, level: list[str] | None = None
) -> list[str]:
    """Trim, then speed, EQ, volume and fades; ``level=None`` stops before the level stage."""
    filters: list[str] = []
    if spec.trim_start > 0 or spec.trim_end is not None:
        bounds = [f"start={_seconds(spec.trim_start)}"]
        if spec.trim_end is not None:
            bounds.append(f"end={_seconds(spec.trim_end)}")
        filters += [f"atrim={':'.join(bounds)}", "asetpts=PTS-STARTPTS"]
    if abs(spec.speed - 1.0) > IDENTITY_EPSILON:
        filters.append(atempo_chain(spec.speed))
    filters += eq_filters(spec.effects)
    if (gain := volume_filter(spec.volume)) is not None:
        filters.append(gain)
    if spec.fade_out > IDENTITY_EPSILON and output_seconds is None:
        raise ValueError("The sound's length could not be read, so it cannot fade out")
    filters += audio_fade_filters(
        output_seconds or 0.0, spec.fade_in, spec.fade_out, spec.fade_curve
    )
    return [*filters, *(level or [])]


def _nearest_mp3_bitrate(kbps: int) -> int:
    return min(MP3_BITRATES, key=lambda rate: abs(rate - kbps))


def _bitrate(probe: AudioProbe, fallback: int) -> list[str]:
    return ["-b:a", f"{probe.kbps or fallback}k"]


def _aac_bitrate(probe: AudioProbe) -> list[str]:
    if not probe.kbps:
        return ["-b:a", f"{AAC_FALLBACK_KBPS}k"]
    target = probe.kbps / AAC_OVERSHOOT
    rate = next((rate for rate in AAC_BITRATES if rate >= target), AAC_BITRATES[-1])
    return ["-b:a", f"{rate}k"]


def encoder_arguments(muxer: str, probe: AudioProbe) -> list[str]:
    """The source's own encoding, as near as the encoder allows."""
    rate = ["-ar", str(probe.sample_rate)] if probe.sample_rate else []
    if muxer == "wav":
        codec = probe.codec if probe.codec and probe.codec.startswith("pcm_") else "pcm_s16le"
        return ["-c:a", codec, *rate]
    if muxer == "flac" or (muxer == "ogg" and probe.codec == "flac"):
        sample_format = "s16" if probe.sample_format == "s16" else "s32"
        return ["-c:a", "flac", "-sample_fmt", sample_format, *rate]
    if muxer == "adts":
        # ADTS has no tag block of its own.
        return ["-c:a", "aac", *_aac_bitrate(probe), *rate, "-write_id3v2", "1"]
    if muxer == "ipod":
        lossless = probe.codec == "alac"
        codec = ["-c:a", "alac"] if lossless else ["-c:a", "aac", *_aac_bitrate(probe)]
        return [*codec, *rate, "-movflags", "+faststart"]
    if muxer == "ogg":
        if probe.codec == "opus":
            return ["-c:a", "libopus", *_bitrate(probe, OPUS_FALLBACK_KBPS), *rate]
        quality = ["-b:a", f"{probe.kbps}k"] if probe.kbps else ["-q:a", VORBIS_FALLBACK_QUALITY]
        return ["-c:a", "libvorbis", *quality, *rate]
    if probe.kbps:
        quality = ["-b:a", f"{_nearest_mp3_bitrate(probe.kbps)}k"]
    else:
        quality = ["-q:a", MP3_FALLBACK_QUALITY]
    return ["-c:a", "libmp3lame", *quality, *rate, "-id3v2_version", "3"]


def build_audio_edit_command(
    source: Path,
    destination: Path,
    filters: list[str],
    *,
    executable: str,
    muxer: str,
    probe: AudioProbe,
    tagged: Path,
) -> list[str]:
    """``tagged`` is the original, whose tags and cover go on even when ``source`` is a proxy."""
    command = [
        *(executable, *FFMPEG_QUIET_ARGS),
        *("-progress", "pipe:1", "-y", "-i", str(source)),
    ]
    tags = 0
    if tagged != source:
        command += ["-i", str(tagged)]
        tags = 1
    command += ["-map", "0:a:0", "-map_metadata", str(tags)]
    if muxer in AUDIO_COVER_MUXERS and probe.has_picture:
        command += ["-map", f"{tags}:v?", "-c:v", "copy", "-disposition:v", "attached_pic"]
    if filters:
        command += ["-af", ",".join(filters)]
    command += encoder_arguments(muxer, probe)
    command += ["-f", muxer, str(destination)]
    return command


def build_measure_command(executable: str, source: Path, filters: list[str]) -> list[str]:
    return [
        *(executable, "-nostdin", "-hide_banner", "-nostats", "-loglevel", "info"),
        *("-i", str(source), "-map", "0:a:0", "-af", ",".join([*filters, MEASURE_FILTER])),
        *("-f", "null", "-"),
    ]


def _render_source(
    executable: str,
    original: Path,
    spec: AudioEditSpec,
    *,
    should_cancel: ShouldCancel | None = None,
    media_cache: MediaCache,
) -> Path:
    if needs_proxy(spec.effects.noise_reduction, spec.pitch):
        return audio_proxy(
            executable,
            original,
            noise_reduction=spec.effects.noise_reduction,
            pitch=spec.pitch,
            should_cancel=should_cancel,
            media_cache=media_cache,
        )
    return original


def measure_loudness(
    original: Path,
    spec: AudioEditSpec,
    *,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    media_cache: MediaCache,
) -> float | None:
    """Integrated LUFS before the level stage; ``None`` for silence."""
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    source = _render_source(
        executable, original, spec, should_cancel=should_cancel, media_cache=media_cache
    )
    probe = probe_audio(executable, original)
    output_seconds = expected_output_seconds(spec, probe.duration)
    log = run_ffmpeg(
        build_measure_command(executable, source, build_audio_filters(spec, output_seconds)),
        should_cancel=should_cancel,
        timeout=AUDIO_EDIT_TIMEOUT_SECONDS,
    )
    loudness = parse_loudness(log)
    if loudness is None or loudness.integrated_lufs == float("-inf"):
        return None
    return loudness.integrated_lufs


def describe_edited(
    media: Path, *, has_backup: bool, replaced_externally: bool = False
) -> AudioEditResponse:
    stat = media.stat()
    return AudioEditResponse(
        path=str(media),
        size=stat.st_size,
        modified_at=format_iso_timestamp(stat.st_mtime),
        duration=audio_duration(media),
        has_backup=has_backup,
        replaced_externally=replaced_externally,
    )


def apply_audio_edit(
    media: Path,
    spec: AudioEditSpec,
    *,
    ffmpeg: str | None = None,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes,
    media_cache: MediaCache,
    run_id: str | None = None,
) -> AudioEditResponse:
    """Render ``spec`` from the original; on failure the live file is untouched."""
    with (
        changes.begin([media], "render", run_id=run_id, direction="replace") as change,
        changes.claims.claim([media], "render") as held,
    ):
        return _apply_claimed(
            media,
            spec,
            ffmpeg=ffmpeg,
            on_progress=on_progress,
            should_cancel=held.cancel_check(should_cancel),
            claims=changes.claims,
            media_cache=media_cache,
            change=change,
        )


def _apply_claimed(
    media: Path,
    spec: AudioEditSpec,
    *,
    ffmpeg: str | None,
    on_progress: ProgressCallback | None,
    should_cancel: ShouldCancel,
    claims: ClaimRegistry,
    media_cache: MediaCache,
    change=None,
) -> AudioEditResponse:
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    muxer = resolve_muxer(media)

    with staged_edit(media, claims=claims, change=change) as edit:
        original = edit.source
        probe = probe_audio(executable, original)
        if probe.sample_rate is None:
            raise ValueError(f"{media.name} has no sound that ffmpeg can read")
        output_seconds = expected_output_seconds(spec, probe.duration)
        if (
            output_seconds is not None
            and spec.fade_in + spec.fade_out > output_seconds + IDENTITY_EPSILON
        ):
            raise ValueError("The fades cannot be longer than the sound they shape")

        source = _render_source(
            executable, original, spec, should_cancel=should_cancel, media_cache=media_cache
        )
        measured = None
        if spec.level == "normalize":
            measured = measure_loudness(
                original,
                spec,
                ffmpeg=executable,
                should_cancel=should_cancel,
                media_cache=media_cache,
            )
        filters = build_audio_filters(
            spec,
            output_seconds,
            level=audio_level_filters(spec.level, measured, probe.sample_rate),
        )
        command = build_audio_edit_command(
            source,
            edit.temp_path,
            filters,
            executable=executable,
            muxer=muxer,
            probe=probe,
            tagged=original,
        )
        run_ffmpeg(
            command,
            should_cancel=should_cancel,
            on_progress=on_progress,
            timeout=AUDIO_EDIT_TIMEOUT_SECONDS,
        )
        edit.publish(spec)

    return describe_edited(media, has_backup=True, replaced_externally=edit.adopted)


def revert_audio_edit(media: Path, *, changes: Changes) -> AudioEditResponse:
    with changes.begin([media], "render", direction="replace") as change:
        reverted = restore_backup(media, claims=changes.claims, change=change)
    return describe_edited(media, has_backup=False, replaced_externally=not reverted)


AUDIO_EDIT_DIRECT_OPERATION_ID = "audio_edit"
_EDIT_EVENT_MIN_INTERVAL_SECONDS = 0.25


class AudioEditDirectRequest(BaseModel):
    """Internal settings wrapper for single-file ``audio_edit`` direct runs."""

    spec: AudioEditSpec
    source_seconds: float | None = None
    ffmpeg: str | None = None


def _audio_edit_direct_plan(
    _ctx: PlanContext, _scope: Scope, _settings: BaseModel
) -> OperationPlan:
    return OperationPlan()


def _audio_edit_direct_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed")


def _run_audio_edit_direct(
    ctx: RunContext,
    scope: Scope,
    settings: AudioEditDirectRequest,
    _prepared: object,
) -> RunResult:
    assert scope.files
    media = scope.files[0]
    executable = settings.ffmpeg or require_ffmpeg(None, FFMPEG_MISSING_MESSAGE)
    source_seconds = (
        settings.source_seconds
        if settings.source_seconds is not None
        else probe_audio(executable, original_path_for(media)).duration
    )
    duration = expected_output_seconds(settings.spec, source_seconds)
    on_progress: ProgressCallback | None = None
    if ctx.tab:
        tab = ctx.tab
        last_published = 0.0

        def publish_progress(seconds: float) -> None:
            nonlocal last_published
            now = monotonic()
            if now - last_published < _EDIT_EVENT_MIN_INTERVAL_SECONDS:
                return
            last_published = now
            if ctx.events is not None and ctx.revisions is not None:
                ctx.events.publish_to_tabs(
                    [tab],
                    run_progress_payload(
                        kind="edit",
                        id=ctx.run_id,
                        operation=AUDIO_EDIT_DIRECT_OPERATION_ID,
                        revision=ctx.revisions.next(),
                        status="running",
                        folder=str(media.parent),
                        target=str(media),
                        progress=(
                            min(1.0, max(0.0, seconds / duration))
                            if duration and duration > 0
                            else None
                        ),
                        seconds=seconds,
                        duration=duration,
                    ),
                )
            if ctx.on_progress is not None:
                total = max(1, round(duration * 1000)) if duration else 0
                done = min(total, round(seconds * 1000)) if total else round(seconds * 1000)
                ctx.on_progress(str(media), media.name, done, total, {})

        on_progress = publish_progress

    assert ctx.changes is not None
    assert ctx.media_cache is not None
    response = apply_audio_edit(
        media,
        settings.spec,
        ffmpeg=executable,
        on_progress=on_progress,
        should_cancel=ctx.should_cancel,
        changes=ctx.changes,
        media_cache=ctx.media_cache,
        run_id=ctx.run_id,
    )
    return RunResult(total=1, processed=1, stats={"success": 1}, details=response)


AUDIO_EDIT_DIRECT_OPERATION: Operation[AudioEditDirectRequest] = Operation(
    id=AUDIO_EDIT_DIRECT_OPERATION_ID,
    label="Edit audio",
    settings=AudioEditDirectRequest,
    plan=_audio_edit_direct_plan,
    run=_run_audio_edit_direct,
    verdict=_audio_edit_direct_verdict,
    direct=DirectLimits(active=None, per_target=1, remembered=20),
    thread_prefix="audio-edit",
)
