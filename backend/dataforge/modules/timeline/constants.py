from typing import TypedDict

from dataforge.assets.constants import ISOBMFF_EXTENSIONS, NATIVE_IMAGE_EXTENSIONS
from dataforge.modules.editing.constants import AUDIO_EDIT_MUXERS

# GIF stays out of the multi-track editor.
VIDEO_PROJECT_VIDEO_EXTENSIONS = ISOBMFF_EXTENSIONS

VIDEO_PROJECT_IMAGE_EXTENSIONS = NATIVE_IMAGE_EXTENSIONS

VIDEO_PROJECT_AUDIO_EXTENSIONS = set(AUDIO_EDIT_MUXERS)

VIDEO_PROJECT_DRAFT_TAG = "-edit"

VIDEO_PROJECT_RANGE_EXPORT_TAG = "-range"

VIDEO_PROJECT_EXPORT_EXTENSION = ".mp4"

# Must not end in a media suffix or `folder_scan` lists it.
VIDEO_PROJECT_EXPORT_TEMP_SUFFIX = ".export-tmp"

# Shorter clips cannot hold one frame at the slowest rate.
VIDEO_PROJECT_MIN_CLIP_SECONDS = 0.04

VIDEO_PROJECT_MAX_TRACKS = 16

# A still's default length on the timeline.
VIDEO_PROJECT_STILL_SECONDS = 5.0

# The first video added names it.
VIDEO_PROJECT_UNTITLED_NAME = "Untitled project"

# A playable H.264 copy: `<stem>-h264.mp4`.
VIDEO_PROJECT_COMPATIBLE_TAG = "-h264"

# Automatic checkpoints: at most this often, newest few kept.
VIDEO_PROJECT_CHECKPOINT_SECONDS = 600

VIDEO_PROJECT_MAX_CHECKPOINTS = 30

# Ducking ramps the other tracks down over this before and after speech.
VIDEO_PROJECT_DUCK_RAMP_SECONDS = 0.3

VIDEO_PROJECT_MAX_KEYFRAMES = 200


class VideoExportQuality(TypedDict):
    crf: int
    preset: str
    audio_kbps: int
    #: The export size estimate at 1080p; real output varies several times over.
    bits_per_pixel: float


#: x264 rate factor and speed, AAC bitrate.
VIDEO_PROJECT_QUALITY_PRESETS: dict[str, VideoExportQuality] = {
    "standard": {"crf": 20, "preset": "fast", "audio_kbps": 192, "bits_per_pixel": 0.08},
    "high": {"crf": 16, "preset": "slow", "audio_kbps": 256, "bits_per_pixel": 0.13},
    "small": {"crf": 27, "preset": "medium", "audio_kbps": 128, "bits_per_pixel": 0.03},
}

#: The frame's short side; the long side keeps the project's aspect.
VIDEO_PROJECT_SIZE_PRESET_SHORT_SIDES: dict[str, int] = {
    "480p": 480,
    "720p": 720,
    "1080p": 1080,
    "1440p": 1440,
    "2160p": 2160,
}
