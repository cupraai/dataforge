"""Reads the nodes and links of a workflow in ComfyUI's API format."""

from __future__ import annotations

from typing import Any


def node_title(node: dict[str, Any]) -> str:
    meta = node.get("_meta")
    title = meta.get("title") if isinstance(meta, dict) else None
    return title.strip() if isinstance(title, str) else ""


def graph_nodes(prompt: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    return [
        (node_id, node)
        for node_id, node in prompt.items()
        if isinstance(node, dict) and isinstance(node.get("class_type"), str)
    ]


def node_inputs(node: dict[str, Any]) -> dict[str, Any]:
    inputs = node.get("inputs")
    return inputs if isinstance(inputs, dict) else {}


def link_of(value: object) -> tuple[str, int] | None:
    """The node and output an input is linked to; None for a literal."""
    if isinstance(value, list) and len(value) == 2 and isinstance(value[1], int):
        return str(value[0]), value[1]
    return None


def reaching(graph: dict[str, Any], target: str) -> set[str]:
    """``target`` and every node it draws on."""
    reached: set[str] = set()
    queue = [target]
    while queue:
        node_id = queue.pop()
        if node_id in reached or node_id not in graph:
            continue
        reached.add(node_id)
        queue += [
            link[0] for value in node_inputs(graph[node_id]).values() if (link := link_of(value))
        ]
    return reached
