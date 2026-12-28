# The prompt states this cap.
MAX_ISSUE_FIXES = 3


MAX_RULE_FINDINGS = 5

# Models often answer "None" instead of an empty list.
ISSUE_FIX_SENTINELS = frozenset({"none", "n/a", "no issues", "no changes"})

# A caption write waits this long for another write to the same file instead of failing.
CAPTION_CLAIM_WAIT_SECONDS = 2.0

CAPTION_EDIT_PREVIEW_LIMIT = 3

# A pattern can backtrack for minutes; jobs only check cancel between files.
CAPTION_REGEX_TIMEOUT_SECONDS = 1.0

MAX_SAVED_SNIPPETS = 100

MAX_SAVED_SNIPPET_NAME_LENGTH = 80

MAX_SAVED_SNIPPET_TEXT_LENGTH = 8000
