from dataforge.assets.constants import ISOBMFF_EXTENSIONS, MEDIA_EXTENSIONS

COMFY_WORKFLOW_EXTENSIONS = {".png"} | ISOBMFF_EXTENSIONS

# Not EDIT_ markers: image_edit sweeps every *.edit-tmp.
COMFY_TEMP_SUFFIX = ".comfy-tmp"

# A file the loader refuses fails with ComfyUI's own error.
COMFY_PROCESS_EXTENSIONS = MEDIA_EXTENSIONS

DEFAULT_COMFY_GENERATE_COUNT = 1

MAX_COMFY_GENERATE_COUNT = 100

#: Files are named ``<prefix>_0001``, so the prefix stays short.
MAX_COMFY_GENERATE_PREFIX_LENGTH = 80

#: In an edit's prompt, stands for the caption of the file being edited.
COMFY_CAPTION_TOKEN = "{caption}"

MAX_SHOWCASE_ITEMS = 50

#: Above one, every item renders once per LoRA: a checkpoint comparison.
MAX_SHOWCASE_SUBJECT_LORAS = 8

MAX_SHOWCASE_ITEM_LORAS = 8

#: Items times the LoRAs compared.
MAX_SHOWCASE_GENERATIONS = 200

MAX_SHOWCASE_LABEL_LENGTH = 80

MAX_SHOWCASE_SETS = 50

MAX_SHOWCASE_SET_NAME_LENGTH = 80

#: ComfyUI's own LoRA loader accepts -100..100; nothing useful lies past this.
LORA_STRENGTH_LIMIT = 10.0

MAX_SHEET_CELLS = 64

#: The long side of one cell.
MAX_SHEET_CELL_SIDE = 1024

MAX_SHEET_IMAGE_SIDE = 8192

MAX_SHEET_VIDEO_SIDE = 3840

MAX_SHEET_SECONDS = 120

MAX_SHEET_FPS = 30
