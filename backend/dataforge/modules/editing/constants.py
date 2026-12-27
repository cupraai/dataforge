from dataforge.assets.constants import GIF_EXTENSION, ISOBMFF_EXTENSIONS, NATIVE_IMAGE_EXTENSIONS

# `-movflags`/`-c:a copy` only work on the MP4 family.
WATERMARK_EXTENSIONS = NATIVE_IMAGE_EXTENSIONS | ISOBMFF_EXTENSIONS | {GIF_EXTENSION}

# Browser-decodable; all accept `-movflags`.
VIDEO_EDIT_EXTENSIONS = ISOBMFF_EXTENSIONS

VIDEO_EDIT_MUXERS = {".mp4": "mp4", ".m4v": "mp4", ".mov": "mov"}

# Edited in place, so each keeps its own format; `.aac` is raw ADTS, `ipod` writes M4A.
AUDIO_EDIT_MUXERS = {
    ".wav": "wav",
    ".mp3": "mp3",
    ".flac": "flac",
    ".aac": "adts",
    ".m4a": "ipod",
    ".ogg": "ogg",
    ".opus": "ogg",
}

# The rest drop an embedded cover on edit.
AUDIO_COVER_MUXERS = {"mp3", "flac", "ipod"}

# Shared with the browser's BiquadFilterNode so preview and render agree.
AUDIO_EQ_BASS_HZ = 120.0

AUDIO_EQ_MID_HZ = 1000.0

AUDIO_EQ_TREBLE_HZ = 6000.0

AUDIO_EQ_MID_Q = 1.0

AUDIO_EQ_MAX_DB = 12.0

AUDIO_LOW_CUT_MIN_HZ = 20.0

AUDIO_LOW_CUT_MAX_HZ = 500.0

AUDIO_HIGH_CUT_MIN_HZ = 2000.0

AUDIO_HIGH_CUT_MAX_HZ = 20000.0

# afftdn's reduction in dB; more sounds underwater.
AUDIO_NOISE_REDUCTION_MAX_DB = 30.0

AUDIO_PITCH_MAX_SEMITONES = 12

# Well under one frame at any rate.
VIDEO_PROJECT_TIME_EPSILON = 1e-4

# GIF delays are per-frame; 24 matches the rest of the video tooling.
ANIMATION_MP4_FRAME_RATE = 24.0

ANIMATION_MP4_EXTENSION = ".mp4"

# GIF excluded: a Pillow round-trip flattens the animation.
IMAGE_EDIT_EXTENSIONS = NATIVE_IMAGE_EXTENSIONS

#: Each fill was generated from the original plus every fill before it.
MAX_IMAGE_FILLS = 16

MAX_FILL_INSTRUCTION_LENGTH = 1000

#: Text height as a share of the frame's.
WATERMARK_TEXT_SCALES = {"small": 0.030, "medium": 0.045, "large": 0.065}

#: Of the frame's shorter side, so wide and tall logos are equally prominent.
WATERMARK_IMAGE_SCALES = {"small": 0.10, "medium": 0.15, "large": 0.22}

#: Space to the frame's edges, as a share of its height.
WATERMARK_MARGIN_SCALE = 0.02

#: Tones and colors span ±1, detail tools 0..1, hue is degrees.
ADJUST_MAX_HUE = 180.0

#: ``color_adjust`` curve constants; the TS port reads the same numbers.
COLOR_ADJUST: dict[str, float] = {
    "exposure_stops": 2.0,
    "warmth_gain": 0.35,
    "tint_gain": 0.25,
    # Above 4 (lift) or 1 (crush) the curves stop being monotonic.
    "shadow_lift": 2.0,
    "shadow_crush": 0.8,
    "highlight_recover": 2.0,
    "highlight_lift": 0.8,
    "brightness_gain": 0.9,
    "black_point_level": 0.2,
    "black_point_lift": 0.15,
    "white_point_level": 0.2,
    "white_point_dim": 0.15,
    "brilliance_shadows": 0.6,
    "brilliance_highlights": 0.6,
    "brilliance_contrast": 0.25,
    "tone_chroma_cap": 4.0,
}

#: Self-guided filter; local-contrast boost on luma.
COLOR_DETAIL: dict[str, float] = {
    "noise_luma_radius": 2,
    "noise_luma_std": 0.06,
    "noise_chroma_radius": 4,
    "noise_chroma_std": 0.12,
    "definition_short_side": 256,
    "definition_sigma": 3.84,
    "definition_gain": 1.2,
    "definition_knee": 0.15,
}

ADJUST_PREVIEW_LUT_SIZE = 33

#: Pillow's Color3DLUT stops at 65.
ADJUST_RENDER_LUT_SIZE = 65

#: Applies the reading once; the far end applies it twice.
AUTO_ADJUST_DEFAULT_AMOUNT = 0.5

DEFAULT_RESIZE_MEGAPIXELS = 2.0

DEFAULT_RESIZE_MULTIPLE = 32

CLIPS_DIR_NAME = "clips"

#: Mirrored by ``VideoFrameRate`` in schemas.
VIDEO_FRAME_RATES = (16, 24, 25, 30)

DEFAULT_SPLIT_INTERVAL_SECONDS = 5.0

DEFAULT_SPLIT_LONGEST_SECONDS = 5.0

DEFAULT_SPLIT_SHORTEST_SECONDS = 1.0

MIN_SPLIT_CLIP_SECONDS = 0.5

MAX_SPLIT_CLIP_SECONDS = 600.0

#: Seconds of played length.
DEFAULT_TRIM_LENGTH_SECONDS = 5.0

MIN_TRIM_LENGTH_SECONDS = 0.5

MAX_TRIM_LENGTH_SECONDS = 3600.0

# Blended over the manual grade in the LUT.
STYLE_PRESETS: dict[str, dict[str, float]] = {
    "vivid": {"vibrance": 0.55, "contrast": 0.32, "brilliance": 0.24},
    "golden": {"warmth": 0.78, "tint": 0.14, "shadows": 0.28, "highlights": -0.24},
    "arctic": {"warmth": -0.74, "contrast": 0.28, "saturation": -0.18},
    "glacier": {
        "warmth": -1.0,
        "tint": -0.46,
        "shadows": 0.34,
        "brilliance": 0.25,
        "highlights": -0.2,
    },
    "blue_hour": {
        "warmth": -1.0,
        "tint": 0.24,
        "exposure": -0.2,
        "contrast": 0.4,
        "vibrance": 0.32,
    },
    "moonlight": {
        "warmth": -0.72,
        "tint": 0.82,
        "saturation": -0.25,
        "black_point": -0.32,
        "highlights": -0.32,
    },
    "faded": {"black_point": -0.72, "white_point": -0.3, "saturation": -0.32, "warmth": 0.2},
    "cinema": {"contrast": 0.68, "black_point": 0.24, "saturation": -0.36, "warmth": -0.22},
    "noir": {"saturation": -1.0, "contrast": 0.72, "black_point": 0.2},
}

# Additive sRGB casts peak in the midtones.
STYLE_TINTS: dict[str, tuple[float, float, float]] = {
    "glacier": (-0.06, 0.025, 0.1),
    "blue_hour": (-0.11, 0.015, 0.15),
    "moonlight": (-0.035, -0.025, 0.13),
}
