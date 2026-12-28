"""Named texts a dialog can insert, kept per book and shared by every folder."""

from __future__ import annotations

from dataforge.modules.captions.constants import MAX_SAVED_SNIPPETS
from dataforge.modules.captions.wire import SavedSnippet, SavedSnippetsResponse, SnippetBook
from dataforge.platform.db import Database
from dataforge.platform.preferences import JsonPreference

_STORES: dict[SnippetBook, JsonPreference[SavedSnippetsResponse]] = {
    "instructions": JsonPreference(
        "instruction_snippets", SavedSnippetsResponse, list_field=("snippets", SavedSnippet)
    ),
    "verify_instructions": JsonPreference(
        "verify_instruction_snippets", SavedSnippetsResponse, list_field=("snippets", SavedSnippet)
    ),
    "comfy_prompts": JsonPreference(
        "comfy_prompt_snippets", SavedSnippetsResponse, list_field=("snippets", SavedSnippet)
    ),
}

_NOUNS: dict[SnippetBook, str] = {
    "instructions": "instructions",
    "verify_instructions": "instructions",
    "comfy_prompts": "prompts",
}


class TooManySnippetsError(ValueError):
    pass


def preference_key(book: SnippetBook) -> str:
    return _STORES[book].key


def _name_key(snippet: SavedSnippet) -> str:
    return snippet.name.casefold()


def _sorted(snippets: list[SavedSnippet]) -> SavedSnippetsResponse:
    ordered: list[SavedSnippet] = sorted(snippets, key=_name_key)
    return SavedSnippetsResponse(snippets=ordered)


def list_snippets(db: Database, book: SnippetBook) -> SavedSnippetsResponse:
    return _STORES[book].get(db)


def save_snippet(db: Database, book: SnippetBook, snippet: SavedSnippet) -> SavedSnippetsResponse:
    """Replaces a match ignoring case."""
    store = _STORES[book]
    key = snippet.name.casefold()

    def apply(current: SavedSnippetsResponse) -> SavedSnippetsResponse:
        others = [kept for kept in current.snippets if kept.name.casefold() != key]
        if len(others) >= MAX_SAVED_SNIPPETS:
            raise TooManySnippetsError(
                f"At most {MAX_SAVED_SNIPPETS} {_NOUNS[book]} can be saved. Delete one first."
            )
        return _sorted([*others, snippet])

    return store.modify(db, apply)


def delete_snippet(db: Database, book: SnippetBook, name: str) -> SavedSnippetsResponse:
    """Removing an unsaved name changes nothing."""
    store = _STORES[book]
    key = name.strip().casefold()
    return store.modify(
        db,
        lambda current: _sorted(
            [snippet for snippet in current.snippets if snippet.name.casefold() != key]
        ),
    )
