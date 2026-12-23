import { useCallback, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchWatermarkImageInfo } from "@/features/automation/api/jobs";
import { VISION_MODEL_QUERY_KEY, fetchVisionLlmInfo } from "@/features/automation/api/visionLlm";
import { JobFormSwitch } from "@/features/automation/components/jobSheet/JobFormSwitch";
import { JobList } from "@/features/automation/components/jobSheet/JobList";
import { comfyPresetsQueryOptions } from "@/features/automation/lib/automationQueries";
import { parseInput } from "@/features/automation/lib/comfyInputs";
import {
  JOB_SHEET_META,
  createInitialJobDrafts,
  validateJobDraft,
  type JobDraftMap,
} from "@/features/automation/lib/jobSheetRegistry";
import { emptyAutomationSettings } from "@/features/automation/preferences/automationPreferences";
import type { BulkScopeKind } from "@/features/automation/lib/bulkScope";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import {
  deleteWorkflow,
  saveWorkflow,
  WORKFLOWS_QUERY_KEY,
} from "@/features/workflows/api/workflows";
import { stepSummary } from "@/features/workflows/lib/stepSummary";
import {
  WORKFLOW_STEP_GROUPS,
  addStepBlock,
  emptyStep,
  moveStep,
  sameWorkflow,
  stepDialogSettings,
  stepFromBody,
  workflowStepsProblem,
  type WorkflowJobType,
} from "@/features/workflows/lib/workflowSteps";
import { formatApiError } from "@/shared/api/http";
import { MAX_WORKFLOW_NAME_LENGTH } from "@/shared/constants";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { iconPlay, iconPlus, iconWorkflow, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type {
  ComfyInputValue,
  ComfyPresetSummary,
  JobType,
  Workflow,
  WorkflowsResponse,
  WorkflowStep,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { Field, TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

/** What the workflow editor reads from the open folder when previewing or configuring steps. */
export interface WorkflowStepDialogContext {
  folderPath: string;
  folderLabel: string;
  itemCount: number;
  folderItemCount: number;
  scopeKind: BulkScopeKind;
  getJobPaths?: () => string[] | undefined;
  comfyEditPresetsAvailable: boolean;
}

interface WorkflowEditorDialogProps {
  workflows: readonly Workflow[];
  /** The workflow to open on; null starts a new one. */
  initialName: string | null;
  stepDialogs: WorkflowStepDialogContext;
  /** Closes the editor and asks to run the saved workflow on the current scope. */
  onRun?: (name: string) => void;
  onClose: () => void;
}

const NEW_WORKFLOW: Workflow = { name: "", steps: [] };
const EMPTY_LORAS = { options: [], loading: false, note: null, refresh: () => {} };

const ALLOWED_STEP_TYPES: ReadonlySet<JobType> = new Set(
  WORKFLOW_STEP_GROUPS.flatMap((group) => group.types),
);

function defaultStepFor(
  type: WorkflowJobType,
  editPresets: readonly ComfyPresetSummary[],
): WorkflowStep {
  const defaults = emptyAutomationSettings("");
  switch (type) {
    case "auto_caption":
      return stepFromBody(type, defaults.auto_caption);
    case "set_captions":
      return stepFromBody(type, { ...defaults.set_captions, overwrite: false });
    case "replace_captions":
      return stepFromBody(type, { ...defaults.replace_captions, backup: true });
    case "edit_captions":
      return stepFromBody(type, { ...defaults.edit_captions, backup: true });
    case "verify_captions":
      return stepFromBody(type, defaults.verify_captions);
    case "find_duplicates":
      return stepFromBody(type, defaults.find_duplicates);
    case "check_quality":
      return stepFromBody(type, defaults.check_quality);
    case "auto_adjust":
      return stepFromBody(type, { replace_adjustments: false, reset_adjustments: false });
    case "resize":
      return stepFromBody(type, { ...defaults.resize, frame_rate: null, reset_size: false });
    case "trim_video":
      return stepFromBody(type, { ...defaults.trim_video, reset_trim: false });
    case "split_video":
      return stepFromBody(type, { ...defaults.split_video, frame_rate: null });
    case "watermark":
      return stepFromBody(type, defaults.watermark);
    case "batch_rename":
      return stepFromBody(type, defaults.batch_rename);
    case "comfy_run":
      return stepFromBody(type, {
        preset: editPresets[0]?.name ?? "",
        seed: null,
        prompt_text: "",
        inputs: {},
        overwrite_candidates: false,
      });
    default:
      return emptyStep(type);
  }
}

function stepSettingsFromDraft(
  type: WorkflowJobType,
  drafts: JobDraftMap,
  selectedPreset: ComfyPresetSummary | null,
): unknown {
  switch (type) {
    case "comfy_run": {
      const v = drafts.comfy_run;
      const parsedInputs: Record<string, ComfyInputValue> = {};
      if (selectedPreset) {
        for (const input of selectedPreset.inputs) {
          const parsed = parseInput(input, v.inputs[input.name] ?? "");
          if (parsed !== null && parsed !== undefined) parsedInputs[input.name] = parsed;
        }
      }
      const parsedSeed =
        v.seed.trim() && /^\d+$/.test(v.seed.trim()) ? Number(v.seed.trim()) : null;
      return {
        preset: v.preset,
        seed: parsedSeed,
        prompt_text: v.prompt_text,
        inputs: parsedInputs,
        overwrite_candidates: v.overwrite_candidates,
      };
    }
    case "auto_adjust": {
      const v = drafts.auto_adjust;
      return {
        replace_adjustments: !v.reset_adjustments && v.replace_adjustments,
        reset_adjustments: v.reset_adjustments,
      };
    }
    case "strip_metadata":
    case "check_caption_rules":
    case "backup_captions":
    case "restore_captions":
      return {};
    default:
      return drafts[type];
  }
}

export function WorkflowEditorDialog({
  workflows,
  initialName,
  stepDialogs,
  onRun,
  onClose,
}: WorkflowEditorDialogProps) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const statusId = useId();

  const opening = initialName
    ? (workflows.find((workflow) => workflow.name === initialName) ?? null)
    : null;

  const [savedName, setSavedName] = useState<string | null>(opening?.name ?? null);
  const [baseline, setBaseline] = useState<Workflow>(opening ?? NEW_WORKFLOW);
  const [draft, setDraft] = useState<Workflow>(opening ?? NEW_WORKFLOW);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [addingStep, setAddingStep] = useState((opening?.steps.length ?? 0) === 0);
  const [filter, setFilter] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const clampedIndex = Math.min(selectedIndex, Math.max(0, draft.steps.length - 1));
  const activeStep = !addingStep ? (draft.steps[clampedIndex] ?? null) : null;

  const needsVision =
    activeStep?.job_type === "auto_caption" ||
    activeStep?.job_type === "edit_captions" ||
    activeStep?.job_type === "verify_captions";
  const needsComfy = activeStep?.job_type === "comfy_run" || addingStep;
  const needsWatermark = activeStep?.job_type === "watermark";

  const visionQuery = useQuery({
    queryKey: VISION_MODEL_QUERY_KEY,
    queryFn: fetchVisionLlmInfo,
    enabled: needsVision,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const presetsQuery = useQuery({
    ...comfyPresetsQueryOptions(),
    enabled: needsComfy,
  });
  const editPresets = useMemo(
    () => (presetsQuery.data?.presets ?? []).filter((preset) => preset.generates !== true),
    [presetsQuery.data],
  );

  const watermarkInfoQuery = useQuery({
    queryKey: ["watermark-image-info"],
    queryFn: ({ signal }) => fetchWatermarkImageInfo(signal),
    enabled: needsWatermark,
  });

  const store = (response: WorkflowsResponse) =>
    queryClient.setQueryData(WORKFLOWS_QUERY_KEY, response);

  const save = useMutation({
    mutationFn: () => saveWorkflow(draft, savedName),
    onSuccess: (response) => {
      store(response);
      const key = draft.name.trim().toLowerCase();
      const settled = response.workflows.find((saved) => saved.name.toLowerCase() === key) ?? draft;
      setSavedName(settled.name);
      setBaseline(settled);
      setDraft(settled);
    },
  });

  const remove = useMutation({
    mutationFn: (name: string) => deleteWorkflow(name),
    onSuccess: store,
  });

  const stepDrafts = useMemo<JobDraftMap>(() => {
    const base = emptyAutomationSettings(stepDialogs.folderPath);
    if (!activeStep) return createInitialJobDrafts(base);
    return createInitialJobDrafts(base, undefined, {
      jobType: activeStep.job_type,
      initialSettings: stepDialogSettings(activeStep),
    });
  }, [activeStep, stepDialogs.folderPath]);

  const selectedComfyPreset = useMemo(() => {
    if (activeStep?.job_type !== "comfy_run") return null;
    return editPresets.find((preset) => preset.name === stepDrafts.comfy_run.preset) ?? null;
  }, [activeStep, editPresets, stepDrafts.comfy_run.preset]);

  const dirty = !sameWorkflow(draft, baseline);
  const trimmedName = draft.name.trim();
  const nameTaken = workflows.some(
    (workflow) =>
      workflow.name.toLowerCase() === trimmedName.toLowerCase() &&
      workflow.name.toLowerCase() !== savedName?.toLowerCase(),
  );

  const activeStepProblem = useMemo(() => {
    if (!activeStep) return null;
    return validateJobDraft(activeStep.job_type, stepDrafts, {
      folderName: stepDialogs.folderLabel,
      syspromptReady: true,
      rulesReady: true,
      hasCaptionBackup: true,
      visionReady: true,
      visionUnreachable: false,
      comfyReady: true,
      comfyPreset: selectedComfyPreset,
      comfyEmbedded: false,
      comfyGenerating: false,
      comfyPresetMissing: false,
      watermarkImageReady: Boolean(watermarkInfoQuery.data?.available),
      editingStep: true,
    });
  }, [
    activeStep,
    selectedComfyPreset,
    stepDialogs.folderLabel,
    stepDrafts,
    watermarkInfoQuery.data?.available,
  ]);

  const problem = !trimmedName
    ? "Name the workflow to save it"
    : nameTaken
      ? `A workflow named "${trimmedName}" already exists`
      : (workflowStepsProblem(draft.steps) ?? activeStepProblem);

  const busy = save.isPending || remove.isPending;
  const canSave = dirty && problem === null && !busy;
  const failure = save.error ?? remove.error;
  const addBlock = addStepBlock(draft.steps);

  const setSteps = useCallback(
    (update: (steps: WorkflowStep[]) => WorkflowStep[]) =>
      setDraft((current) => ({ ...current, steps: update(current.steps) })),
    [],
  );

  const { reset: resetSave } = save;
  const handlePatchStepDraft = useCallback(
    <K extends JobType>(jobType: K, patch: Partial<JobDraftMap[K]>) => {
      if (!activeStep || activeStep.job_type !== jobType) return;
      resetSave();
      const nextDrafts: JobDraftMap = {
        ...stepDrafts,
        [jobType]: { ...stepDrafts[jobType], ...patch },
      };
      const nextPreset =
        jobType === "comfy_run"
          ? (editPresets.find((preset) => preset.name === nextDrafts.comfy_run.preset) ?? null)
          : null;
      const body = stepSettingsFromDraft(activeStep.job_type, nextDrafts, nextPreset);
      setSteps((steps) =>
        steps.map((step, index) =>
          index === clampedIndex
            ? stepFromBody(activeStep.job_type, body, step.on_failed_files)
            : step,
        ),
      );
    },
    [activeStep, clampedIndex, editPresets, resetSave, setSteps, stepDrafts],
  );

  const discard = useDiscardChanges({
    unsavedChanges: dirty,
    busy,
    suspended: confirmingDelete,
    onNavigationDiscard: onClose,
    description: "The changes to this workflow are not saved.",
  });
  const requestClose = () => void discard.request(onClose);

  const openWorkflow = (name: string | null) => {
    const found = name ? workflows.find((saved) => saved.name === name) : null;
    save.reset();
    remove.reset();
    setSavedName(found?.name ?? null);
    setBaseline(found ?? NEW_WORKFLOW);
    setDraft(found ?? NEW_WORKFLOW);
    setSelectedIndex(0);
    setAddingStep((found?.steps.length ?? 0) === 0);
  };

  const requestOpen = (name: string | null) => {
    if (name !== null && name === savedName) return;
    void discard.request(() => openWorkflow(name));
  };

  const handleAddStep = (type: JobType) => {
    if (!ALLOWED_STEP_TYPES.has(type) || addBlock !== null) return;
    const step = defaultStepFor(type as WorkflowJobType, editPresets);
    save.reset();
    const nextIndex = draft.steps.length;
    setSteps((steps) => [...steps, step]);
    setSelectedIndex(nextIndex);
    setAddingStep(false);
  };

  const canMove = (from: number, to: number) =>
    to >= 0 &&
    to < draft.steps.length &&
    workflowStepsProblem(moveStep(draft.steps, from, to)) === null;

  const move = (from: number, to: number) => {
    if (!canMove(from, to)) return;
    setSteps((steps) => moveStep(steps, from, to));
    setSelectedIndex(to);
  };

  const handleStepKeyDown = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const to = event.key === "ArrowUp" ? index - 1 : index + 1;
    move(index, to);
  };

  const confirmDelete = () => {
    setConfirmingDelete(false);
    if (!savedName) {
      openWorkflow(null);
      return;
    }
    remove.mutate(savedName, {
      onSuccess: (response) => {
        const next = response.workflows[0] ?? null;
        setSavedName(next?.name ?? null);
        setBaseline(next ?? NEW_WORKFLOW);
        setDraft(next ?? NEW_WORKFLOW);
        setSelectedIndex(0);
        setAddingStep((next?.steps.length ?? 0) === 0);
      },
    });
  };

  const handleRun = () => {
    if (!onRun || busy || dirty || !savedName || draft.steps.length === 0) return;
    onRun(savedName);
  };

  const statusText = failure
    ? formatApiError(failure)
    : dirty && problem
      ? problem
      : dirty
        ? "Unsaved changes"
        : null;
  const statusError = Boolean(failure || (dirty && problem));

  return (
    <DialogShell
      block="dialog"
      panelClassName="wf-dialog"
      labelledById={titleId}
      onClose={requestClose}
      busy={busy}
      suspended={confirmingDelete || discard.confirming}
      scrollLock="dialog-open"
      backdropLabel="Close workflows"
    >
      <header className="wf-dialog__header">
        <h2 id={titleId} className="wf-dialog__title">
          Workflows
        </h2>
        <IconButton
          icon={iconX}
          label="Close workflows"
          variant="ghost"
          tooltip={false}
          disabled={busy}
          onClick={requestClose}
        />
      </header>

      <div className="wf-dialog__body">
        <nav className="wf-list" aria-label="Saved workflows">
          {savedName === null && (
            <button
              type="button"
              className="wf-list__item wf-list__item--active"
              aria-current="page"
            >
              <Icon icon={iconWorkflow} className="wf-list__icon" />
              <span className="wf-list__name">{trimmedName || "Untitled workflow"}</span>
              <em className="wf-list__count">{draft.steps.length}</em>
            </button>
          )}
          {workflows.map((workflow) => {
            const current = workflow.name === savedName;
            return (
              <button
                key={workflow.name}
                type="button"
                className={classNames("wf-list__item", current && "wf-list__item--active")}
                aria-current={current ? "page" : undefined}
                onClick={() => requestOpen(workflow.name)}
              >
                <Icon icon={iconWorkflow} className="wf-list__icon" />
                <span className="wf-list__name">
                  {current ? trimmedName || "Untitled workflow" : workflow.name}
                </span>
                <em className="wf-list__count">
                  {current ? draft.steps.length : workflow.steps.length}
                </em>
              </button>
            );
          })}
          <button
            type="button"
            className="wf-list__item wf-list__item--new"
            disabled={savedName === null}
            onClick={() => requestOpen(null)}
          >
            <Icon icon={iconPlus} className="wf-list__icon" />
            <span className="wf-list__name">New workflow</span>
          </button>
        </nav>

        <section className="wf-steps" aria-label="Workflow steps">
          <Field label="Name">
            {(control) => (
              <TextInput
                {...control}
                value={draft.name}
                maxLength={MAX_WORKFLOW_NAME_LENGTH}
                placeholder="Untitled workflow"
                autoComplete="off"
                aria-invalid={nameTaken || undefined}
                aria-describedby={statusText ? statusId : undefined}
                onChange={(event) => {
                  const name = event.target.value;
                  setDraft((current) => ({ ...current, name }));
                }}
              />
            )}
          </Field>

          {draft.steps.length > 0 && (
            <ol className="wf-steps__list" aria-label="Steps">
              {draft.steps.map((step, index) => {
                const label = jobTypeLabelFor(step.job_type);
                const selected = !addingStep && index === clampedIndex;
                return (
                  // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Alt+Arrow reorders
                  <li
                    key={`${index}-${step.job_type}`}
                    className={classNames(
                      "wf-steps__card",
                      selected && "wf-steps__card--active",
                      dragFrom === index && "wf-steps__card--dragging",
                      dropAt === index && dragFrom !== index && "wf-steps__card--drop",
                    )}
                    draggable
                    aria-label={`Step ${index + 1}: ${label}`}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", String(index));
                      setDragFrom(index);
                    }}
                    onDragEnd={() => {
                      setDragFrom(null);
                      setDropAt(null);
                    }}
                    onDragOver={(event) => {
                      if (dragFrom === null || !canMove(dragFrom, index)) return;
                      event.preventDefault();
                      setDropAt(index);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragFrom !== null) move(dragFrom, index);
                      setDragFrom(null);
                      setDropAt(null);
                    }}
                    onKeyDown={(event) => handleStepKeyDown(event, index)}
                  >
                    <button
                      type="button"
                      className="wf-steps__select"
                      aria-current={selected ? "step" : undefined}
                      onClick={() => {
                        setSelectedIndex(index);
                        setAddingStep(false);
                      }}
                    >
                      <Icon icon={jobTypeIconFor(step.job_type)} className="wf-steps__icon" />
                      <span className="wf-steps__copy">
                        <b>{label}</b>
                        <small>{stepSummary(step)}</small>
                      </span>
                    </button>

                    <IconButton
                      icon={iconX}
                      size="xs"
                      variant="ghost"
                      label={`Remove ${label}`}
                      tooltip="Remove step"
                      onClick={() => {
                        setSteps((steps) => steps.filter((_, i) => i !== index));
                        setSelectedIndex(
                          Math.max(0, clampedIndex - (index <= clampedIndex ? 1 : 0)),
                        );
                        if (draft.steps.length <= 1) setAddingStep(true);
                      }}
                    />

                    {index < draft.steps.length - 1 && (
                      <Tooltip content="What happens when files fail">
                        <button
                          type="button"
                          className="wf-steps__link"
                          aria-label={`If ${label} has failed files: ${step.on_failed_files}`}
                          onClick={() =>
                            setSteps((steps) =>
                              steps.map((existing, at) =>
                                at === index
                                  ? {
                                      ...existing,
                                      on_failed_files:
                                        existing.on_failed_files === "continue"
                                          ? "stop"
                                          : "continue",
                                    }
                                  : existing,
                              ),
                            )
                          }
                        >
                          If files fail:{" "}
                          <b>{step.on_failed_files === "continue" ? "continue" : "stop"}</b>
                        </button>
                      </Tooltip>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          <Button
            icon={iconPlus}
            pressed={addingStep}
            disabled={addBlock !== null}
            onClick={() => setAddingStep(true)}
          >
            Add step
          </Button>
          {addBlock && <p className="field__hint">{addBlock}</p>}
        </section>

        <section
          className={classNames("wf-set", (addingStep || !activeStep) && "wf-set--picking")}
          aria-label={addingStep || !activeStep ? "Add a step" : "Step settings"}
        >
          {addingStep || !activeStep ? (
            <JobList
              filter={filter}
              onFilterChange={setFilter}
              allowedTypes={ALLOWED_STEP_TYPES}
              onPick={handleAddStep}
              className="wf-set__picker"
            />
          ) : (
            <>
              <div className="wf-set__head">
                <h3 className="wf-set__title">{jobTypeLabelFor(activeStep.job_type)}</h3>
                <p className="wf-set__desc">{JOB_SHEET_META[activeStep.job_type].description}</p>
              </div>
              <div className="wf-set__form">
                <JobFormSwitch
                  jobType={activeStep.job_type}
                  drafts={stepDrafts}
                  onPatchDraft={handlePatchStepDraft}
                  folderPath={stepDialogs.folderPath}
                  folderItems={[]}
                  scopeItemCount={stepDialogs.itemCount}
                  visionInfo={visionQuery.data ?? null}
                  visionReady={!visionQuery.isPending}
                  syspromptReady
                  rulesReady
                  hasCaptionBackup
                  backupPreview={undefined}
                  watermarkStoredImage={watermarkInfoQuery.data}
                  pickedPng={null}
                  onPickPng={() => {}}
                  onClearPickedPng={() => {}}
                  comfyPresets={editPresets}
                  selectedComfyPreset={selectedComfyPreset}
                  comfyPresetMissing={false}
                  showcaseLoras={EMPTY_LORAS}
                  editingStep
                  disabled={busy}
                />
              </div>
            </>
          )}
        </section>
      </div>

      <footer className="wf-dialog__footer">
        <Button
          variant="danger"
          disabled={busy || (savedName === null && draft.steps.length === 0 && !trimmedName)}
          onClick={() => setConfirmingDelete(true)}
        >
          Delete
        </Button>

        <span className="wf-dialog__spacer" />

        {statusText && (
          <span
            id={statusId}
            className={classNames("wf-dialog__status", statusError && "wf-dialog__status--error")}
            role={statusError ? "alert" : undefined}
          >
            {statusText}
          </span>
        )}

        <Button disabled={busy} onClick={requestClose}>
          Close
        </Button>
        <Button
          busy={save.isPending}
          busyLabel="Saving..."
          disabled={!canSave}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
        {onRun && (
          <Button
            variant="primary"
            icon={iconPlay}
            disabled={busy || !savedName || dirty || draft.steps.length === 0}
            onClick={handleRun}
          >
            Run...
          </Button>
        )}
      </footer>

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}

      {confirmingDelete && (
        <ConfirmDialog
          title={savedName ? `Delete "${savedName}"?` : "Discard this workflow?"}
          description={
            savedName
              ? "The workflow is removed for every folder. Jobs it already ran are kept."
              : "The new workflow was never saved."
          }
          confirmLabel={savedName ? "Delete" : "Discard"}
          confirmVariant="danger"
          onConfirm={confirmDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </DialogShell>
  );
}
