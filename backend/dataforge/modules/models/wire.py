from typing import Literal

from pydantic import Field

from dataforge.platform.wire import _FiniteModel

#: From tensor names; adapters by factoring (LoRA, LoKr, LoHa); checkpoints bundle a VAE.
type ModelKind = Literal[
    "checkpoint",
    "diffusion",
    "lora",
    "lokr",
    "loha",
    "controlnet",
    "embedding",
    "text_encoder",
    "vision_encoder",
    "vae",
    "upscaler",
]


class ModelInfoResponse(_FiniteModel):
    """What a safetensors header says, read without loading the weights."""

    path: str
    #: The header's ``__metadata__`` as written; values that are not strings are dropped.
    metadata: dict[str, str] = Field(default_factory=dict)
    tensor_count: int
    parameter_count: int
    #: How the weights are stored, such as ``BF16``, ``FP8 scaled`` or ``INT8 ConvRot``.
    precision: str | None = None
    architecture: str | None = None
    title: str | None = None
    #: ``None`` when the tensor names match no known layout.
    kind: ModelKind | None = None
    #: The most common low-rank width; ``None`` for full weights and a LoKr without a low-rank half.
    rank: int | None = None
    #: The most common LoKr Kronecker factor.
    factor: int | None = None
    alpha: float | None = None
    step: int | None = None
    epoch: int | None = None
    trigger_words: list[str] = Field(default_factory=list)
    software: str | None = None
