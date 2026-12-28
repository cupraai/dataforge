from typing import Final

# -1 dBTP leaves room for lossy encoders; -14 LUFS is the streaming norm.
VIDEO_PROJECT_TRUE_PEAK_CEILING_DB = -1.0

VIDEO_PROJECT_LOUDNESS_TARGET_LUFS = -14.0

#: Where macOS and Linux attach volumes; the path bar's drive menu lists what is mounted inside.
POSIX_VOLUME_PARENTS: Final = {"darwin": ("/Volumes",), "linux": ("/media", "/run/media", "/mnt")}

#: One "MP" is 1024², as in ComfyUI's resolution nodes.
MEGAPIXEL = 1024 * 1024

MAX_RESIZE_MEGAPIXELS = 64.0

MAX_RESIZE_MULTIPLE = 256
