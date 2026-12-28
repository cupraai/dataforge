# The images AI-Toolkit's dataset loader lists; it skips any other image without a word. It
# takes every one of VIDEO_EXTENSIONS.
TRAINER_IMAGE_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")


#: The side of a square with the training area, as AI-Toolkit's `resolution` gives it.
DEFAULT_QUALITY_IMAGE_RESOLUTION = 1024

DEFAULT_QUALITY_VIDEO_RESOLUTION = 512

MIN_QUALITY_RESOLUTION = 128

MAX_QUALITY_RESOLUTION = 4096

DEFAULT_QUALITY_MIN_SECONDS = 1.0

DEFAULT_QUALITY_MAX_SECONDS = 10.0

MAX_QUALITY_CLIP_SECONDS = 600.0

#: Check quality's finding kinds, in the order a file lists them; keys match `QualityCheck`.
QUALITY_CHECK_LABELS: dict[str, str] = {
    "unreadable": "Unreadable",
    "truncated": "Truncated file",
    "trainer_skips": "Skipped by AI-Toolkit",
    "low_resolution": "Low resolution",
    "extreme_aspect": "Extreme aspect ratio",
    "anamorphic": "Non-square pixels",
    "scene_cut": "Scene cut",
    "too_short": "Too short",
    "too_long": "Too long",
    "soft": "Soft or upscaled",
    "motion_blur": "Motion blur",
    "interlaced": "Interlaced",
    "compression": "Compression artifacts",
    "low_bitrate": "Low bitrate",
    "noise": "Noise",
    "posterized": "Banding",
    "palette": "Few colors",
    "borders": "Borders",
    "dark": "Too dark",
    "bright": "Washed out",
    "low_contrast": "Low contrast",
    "blown_highlights": "Blown highlights",
    "crushed_shadows": "Crushed shadows",
    "monochrome": "Black and white",
    "hdr": "HDR",
    "color_profile": "Color profile",
    "cmyk": "CMYK",
    "transparency": "Transparency",
    "animated": "Animated image",
    "static": "Static",
    "low_frame_rate": "Low frame rate",
    "variable_frame_rate": "Variable frame rate",
    "repeated_frames": "Repeated frames",
    "frozen": "Frozen frames",
    "fade": "Fade",
    "flicker": "Flicker",
}
