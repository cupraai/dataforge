STUDIO_PROJECT_UNTITLED_NAME = "Untitled story"

# The name a seed goes by among a workflow's settings; no preset input can take it, as the
# seed node's own title is spoken for.
STUDIO_SEED_INPUT = "Seed"

# The slot of a preset's source loader; its title is spoken for as well.
STUDIO_SOURCE_SLOT = "Input"

# Settings that differ from prompt to prompt more often than not, in lower case.
STUDIO_PER_PROMPT_INPUTS = ("seed", "length", "duration")

MAX_STUDIO_REFERENCES = 200

MAX_STUDIO_ITEMS = 1000

MAX_STUDIO_WORKFLOWS = 20

MAX_STUDIO_NAME_LENGTH = 60

MAX_STUDIO_TITLE_LENGTH = 120

MAX_STUDIO_TEXT_LENGTH = 20_000

# What a prompt's files can be named after, each written in braces.
STUDIO_FILE_NAME_FIELDS = ("number", "title", "part", "project")

STUDIO_DEFAULT_FILE_NAME = "{number}_{title}"

MAX_STUDIO_FILE_NAME_LENGTH = 100

MAX_STUDIO_TAKES_PER_RENDER = 8
