"""FFmpeg filter expressions for timeline keyframes, ducking and overlapping fades."""

from __future__ import annotations

from collections.abc import Sequence
from itertools import pairwise

from dataforge.modules.editing.wire import VideoProjectFadeCurve
from dataforge.modules.timeline.constants import VIDEO_PROJECT_DUCK_RAMP_SECONDS
from dataforge.modules.timeline.wire import VideoProjectEasing, VideoProjectKeyframe


def _number(value: float) -> str:
    return f"{value:.6f}"


def _eased(easing: VideoProjectEasing, progress: str) -> str:
    u = f"clip({progress},0,1)"
    if easing == "ease_in":
        return f"{u}*{u}"
    if easing == "ease_out":
        return f"{u}*(2-{u})"
    if easing == "ease_in_out":
        return f"{u}*{u}*(3-2*{u})"
    return u


def keyframe_expression(keys: Sequence[VideoProjectKeyframe], time: str) -> str:
    """``keyframe_value`` for ffmpeg, on the clip's clock; balanced to stay under depth limits."""
    assert keys, "a constant needs no expression"
    segments: list[str] = []
    boundaries: list[float] = []
    for before, after in pairwise(keys):
        if before.easing == "hold" or abs(after.value - before.value) < 1e-12:
            segment = _number(before.value)
        else:
            span = after.time - before.time
            progress = f"({time}-{_number(before.time)})/{_number(span)}"
            change = _number(after.value - before.value)
            segment = f"{_number(before.value)}+{change}*({_eased(before.easing, progress)})"
        segments.append(segment)
        boundaries.append(after.time)
    segments.append(_number(keys[-1].value))

    def build_tree(low: int, high: int) -> str:
        if low == high:
            return segments[low]
        mid = (low + high) // 2
        return (
            f"if(lt({time},{_number(boundaries[mid])}),"
            f"{build_tree(low, mid)},{build_tree(mid + 1, high)})"
        )

    return build_tree(0, len(segments) - 1)


def duck_expression(spans: Sequence[tuple[float, float]], duck_gain: float) -> str:
    """``duck_level`` of timeline time ``t``."""
    ramp = _number(VIDEO_PROJECT_DUCK_RAMP_SECONDS)
    terms = [
        f"min(clip((t-{_number(start)}+{ramp})/{ramp},0,1),"
        f"clip(({_number(end)}+{ramp}-t)/{ramp},0,1))"
        for start, end in spans
    ]
    return f"1-{_number(1 - duck_gain)}*min(1,{'+'.join(terms)})"


def overlap_audio_fade_expression(
    duration: float,
    fade_in: float,
    fade_out: float,
    curve: VideoProjectFadeCurve,
) -> str:
    """``min`` of overlapping audio fade-in and fade-out ramps on clip-local time ``t``."""
    in_progress = f"clip(t/{_number(fade_in)},0,1)"
    out_progress = f"clip(({_number(duration)}-t)/{_number(fade_out)},0,1)"
    if curve == "equal_power":
        return f"min(sin({in_progress}*PI/2),sin({out_progress}*PI/2))"
    return f"min({in_progress},{out_progress})"


def overlap_picture_fade_links(
    source: str,
    target: str,
    index: int,
    duration: float,
    fade_in: float,
    fade_out: float,
    clip_start: float,
) -> list[str]:
    """Combine overlapping picture fade-in and fade-out with ``min`` on the alpha plane."""
    out_start = max(0.0, duration - fade_out)
    prefix = f"fade{index}"
    return [
        f"[{source}]split=3[{prefix}rgb][{prefix}in][{prefix}out]",
        f"[{prefix}in]fade=t=in:st=0:d={_number(fade_in)}:alpha=1,alphaextract[{prefix}ain]",
        f"[{prefix}out]fade=t=out:st={_number(out_start)}:d={_number(fade_out)}:alpha=1,"
        f"alphaextract[{prefix}aout]",
        f"[{prefix}ain][{prefix}aout]blend=all_mode=darken[{prefix}amin]",
        f"[{prefix}rgb][{prefix}amin]alphamerge,"
        f"setpts=PTS+round({_number(clip_start)}/TB)[{target}]",
    ]
