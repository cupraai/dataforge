# Written back in their own format.
NATIVE_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


# Browsers decode none of these; `/media` serves a WebP rendition.
DISPLAY_RENDITION_EXTENSIONS = {".heic", ".tif", ".tiff"}

# Everything Pillow reads as a still.
IMAGE_EXTENSIONS = NATIVE_IMAGE_EXTENSIONS | DISPLAY_RENDITION_EXTENSIONS | {".avif"}

GIF_EXTENSION = ".gif"

#: Animated or still; only the content says which.
WEBP_EXTENSION = ".webp"

VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".wmv", ".m4v", ".flv", ".webm"}

# GIF is still for decode/caption and motion for frames/LoRA.
PILLOW_EXTENSIONS = IMAGE_EXTENSIONS | {GIF_EXTENSION}

MOTION_EXTENSIONS = VIDEO_EXTENSIONS | {GIF_EXTENSION}

MEDIA_EXTENSIONS = IMAGE_EXTENSIONS | MOTION_EXTENSIONS

AUDIO_EXTENSIONS = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".opus", ".aac"}

# Pickled checkpoints stay out: reading one runs code.
MODEL_EXTENSIONS = {".safetensors"}

# Jobs list MEDIA_EXTENSIONS, so audio is captioned by hand.
CAPTIONED_EXTENSIONS = MEDIA_EXTENSIONS | AUDIO_EXTENSIONS

GALLERY_EXTENSIONS = CAPTIONED_EXTENSIONS | MODEL_EXTENSIONS

# Header readers only; ffmpeg accepts more.
ISOBMFF_EXTENSIONS = {".mp4", ".mov", ".m4v"}

# A draft is `<stem>-edit<suffix>`; an export snapshot is `<name>.mp4<suffix>`.
VIDEO_PROJECT_SUFFIX = ".video-project.json"

STUDIO_PROJECT_SUFFIX = ".studio-project.json"

# On the whole filename: what a file rendered by a story was made with.
STUDIO_TAKE_SUFFIX = ".take.json"

# On the whole filename, so `clip.mp4` and `clip.mov` keep distinct backups.
EDIT_BACKUP_SUFFIX = ".bak"

# Two suffixes deep; use `edit_sidecars.edit_spec_path`, not `with_suffix`.
EDIT_SIDECAR_SUFFIX = ".edit.json"

# Must not end in a media suffix or `folder_scan` lists it.
EDIT_TEMP_SUFFIX = ".edit-tmp"

EDIT_STALE_SUFFIX = ".edit-stale"

# Generative fill pixels, one archive per whole filename.
FILL_ASSETS_SUFFIX = ".fills"

# Windows `mimetypes.guess_type` can fall back to `text/plain`.
MEDIA_MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
    ".heic": "image/heic",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".wmv": "video/x-ms-wmv",
    ".flv": "video/x-flv",
    ".webm": "video/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".safetensors": "application/octet-stream",
}

# Order is precedence, and a new caption is created with the first.
CAPTION_SIDECAR_EXTENSIONS = (".txt", ".json")

SIDECAR_EXTENSIONS = set(CAPTION_SIDECAR_EXTENSIONS)

# Model weights run to many GB.
IMPORT_EXTENSIONS = CAPTIONED_EXTENSIONS | SIDECAR_EXTENSIONS

# Two suffixes deep.
ISSUE_SIDECAR_SUFFIX = ".issue.json"

# Own file, so neither resolver clears the other's findings.
DUPLICATE_SIDECAR_SUFFIX = ".duplicate.json"

# Own file too: a caption save must never clear what the pixels were found to lack.
QUALITY_SIDECAR_SUFFIX = ".quality.json"

CAPTION_BACKUP_DIR_NAME = ".backup"

# Absent from SKIP_DIR_NAMES: the user browses these.
WATERMARK_DIR_NAME = "watermarked"

# The fewest frames a video sends to the vision model, however short it is.
VIDEO_KEYFRAME_COUNT = 8

# The review queue pairs candidates with sources by name.
STAGING_DIR_NAME = "staging"

# A candidate pairs by stem and keeps its own format on accept.
COMFY_CANDIDATE_SUFFIX = ".png"

# Order decides which staged file a source claims.
COMFY_CANDIDATE_SUFFIXES = (COMFY_CANDIDATE_SUFFIX, ".mp4", ".mov", GIF_EXTENSION)

# Two suffixes deep.
COMFY_CANDIDATE_SIDECAR_SUFFIX = ".comfy.json"

# Whole-filename sidecars that end in .json but are never a caption.
NON_CAPTION_JSON_SUFFIXES = (
    ISSUE_SIDECAR_SUFFIX,
    DUPLICATE_SIDECAR_SUFFIX,
    QUALITY_SIDECAR_SUFFIX,
    EDIT_SIDECAR_SUFFIX,
    COMFY_CANDIDATE_SIDECAR_SUFFIX,
    VIDEO_PROJECT_SUFFIX,
    STUDIO_PROJECT_SUFFIX,
    STUDIO_TAKE_SUFFIX,
)

COMFY_STALE_SUFFIX = ".comfy-stale"

# Staging only checks a candidate clip's first frame.
COMFY_ACCEPT_DECODE_TIMEOUT_SECONDS = 300

# Any media file can hold a candidate, so settle endpoints gate on this.
CANDIDATE_SOURCE_EXTENSIONS = MEDIA_EXTENSIONS

SKIP_DIR_NAMES = {
    CAPTION_BACKUP_DIR_NAME,
    ".git",
    "node_modules",
    "__pycache__",
    "$RECYCLE.BIN",
    "$Recycle.Bin",
    # The Linux and macOS trashes at a volume's top.
    ".Trash",
    ".Trashes",
    "$WINDOWS.~BT",
    "$Windows.~WS",
    "System Volume Information",
    ".venv",
    "venv",
    "_latent_cache",
    "_t_e_cache",
}

#: A Linux volume's own trash is `.Trash-<uid>`.
SKIP_DIR_PREFIXES = (".Trash-",)

LAST_FOLDER_KEY = "last_folder"

SYSPROMPT_FILENAME = ".sysprompt"

CAPTION_RULES_FILENAME = ".captionrules"

#: Never inherited, unlike instructions.
NOTE_FILENAME = ".note"
