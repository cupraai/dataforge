"""The tags a model's prompt names its references by, for the nodes that define such tags."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Collection, Iterator, Mapping
from dataclasses import dataclass
from typing import Any

from dataforge.platform.comfy.graph import graph_nodes, link_of, node_inputs, reaching
from dataforge.platform.wire import ComfyMediaKind

_KIND_TAGS: dict[ComfyMediaKind, str] = {"image": "Picture", "video": "Video", "audio": "Audio"}


@dataclass(frozen=True)
class _Fed:
    """A connected input of a node that numbers what it is given."""

    tag: str
    sources: frozenset[str]
    #: A video's own sound, which counts only when the video has one.
    soundtrack: bool = False


def _connected(node: dict[str, Any], stem: str) -> list[tuple[int, str]]:
    """The number of each linked input called ``<stem>_1`` and so on, and the node behind it."""
    name = re.compile(rf"^(?:{stem}s\.)?{stem}_(\d+)$")
    found = [
        (int(match.group(1)), link[0])
        for key, value in node_inputs(node).items()
        if (match := name.match(key)) and (link := link_of(value))
    ]
    return sorted(found)


def _minimax_h3_inputs(graph: dict[str, Any], node: dict[str, Any]) -> Iterator[_Fed]:
    """In the order the node counts them: a soundtrack goes before its video, sounds come last."""

    def fed(tag: str, source: str, *, soundtrack: bool = False) -> _Fed:
        return _Fed(tag, frozenset(reaching(graph, source)), soundtrack)

    sounds = dict(_connected(node, "ref_video_audio"))
    for _, source in _connected(node, "ref_image"):
        yield fed("Picture", source)
    for number, source in _connected(node, "ref_video"):
        if number in sounds:
            yield fed("Audio", sounds[number], soundtrack=True)
        yield fed("Video", source)
    for _, source in _connected(node, "ref_audio"):
        yield fed("Audio", source)


#: Each skips an empty input, so what is behind it moves up by one.
_TAGGING_NODES = {"MiniMaxH3ReferenceToVideo": _minimax_h3_inputs}


def _tagged_inputs(graph: dict[str, Any]) -> list[_Fed]:
    """Of the first node that defines tags; the prompt goes to one."""
    for _, node in graph_nodes(graph):
        read = _TAGGING_NODES.get(node["class_type"])
        if read is not None:
            return list(read(graph, node))
    return []


def reference_tags(graph: dict[str, Any], loaders: Mapping[str, ComfyMediaKind]) -> dict[str, str]:
    """What each loader's file is called, by node: ``Picture``, ``Video`` or ``Audio``."""
    tags: dict[str, str] = {}
    for entry in _tagged_inputs(graph):
        for node_id in entry.sources & loaders.keys():
            # A video keeps its own tag, though its sound is counted before it.
            if node_id not in tags or entry.tag == _KIND_TAGS[loaders[node_id]]:
                tags[node_id] = entry.tag
    return tags


def numbered_tags(
    graph: dict[str, Any],
    loaders: Mapping[str, ComfyMediaKind],
    *,
    silent: Collection[str] = (),
    empty: Collection[str] = (),
) -> dict[str, str]:
    """The whole tag of each loader still in ``graph``, such as ``<Picture 2>``.

    ``silent`` are the loaders whose video has no sound, which the node then does not count, and
    ``empty`` those that will leave the graph, along with the inputs that only they feed.
    """
    kinds = reference_tags(graph, loaders)
    counts: Counter[str] = Counter()
    tags: dict[str, str] = {}
    for entry in _tagged_inputs(graph):
        fed_by = entry.sources & loaders.keys()
        if entry.soundtrack and fed_by & set(silent):
            continue
        if fed_by and fed_by <= set(empty):
            continue
        counts[entry.tag] += 1
        for node_id in fed_by:
            if kinds[node_id] == entry.tag:
                tags.setdefault(node_id, f"<{entry.tag} {counts[entry.tag]}>")
    return tags
