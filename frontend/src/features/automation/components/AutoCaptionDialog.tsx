import { Checkbox } from "@/shared/ui/Checkbox";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { previewAutoCaption } from "@/features/automation/api/jobs";
import { autoCaptionPlan } from "@/features/automation/lib/autoCaptionPlan";
import { CaptionFormatField } from "@/features/automation/components/CaptionFormatField";
import { InstructionFileSource } from "@/features/automation/components/InstructionFileSource";
import { ThinkingSelector } from "@/features/automation/components/ThinkingSelector";
import { useThinking } from "@/features/automation/hooks/useThinking";
import { VisionModelBadge } from "@/features/automation/components/VisionModelBadge";
import { VisionJobFooter } from "@/features/automation/components/VisionJobFooter";
import { useVisionLlmInfo } from "@/features/automation/hooks/useVisionLlmInfo";
import { useFolderInstructions } from "@/shared/hooks/useFolderInstructions";
import { instructionApplies } from "@/shared/api/folderInstructions";
import { Icon } from "@/shared/ui/Icon";
import { Button } from "@/shared/ui/Button";
import { iconListChecks } from "@/shared/icons";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";

type Settings = JobSettingsByType["auto_caption"];

interface AutoCaptionDialogProps {
  scope: DialogScopeInfo;
  folderPath: string;
  /** The scope's files; undefined for the whole folder. */
  selectedPaths?: string[];
  initialSettings: Settings;
  busy?: boolean;
  editingStep?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  /** Opens Folder instructions over the dialog, which waits inert underneath. */
  onEditInstructions?: () => void;
  suspended?: boolean;
  onConfirm: (settings: Settings) => void;
  onCancel: () => void;
}

export function AutoCaptionDialog({
  scope,
  folderPath,
  selectedPaths,
  initialSettings,
  busy = false,
  editingStep = false,
  confirmLabel,
  onEditInstructions,
  suspended = false,
  onConfirm,
  onCancel,
}: AutoCaptionDialogProps) {
  const [captionFormat, setCaptionFormat] = useState(initialSettings.caption_format);
  const [captionAudio, setCaptionAudio] = useState(initialSettings.caption_audio);
  // An Ideogram 4 run captions images alone, so there is no audio to send.
  const ideogram = captionFormat === "ideogram";
  const thinking = useThinking(initialSettings.thinking);
  const [preserveThinking, setPreserveThinking] = useState(initialSettings.preserve_thinking);
  const { state, instructions } = useFolderInstructions(folderPath);
  const vision = useVisionLlmInfo();
  const promptReady = instructions !== null && instructionApplies(instructions.sysprompt);
  // What the run will do, before it starts: a fresh dataset is captioned from scratch.
  const plan = useQuery({
    queryKey: ["auto-caption-preview", folderPath, selectedPaths, captionFormat],
    queryFn: ({ signal }) => previewAutoCaption(folderPath, selectedPaths, captionFormat, signal),
    retry: false,
    gcTime: 0,
    // A format switch recounts in place instead of flashing back to the skeleton.
    placeholderData: keepPreviousData,
  });

  return (
    <GuardedDialog
      // A workflow step runs later, so only starting now needs the server and the prompt.
      confirmDisabled={!vision.ready || (!editingStep && (vision.unreachable || !promptReady))}
      unsavedChanges={
        captionFormat !== initialSettings.caption_format ||
        captionAudio !== initialSettings.caption_audio ||
        thinking.changed ||
        preserveThinking !== initialSettings.preserve_thinking
      }
      scope={scope}
      icon={jobTypeIconFor("auto_caption")}
      title={jobTypeLabelFor("auto_caption")}
      description={
        <>
          Writes captions with <VisionModelBadge info={vision.info} loading={!vision.ready} />:
          short drafts are expanded, and files without a caption are captioned from the media alone.
        </>
      }
      panelClassName="auto-caption-dialog"
      busy={busy}
      suspended={suspended}
      onConfirm={() =>
        onConfirm({
          thinking: thinking.value,
          preserve_thinking: preserveThinking,
          caption_audio: captionAudio,
          caption_format: captionFormat,
        })
      }
      onClose={onCancel}
      footer={
        <VisionJobFooter
          vision={vision}
          confirmLabel={confirmLabel ?? "Start auto-caption"}
          onCancel={onCancel}
        />
      }
    >
      <div className="dialog-facts">
        {!editingStep && <InstructionFileSource state={state} kind="sysprompt" />}
        {plan.isPending ? (
          <p
            className="dialog-facts__line dialog-facts__line--loading"
            role="status"
            aria-label="Counting captions..."
          >
            <Icon icon={iconListChecks} className="dialog-facts__icon" />
            <span className="dialog-facts__skeleton skeleton-shimmer" />
          </p>
        ) : (
          plan.data && (
            <p className="dialog-facts__line" role="status">
              <Icon icon={iconListChecks} className="dialog-facts__icon" />
              <span>{autoCaptionPlan(plan.data)}</span>
            </p>
          )
        )}
      </div>

      <CaptionFormatField value={captionFormat} disabled={busy} onChange={setCaptionFormat} />

      <ThinkingSelector thinking={thinking} disabled={busy} />

      <Checkbox
        label="Preserve thinking"
        checked={preserveThinking}
        disabled={thinking.value === "off" || busy}
        onChange={setPreserveThinking}
        hint="Keeps earlier reasoning in the prompt instead of dropping it."
      />

      <Checkbox
        label="Caption audio"
        checked={captionAudio && !ideogram}
        disabled={ideogram || busy}
        onChange={setCaptionAudio}
        hint="Describes what is heard as well as what is seen. Needs a model with audio support."
      />

      {!editingStep && state.status === "error" && (
        <p className="dialog__error" role="alert">
          Could not load the system prompt. {state.message}
        </p>
      )}
      {!editingStep && instructions?.sysprompt.state.status === "missing" && (
        <p className="field__hint">
          No system prompt applies to this folder yet.{" "}
          {onEditInstructions && (
            <Button variant="text" size="xs" onClick={onEditInstructions}>
              Open Folder instructions
            </Button>
          )}
        </p>
      )}
    </GuardedDialog>
  );
}
