from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from dataforge.modules.generation.constants import (
    DEFAULT_COMFY_GENERATE_COUNT,
    LORA_STRENGTH_LIMIT,
    MAX_COMFY_GENERATE_COUNT,
    MAX_COMFY_GENERATE_PREFIX_LENGTH,
    MAX_SHOWCASE_ITEM_LORAS,
    MAX_SHOWCASE_ITEMS,
    MAX_SHOWCASE_LABEL_LENGTH,
    MAX_SHOWCASE_SET_NAME_LENGTH,
    MAX_SHOWCASE_SUBJECT_LORAS,
)
from dataforge.platform.wire import (
    ComfyInputKind,
    ComfyInputValue,
    ComfyMediaKind,
    ComfySourceKind,
    _FiniteModel,
)

#: Which sampler input a workflow's text reached; anything not named negative counts as positive.
type ComfyPromptRole = Literal["positive", "negative"]

#: Whether a sampling pass ran, a switch routed around it, or it is bypassed in the editor.
#: ``disabled`` is a map box whose own on/off input is off, such as a Spectrum node's.
type ComfyPassStatus = Literal["ran", "switched_off", "bypassed", "disabled"]

type ComfyMapNodeKind = Literal[
    "pass", "model", "loras", "spectrum", "clip", "vae", "prompt", "input", "output"
]

#: A property of the file that tells same-named outputs apart.
type ComfyMatchProperty = Literal["size", "aspect_ratio", "length"]

#: Whether Run ComfyUI workflow edits the scope's files or makes new ones.
type ComfyRunMode = Literal["edit", "generate"]


class ComfyPresetSettings(_FiniteModel):
    """What the dialog remembers for one workflow preset."""

    #: Empty runs the preset's own seeds.
    seed: int | None = None
    #: Named ``prompt_text`` because ``prompt`` is the whole graph elsewhere.
    prompt_text: str = ""
    #: By custom input name; a name left out runs with the value the preset was saved with.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)


class ComfyEditJobSettings(ComfyPresetSettings):
    """What a preset that edits files runs with; a workflow step keeps exactly these."""

    #: A stem, not a Literal: unknown names are the job's own 400.
    preset: str = ""
    #: Off by default so a re-run picks up where the last stopped.
    overwrite_candidates: bool = False


class ComfyGenerateOutputSettings(BaseModel):
    """Remembered per folder: how many runs, and what the files they write are called."""

    count: int = Field(DEFAULT_COMFY_GENERATE_COUNT, ge=1, le=MAX_COMFY_GENERATE_COUNT)
    #: Empty names the files after the preset.
    name_prefix: str = Field("", max_length=MAX_COMFY_GENERATE_PREFIX_LENGTH)
    #: Off by default: a generation prompt is rarely the caption a dataset wants.
    caption_from_prompt: bool = False


class ComfyRunJobSettings(ComfyEditJobSettings, ComfyGenerateOutputSettings):
    """Editing runs the scope's files into candidates; generating makes new files and ignores
    the scope. Only a preset with a source loader can edit, and it can generate too."""

    #: None lets the preset decide: a source loader edits, none generates.
    mode: ComfyRunMode | None = None
    #: Absolute paths by reference name; a name left out runs without its loader. A workflow step
    #: has none, as it is not tied to a folder to choose them from.
    references: dict[str, str] = Field(default_factory=dict)


class ComfyEmbeddedSource(BaseModel):
    """The workflow a media file carries, cut down to one of its outputs."""

    path: str = Field(description="Absolute path to the image or video file")
    node_id: str = Field(description="The output node the workflow is trimmed to")


class ComfyRunPresetSettings(ComfyPresetSettings):
    """What Run ComfyUI workflow remembers for one preset."""

    mode: ComfyRunMode | None = None
    #: The start file of its last generation; the dialog drops one not in the open folder, as it
    #: does the references.
    start_path: str | None = None
    references: dict[str, str] = Field(default_factory=dict)


class ComfyRunRunSettings(ComfyRunJobSettings):
    """Run ComfyUI workflow settings without ``paths``, for the generic operations contract."""

    source: ComfyEmbeddedSource | None = None
    start_path: str | None = None


class ComfyRunSettingsResponse(ComfyGenerateOutputSettings):
    """Prompt, seed and inputs per preset; the rest per folder."""

    #: The preset of the most recent run, in any folder.
    preset: str = ""
    overwrite_candidates: bool = False
    by_preset: dict[str, ComfyRunPresetSettings] = Field(default_factory=dict)


class ComfyPresetInput(BaseModel):
    """A node titled ``DataForge <name>`` beyond the fixed roles, editable in the dialog."""

    name: str
    kind: ComfyInputKind
    #: What the preset was saved with, shown as the placeholder.
    default: ComfyInputValue


class ComfyPresetReference(BaseModel):
    """A loader titled ``DataForge <name>``, which takes one file of its own beside the source."""

    name: str
    kind: ComfyMediaKind
    #: What the model's prompt calls it, as in ``<Picture 1>``; null where it has no such tags.
    tag: str | None = None


class ComfyEmbeddedGeneration(BaseModel):
    """What an embedded output takes when Run ComfyUI workflow generates with it."""

    accepts_prompt: bool
    accepts_seed: bool
    inputs: list[ComfyPresetInput] = Field(default_factory=list)
    #: The text its prompt node was saved with, for the dialog to start from.
    prompt_text: str | None = None
    #: What its source loader takes, from a start file; null when it loads none.
    source_kind: ComfySourceKind | None = None
    references: list[ComfyPresetReference] = Field(default_factory=list)


class ComfyPresetSummary(BaseModel):
    name: str
    modified_at: str | None = None
    #: Null when the preset could not be parsed, so the dialog leaves both fields enabled.
    accepts_prompt: bool | None = None
    accepts_seed: bool | None = None
    #: Empty for an unparseable preset too; queueing it names the fix.
    inputs: list[ComfyPresetInput] = Field(default_factory=list)
    #: True without a source loader: it makes new files instead. Null when unparseable.
    generates: bool | None = None
    #: Whether a showcase can chain LoRAs after its model; null when unparseable.
    accepts_loras: bool | None = None
    #: What its source loader takes; null for a generation preset.
    source_kind: ComfySourceKind | None = None
    #: A generation seeds its seed node, else every sampler, for source presets too.
    accepts_generation_seed: bool | None = None
    #: What an edit runs with an empty seed, shown as its placeholder; null when unknown.
    saved_seed: int | None = None
    #: Images first, then videos and audio, each in name order.
    references: list[ComfyPresetReference] = Field(default_factory=list)


class ComfyLogsResponse(BaseModel):
    """ComfyUI's recent console output; a stopped or too-old ComfyUI is not an error here."""

    lines: list[str] = Field(default_factory=list)
    available: bool = False


class ComfyPresetTextResponse(BaseModel):
    name: str
    #: Not named ``json``: that shadows pydantic's BaseModel.
    content: str = Field(description="The preset exactly as exported from ComfyUI.")


class ComfyPresetsResponse(BaseModel):
    presets: list[ComfyPresetSummary] = Field(default_factory=list)
    #: A job may still queue while this is False.
    available: bool = False
    #: Sent even when available so the dialog can name the origin that was probed.
    base_url: str = ""


type LoraStrength = Annotated[
    float, Field(ge=-LORA_STRENGTH_LIMIT, le=LORA_STRENGTH_LIMIT, allow_inf_nan=False)
]


class ComfyShowcaseLora(_FiniteModel):
    """One LoRA in an item's own stack, beside the one being showcased."""

    #: Exactly as ComfyUI lists it, subfolder and separator included.
    name: str = Field(min_length=1)
    strength: LoraStrength = 1.0
    enabled: bool = True


class ComfyShowcaseItem(_FiniteModel):
    label: str = Field("", max_length=MAX_SHOWCASE_LABEL_LENGTH)
    #: Off keeps the item in the set without rendering it.
    enabled: bool = True
    #: Empty runs the prompt the preset was saved with.
    prompt_text: str = ""
    #: Of the LoRA being showcased; every compared LoRA runs at this strength.
    subject_strength: LoraStrength = 1.0
    loras: list[ComfyShowcaseLora] = Field(default_factory=list, max_length=MAX_SHOWCASE_ITEM_LORAS)
    #: None draws one random seed for the item, reused for every LoRA compared.
    seed: int | None = Field(None, ge=0)
    #: By custom input name; a missing name runs the value the preset was saved with.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: Absolute path of the start file; none runs the preset without its source loader.
    source_path: str | None = None


class ComfyShowcaseContent(BaseModel):
    """What a saved set holds: everything but the LoRA it showcases."""

    #: A stem, not a Literal: unknown names are the job's own 400.
    preset: str = ""
    items: list[ComfyShowcaseItem] = Field(default_factory=list, max_length=MAX_SHOWCASE_ITEMS)


class ComfyShowcaseJobSettings(ComfyShowcaseContent):
    """Remembered per folder, seeds included: a showcase is meant to be repeatable."""

    #: The LoRAs showcased, as ComfyUI lists them; more than one compares them.
    subject_loras: list[str] = Field(default_factory=list, max_length=MAX_SHOWCASE_SUBJECT_LORAS)
    #: Empty names the files after the preset.
    name_prefix: str = Field("", max_length=MAX_COMFY_GENERATE_PREFIX_LENGTH)
    caption_from_prompt: bool = False
    #: Lays the finished results out on one labelled grid.
    make_sheet: bool = False


class ComfyShowcaseSet(ComfyShowcaseContent):
    """Names are unique ignoring case."""

    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=MAX_SHOWCASE_SET_NAME_LENGTH
        ),
    ]


class ComfyShowcaseSetsResponse(BaseModel):
    #: Sorted by name, ignoring case.
    sets: list[ComfyShowcaseSet] = Field(default_factory=list)


class ComfyLora(BaseModel):
    #: Exactly as ComfyUI lists it.
    name: str
    #: The file name without folder or extension.
    stem: str
    #: The training run a numbered save belongs to; the stem otherwise.
    run: str
    #: Set for AI-Toolkit's numbered saves, ``<run>_<9 digits>``.
    step: int | None = None


class ComfyLorasResponse(BaseModel):
    loras: list[ComfyLora] = Field(default_factory=list)
    available: bool = False
    #: Why the list is empty although ComfyUI answered.
    error: str | None = None


class PngWorkflowResponse(BaseModel):
    has_workflow: bool


class ComfyPromptText(BaseModel):
    role: ComfyPromptRole
    text: str
    node_id: str
    node_title: str | None = None
    input_name: str


class ComfyParameter(BaseModel):
    label: str
    value: str


class ComfySamplingStage(BaseModel):
    """One sampling pass on the way to an output, with the settings only it reads."""

    node_id: str
    label: str
    #: The innermost subgraph the pass sits in.
    group: str | None = None
    status: ComfyPassStatus = "ran"
    parameters: list[ComfyParameter] = Field(default_factory=list)
    loras: list[str] = Field(default_factory=list)


class ComfySharedSettings(BaseModel):
    """Settings several sampling passes read, such as the model two passes sample with."""

    #: Node ids of the passes that read them, earliest first.
    passes: list[str]
    parameters: list[ComfyParameter] = Field(default_factory=list)
    loras: list[str] = Field(default_factory=list)


class ComfyMapNode(BaseModel):
    """One box of an output's map: a pass, or a model, LoRAs, VAE, input or prompt feeding one."""

    id: str
    kind: ComfyMapNodeKind
    label: str
    #: The full text behind a short label: a prompt, a model, CLIP or VAE file or LoRA names.
    detail: list[str] = Field(default_factory=list)
    status: ComfyPassStatus = "ran"
    #: Map nodes this one hands its result to directly.
    feeds: list[str] = Field(default_factory=list)
    #: Set on a prompt box only.
    role: ComfyPromptRole | None = None
    #: Set on an input or output box: what kind of media it is.
    media: ComfyMediaKind | None = None
    #: Set on the input box of a reference loader: its name, such as Image 1.
    reference: str | None = None
    #: The settings its tooltip lists, such as a Spectrum node's.
    settings: list[ComfyParameter] = Field(default_factory=list)


class ComfyOutputBranch(BaseModel):
    """One possible workflow output, named by the subgraph that fed it."""

    node_id: str
    class_type: str
    label: str
    filename_prefix: str | None = None
    filename: str | None = None
    is_preview: bool = False
    matches_filename: bool = False
    #: What about the file rules out an output whose filename matches.
    mismatches: list[ComfyMatchProperty] = Field(default_factory=list)
    prompts: list[ComfyPromptText] = Field(default_factory=list)
    #: With ``stages``, only the settings read after sampling; otherwise every setting.
    parameters: list[ComfyParameter] = Field(default_factory=list)
    loras: list[str] = Field(default_factory=list)
    #: Sampling passes, earliest first; empty when the output has one pass and it ran.
    stages: list[ComfySamplingStage] = Field(default_factory=list)
    #: Settings several passes read, one entry per set of passes; empty without ``stages``.
    shared: list[ComfySharedSettings] = Field(default_factory=list)
    #: The passes and what feeds them, earliest first; empty when nothing samples.
    map: list[ComfyMapNode] = Field(default_factory=list)
    #: Set when the output can run as a generation; always null on a preset's map.
    generation: ComfyEmbeddedGeneration | None = None


class ComfyWorkflowMapRequest(_FiniteModel):
    """A preset, or a file's own workflow, to draw as it would run with ``inputs``."""

    #: A stem, ignored when ``source`` is given.
    preset: str = ""
    source: ComfyEmbeddedSource | None = None
    #: By custom input name, as a job takes them; a value that does not fit is drawn as saved.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: Draws a source loader as a generation's start file; a file's own workflow always is.
    mode: ComfyRunMode | None = None
    #: Empty draws the saved prompt.
    prompt_text: str = ""
    #: None draws the saved seeds; a generation's random seed is unknown until it runs.
    seed: int | None = None
    #: Names the start file on its loader's box.
    start_path: str | None = None
    #: Paths by reference name; a reference without one is not drawn, as it would not run.
    references: dict[str, str] = Field(default_factory=dict)


class ComfyPresetMapResponse(BaseModel):
    """A preset's output as the workflow map draws it, before anything runs."""

    name: str
    #: Null when the preset cannot be parsed; ``error`` then says why.
    branch: ComfyOutputBranch | None = None
    error: str | None = None


class ComfyWorkflowPromptsResponse(BaseModel):
    """``matched_node_id`` identifies a unique filename match, not confirmed provenance."""

    has_workflow: bool
    branches: list[ComfyOutputBranch] = Field(default_factory=list)
    matched_node_id: str | None = None
    orphan_prompts: list[ComfyPromptText] = Field(default_factory=list)
    #: Whether ``/comfy-workflow/editor`` has a workflow ComfyUI would load from a paste.
    has_editor_workflow: bool = False
    #: Set when several outputs match the filename: what left only ``matched_node_id``.
    matched_by: list[ComfyMatchProperty] = Field(default_factory=list)


class ComfyEditorWorkflowResponse(BaseModel):
    """The editor-format workflow trimmed to one output, JSON text ready for the clipboard."""

    workflow: str


class ComfyCandidateSidecar(_FiniteModel):
    source_name: str
    preset: str
    #: ComfyUI's queue id, not the text below.
    prompt_id: str | None = None
    seed: int | None = None
    prompt_text: str | None = None
    #: Only the custom inputs this run overrode.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: Written at job time, the one moment both images are already decoded.
    difference_percent: float | None = None
    #: Both sides, so review can show 24 -> 48 rather than a bare number.
    frame_rate: float | None = None
    source_frame_rate: float | None = None
    frame_count: int | None = None
    source_frame_count: int | None = None
    duration_seconds: float | None = None
    source_duration_seconds: float | None = None
    #: True only when both lengths are known and disagree; an unmeasured clip never flags.
    length_mismatch: bool = False
    #: True only when the source carried an audio track and the candidate does not.
    dropped_audio: bool = False
    created_at: str


class ComfyCandidateStateResponse(_FiniteModel):
    path: str
    candidate_path: str | None = None
    has_candidate: bool = False
    preset: str | None = None
    prompt_id: str | None = None
    seed: int | None = None
    #: Null when neither the record nor a fresh read could produce one.
    difference_percent: float | None = None
    #: Both sides, so review can show 24 -> 48 rather than a bare number.
    frame_rate: float | None = None
    source_frame_rate: float | None = None
    frame_count: int | None = None
    source_frame_count: int | None = None
    duration_seconds: float | None = None
    source_duration_seconds: float | None = None
    #: True only when both lengths are known and disagree; an unmeasured clip never flags.
    length_mismatch: bool = False
    #: True only when the source carried an audio track and the candidate does not.
    dropped_audio: bool = False
    created_at: str | None = None


class ComfyCandidateResponse(_FiniteModel):
    path: str
    accepted: bool
    size: int
    modified_at: str
    width: int | None = None
    height: int | None = None
    duration: float | None = None


class ComfyCandidateBatchRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)
    keep_metadata: bool = Field(
        default=False,
        description="Accept only: give each file its original's metadata instead of ComfyUI's.",
    )


class ComfyCandidateFailure(BaseModel):
    path: str
    detail: str


class ComfyCandidateBatchResponse(BaseModel):
    """Never all-or-nothing: a locked file must not fail the rest of the batch."""

    settled: list[str] = Field(default_factory=list)
    #: No candidate is not an error.
    skipped: list[str] = Field(default_factory=list)
    failed: list[ComfyCandidateFailure] = Field(default_factory=list)


class ComfyPresetsEvent(BaseModel):
    """The presets folder changed; the client reads the list again."""

    type: Literal["comfy_presets"] = "comfy_presets"
