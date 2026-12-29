"""Static sampling-pass analysis for built ComfyUI API prompts."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from dataforge.platform.comfy.computed import math_expression, math_expression_output
from dataforge.platform.comfy.graph import node_inputs
from dataforge.platform.comfy.switches import (
    BOOLEAN_SWITCHES,
    INDEXED_INPUT,
    INDEXED_SWITCHES,
    is_switch_side,
)
from dataforge.platform.comfy.workflows import OUTPUT_CLASSES

_MAX_VALUE_HOPS = 12

_SAVE_CLASS_MARKERS = ("save", "videocombine", "output", "preview")
_MEDIA_INPUTS = frozenset({"images", "image", "video", "audio"})
#: Classes that write their own file without a save marker in the name.
_EXTRA_OUTPUT_CLASSES = frozenset({"swiftvrrestorevideo"})

_SCALAR_INPUT_KEYS: dict[str, str] = {
    "PrimitiveInt": "value",
    "PrimitiveFloat": "value",
    "PrimitiveBoolean": "value",
    "PrimitiveString": "value",
    "PrimitiveStringMultiline": "value",
    "INTConstant": "value",
    "FloatConstant": "value",
    "BOOLConstant": "value",
    "StringConstant": "string",
}
_ROUTE_CLASSES = frozenset({"GetNode", "SetNode", "Reroute"})
#: Sigma modifiers that preserve step count without altering the number of sampling steps.
_PASSTHROUGH_SIGMA_CLASSES = frozenset({"FlipSigmas", "SetFirstSigma"})
_DETAILER_INPUT_HINTS = frozenset({"steps", "model", "basic_pipe"})

type _Scalar = str | int | float | bool


@dataclass(frozen=True, slots=True)
class SamplingPass:
    """One live sampling node in a built ComfyUI API prompt."""

    node_id: str
    #: Statically resolved step count per execution of this node; None when dynamic/unknown.
    expected_steps: int | None
    #: Planned executions of this node (e.g. ``FaceDetailer`` ``cycle``); usually 1.
    runs: int = 1
    #: Shared split-sigma budget ``(split_node_id, total_steps)`` for runtime sibling tuning.
    split_group: tuple[str, int] | None = None


@dataclass(frozen=True, slots=True)
class SamplingPlan:
    """Live sampling passes and known node ids for one submitted ComfyUI prompt."""

    passes: tuple[SamplingPass, ...]
    prompt_nodes: frozenset[str]

    @property
    def sampler_ids(self) -> frozenset[str]:
        return frozenset(entry.node_id for entry in self.passes)

    def accepts_node(self, node_id: str | None) -> bool:
        """Whether a WebSocket progress event from ``node_id`` should be tracked."""
        if not self.passes or node_id is None:
            return True
        if node_id in self.sampler_ids:
            return True
        # Ignore known non-sampler nodes (e.g. ImageUpscaleWithModel, VAEDecodeTiled).
        if node_id in self.prompt_nodes:
            return False
        # Dynamically expanded child nodes (e.g. "18616:0:3") inherit their parent's status.
        for sep in (":", "."):
            head = node_id
            while sep in head:
                head = head.rsplit(sep, 1)[0]
                if head in self.sampler_ids:
                    return True
                if head in self.prompt_nodes:
                    return False
        return True


def _node_class(node: object) -> str:
    if not isinstance(node, dict):
        return ""
    class_type = node.get("class_type")
    return class_type if isinstance(class_type, str) else ""


def _link_ref(value: object) -> tuple[str, int] | None:
    if (
        isinstance(value, list)
        and len(value) == 2
        and isinstance(value[0], str | int)
        and not isinstance(value[0], bool)
        and isinstance(value[1], int)
        and not isinstance(value[1], bool)
        and value[1] >= 0
    ):
        return str(value[0]), value[1]
    return None


def _skipped_inputs(
    graph: Mapping[str, dict[str, Any]],
    node: object,
    memo: dict[tuple[str, int], _Scalar | None],
) -> set[str]:
    inputs = node_inputs(node) if isinstance(node, dict) else {}
    class_type = _node_class(node)
    if class_type in BOOLEAN_SWITCHES:
        selector, when_true, when_false = BOOLEAN_SWITCHES[class_type]
        chosen = _scalar_at(graph, inputs.get(selector), memo=memo)
        if isinstance(chosen, bool):
            return {when_false if chosen else when_true}
    elif class_type in INDEXED_SWITCHES:
        chosen = _scalar_at(graph, inputs.get("select"), memo=memo)
        if isinstance(chosen, int) and not isinstance(chosen, bool):
            return {
                key for key in inputs if INDEXED_INPUT.fullmatch(key) and key != f"input{chosen}"
            }
    return set()


def _switch_passes(
    graph: Mapping[str, dict[str, Any]],
    node: object,
    memo: dict[tuple[str, int], _Scalar | None],
) -> list[str]:
    inputs = node_inputs(node) if isinstance(node, dict) else {}
    class_type = _node_class(node)
    skipped = _skipped_inputs(graph, node, memo)
    return [key for key in inputs if is_switch_side(class_type, key) and key not in skipped]


def _forwarded_input(
    graph: Mapping[str, dict[str, Any]],
    node: object,
    memo: dict[tuple[str, int], _Scalar | None],
) -> object | None:
    inputs = node_inputs(node) if isinstance(node, dict) else {}
    class_type = _node_class(node)
    passes = _switch_passes(graph, node, memo)
    if len(passes) == 1:
        return inputs.get(passes[0])
    key = _SCALAR_INPUT_KEYS.get(class_type)
    if key is not None:
        return inputs.get(key)
    if class_type in _ROUTE_CLASSES:
        if "_source" in inputs:
            return inputs["_source"]
        if class_type == "Reroute" and len(inputs) == 1:
            return next(iter(inputs.values()))
    return None


def _scalar_at(
    graph: Mapping[str, dict[str, Any]],
    value: object,
    hops: int = 0,
    *,
    memo: dict[tuple[str, int], _Scalar | None],
) -> _Scalar | None:
    if isinstance(value, str | int | float | bool):
        return value
    ref = _link_ref(value)
    if ref is None or hops >= _MAX_VALUE_HOPS:
        return None
    if ref in memo:
        return memo[ref]
    memo[ref] = None
    node = graph.get(ref[0])
    if node is None:
        return None
    if _node_class(node) == "ComfyMathExpression":
        inputs = node_inputs(node)
        values = {
            key.removeprefix("values."): _scalar_at(graph, val, hops + 1, memo=memo)
            for key, val in inputs.items()
            if key.startswith("values.")
        }
        if any(val is None for val in values.values()):
            return None
        expr = _scalar_at(graph, inputs.get("expression"), hops + 1, memo=memo)
        result = math_expression(expr, values)
        computed = math_expression_output(result, ref[1]) if result is not None else None
        memo[ref] = computed
        return computed
    if ref[1] != 0:
        return None
    resolved = _scalar_at(graph, _forwarded_input(graph, node, memo), hops + 1, memo=memo)
    memo[ref] = resolved
    return resolved


def _int_at(
    graph: Mapping[str, dict[str, Any]],
    value: object,
    memo: dict[tuple[str, int], _Scalar | None],
) -> int | None:
    resolved = _scalar_at(graph, value, memo=memo)
    if isinstance(resolved, bool):
        return None
    if isinstance(resolved, int):
        return resolved
    if isinstance(resolved, float) and resolved.is_integer():
        return int(resolved)
    return None


def _float_at(
    graph: Mapping[str, dict[str, Any]],
    value: object,
    memo: dict[tuple[str, int], _Scalar | None],
) -> float | None:
    resolved = _scalar_at(graph, value, memo=memo)
    if isinstance(resolved, bool) or not isinstance(resolved, int | float):
        return None
    return float(resolved)


def _output_nodes(graph: Mapping[str, dict[str, Any]]) -> set[str]:
    outputs: set[str] = set()
    for node_id, node in graph.items():
        class_type = _node_class(node)
        lowered = class_type.lower()
        if class_type in OUTPUT_CLASSES or lowered in _EXTRA_OUTPUT_CLASSES:
            outputs.add(node_id)
            continue
        if any(marker in lowered for marker in _SAVE_CLASS_MARKERS) and (
            _MEDIA_INPUTS & node_inputs(node).keys()
        ):
            outputs.add(node_id)
    return outputs


def _live_nodes(
    graph: Mapping[str, dict[str, Any]],
    roots: set[str],
    memo: dict[tuple[str, int], _Scalar | None],
) -> set[str]:
    """Nodes reachable from ``roots`` without traversing a switch's unselected side."""
    live = {root for root in roots if root in graph}
    queue = list(live)
    while queue:
        node = graph.get(queue.pop())
        if node is None:
            continue
        skipped = _skipped_inputs(graph, node, memo)
        for key, value in node_inputs(node).items():
            if key in skipped:
                continue
            ref = _link_ref(value)
            if ref is None or ref[0] in live or ref[0] not in graph:
                continue
            live.add(ref[0])
            queue.append(ref[0])
    return live


def is_sampling_node(node: object) -> bool:
    """Whether ``node`` executes diffusion sampling steps."""
    if not isinstance(node, dict):
        return False
    lowered = _node_class(node).lower()
    keys = node_inputs(node).keys()
    return (
        "latent_image" in keys
        or {"sampler", "sigmas"} <= keys
        or {"steps", "sampler_name"} <= keys
        or lowered.endswith("sampler")
        or "ultimatesdupscale" in lowered
        or ("detailer" in lowered and bool(_DETAILER_INPUT_HINTS & keys))
    )


def _sigmas_steps(
    graph: Mapping[str, dict[str, Any]],
    value: object,
    memo: dict[tuple[str, int], _Scalar | None],
    hops: int = 0,
) -> tuple[int | None, tuple[str, int] | None]:
    ref = _link_ref(value)
    if ref is None or hops >= _MAX_VALUE_HOPS:
        return None, None
    src_id, slot = ref
    node = graph.get(src_id)
    if node is None:
        return None, None
    class_type = _node_class(node)
    inputs = node_inputs(node)

    passes = _switch_passes(graph, node, memo)
    if len(passes) == 1:
        return _sigmas_steps(graph, inputs.get(passes[0]), memo, hops + 1)
    if class_type in _ROUTE_CLASSES:
        forwarded = _forwarded_input(graph, node, memo)
        return _sigmas_steps(graph, forwarded, memo, hops + 1)
    if class_type in _PASSTHROUGH_SIGMA_CLASSES:
        return _sigmas_steps(graph, inputs.get("sigmas"), memo, hops + 1)

    if class_type == "SplitSigmas":
        upstream, _ = _sigmas_steps(graph, inputs.get("sigmas"), memo, hops + 1)
        split = _int_at(graph, inputs.get("step"), memo)
        if upstream is None or split is None:
            return None, None
        clamped = max(0, min(upstream, split))
        if slot == 0:
            return clamped, None
        if slot == 1:
            return upstream - clamped, None
        return None, None

    if class_type == "SplitSigmasDenoise":
        upstream, _ = _sigmas_steps(graph, inputs.get("sigmas"), memo, hops + 1)
        denoise = _float_at(graph, inputs.get("denoise"), memo)
        if upstream is None or denoise is None:
            return None, None
        ratio = max(0.0, min(1.0, denoise))
        low = max(0, min(upstream, round(upstream * ratio)))
        high = upstream - low
        group = (src_id, upstream)
        if slot == 0:
            return high, group
        if slot == 1:
            return low, group
        return None, None

    if "steps" in inputs:
        steps = _int_at(graph, inputs.get("steps"), memo)
        if steps is None:
            return None, None
        if steps <= 0:
            return 0, None
        if "denoise" in inputs:
            denoise = _float_at(graph, inputs.get("denoise"), memo)
            if denoise is not None and denoise <= 0:
                return 0, None
        return steps, None

    return None, None


def _resolve_sampler_steps(
    graph: Mapping[str, dict[str, Any]],
    node_id: str,
    memo: dict[tuple[str, int], _Scalar | None],
) -> tuple[int | None, int, tuple[str, int] | None]:
    node = graph[node_id]
    inputs = node_inputs(node)
    if "sigmas" in inputs and _link_ref(inputs["sigmas"]) is not None:
        steps, split_group = _sigmas_steps(graph, inputs["sigmas"], memo)
        return steps, 1, split_group

    if "steps" in inputs:
        steps = _int_at(graph, inputs.get("steps"), memo)
        if steps is None:
            return None, 1, None
        if steps <= 0:
            return 0, 1, None
        if "denoise" in inputs:
            denoise = _float_at(graph, inputs.get("denoise"), memo)
            if denoise is not None and denoise <= 0:
                return 0, 1, None
        if "start_at_step" in inputs or "end_at_step" in inputs:
            start = (
                _int_at(graph, inputs.get("start_at_step"), memo)
                if "start_at_step" in inputs
                else 0
            )
            end = (
                _int_at(graph, inputs.get("end_at_step"), memo)
                if "end_at_step" in inputs
                else steps
            )
            if start is None or end is None:
                return None, 1, None
            effective = max(0, min(steps, end) - max(0, start))
            return effective, 1, None
        if "detailer" in _node_class(node).lower() and "cycle" in inputs:
            cycle = _int_at(graph, inputs.get("cycle"), memo)
            runs = cycle if cycle is not None and cycle > 0 else 1
            return steps, runs, None
        return steps, 1, None

    return None, 1, None


def _nearest_samplers(
    graph: Mapping[str, dict[str, Any]],
    start: str,
    samplers: set[str],
    live: set[str],
    memo: dict[tuple[str, int], _Scalar | None],
) -> set[str]:
    found: set[str] = set()
    seen = {start}
    queue = [start]
    while queue:
        node = graph.get(queue.pop())
        if node is None:
            continue
        skipped = _skipped_inputs(graph, node, memo)
        for key, value in node_inputs(node).items():
            if key in skipped:
                continue
            ref = _link_ref(value)
            if ref is None or ref[0] in seen or ref[0] not in live:
                continue
            seen.add(ref[0])
            if ref[0] in samplers:
                found.add(ref[0])
            else:
                queue.append(ref[0])
    return found


def _earliest_first(ids: list[str], reads: dict[str, set[str]]) -> list[str]:
    ordered: list[str] = []
    while len(ordered) < len(ids):
        placed = set(ordered)
        waiting = [node_id for node_id in ids if node_id not in placed]
        ordered.append(
            next((node_id for node_id in waiting if reads[node_id] <= placed), waiting[0])
        )
    return ordered


def sampling_plan(prompt: Mapping[str, Any], *, output_node: str | None = None) -> SamplingPlan:
    """Analyze a built ComfyUI API prompt to plan its live sampling passes."""
    graph: dict[str, dict[str, Any]] = {
        str(node_id): node
        for node_id, node in prompt.items()
        if isinstance(node, dict) and isinstance(node.get("class_type"), str)
    }
    prompt_nodes = frozenset(graph)
    if not graph:
        return SamplingPlan(passes=(), prompt_nodes=prompt_nodes)

    roots = _output_nodes(graph)
    if output_node is not None and output_node in graph:
        roots.add(output_node)
    if not roots:
        roots = set(graph)

    memo: dict[tuple[str, int], _Scalar | None] = {}
    live = _live_nodes(graph, roots, memo)
    sampler_ids = [
        node_id for node_id in graph if node_id in live and is_sampling_node(graph[node_id])
    ]
    if not sampler_ids:
        return SamplingPlan(passes=(), prompt_nodes=prompt_nodes)

    sampler_set = set(sampler_ids)
    reads = {
        node_id: _nearest_samplers(graph, node_id, sampler_set, live, memo)
        for node_id in sampler_ids
    }
    ordered = _earliest_first(sampler_ids, reads)

    passes: list[SamplingPass] = []
    for node_id in ordered:
        expected_steps, runs, split_group = _resolve_sampler_steps(graph, node_id, memo)
        if expected_steps == 0:
            continue
        passes.append(
            SamplingPass(
                node_id=node_id,
                expected_steps=expected_steps,
                runs=runs,
                split_group=split_group,
            )
        )
    return SamplingPlan(passes=tuple(passes), prompt_nodes=prompt_nodes)
