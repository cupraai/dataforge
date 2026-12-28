import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { captionPreviewText } from "@/entities/caption/ideogramCaption";
import type {
  OperationFormProps,
  OperationSampleProps,
} from "@/features/operations/defineOperation";
import {
  CaptionFormatField,
  ThinkingControls,
} from "@/features/operations/forms/CaptionFormControls";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { SYSPROMPT_FILENAME } from "@/shared/constants";
import { iconFileText } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";

export function AutoCaptionForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"auto_caption">) {
  const ideogram = value.caption_format === "ideogram";
  return (
    <>
      <CaptionFormatField
        value={value.caption_format}
        disabled={disabled}
        onChange={(caption_format) => onChange({ caption_format })}
      />
      <ThinkingControls
        thinking={value.thinking}
        preserveThinking={value.preserve_thinking}
        visionInfo={context.visionInfo}
        visionReady={context.visionReady}
        disabled={disabled}
        onChangeThinking={(thinking) => onChange({ thinking })}
        onChangePreserve={(preserve_thinking) => onChange({ preserve_thinking })}
      />
      <Checkbox
        variant="switch"
        label="Caption audio"
        hint="Describes what is heard as well as what is seen. Needs a model with audio support."
        checked={value.caption_audio && !ideogram}
        disabled={disabled || ideogram}
        onChange={(caption_audio) => onChange({ caption_audio })}
      />
      {!context.editingStep && (
        <JobNotice
          icon={iconFileText}
          tone={context.syspromptReady ? "default" : "attn"}
          title={
            context.syspromptReady
              ? "Uses this folder's system prompt"
              : `No ${SYSPROMPT_FILENAME} applies to this folder yet`
          }
          actions={
            context.onOpenInstructions ? (
              <Button size="xs" onClick={() => context.onOpenInstructions?.("sysprompt")}>
                Open
              </Button>
            ) : undefined
          }
        >
          {context.syspromptReady && context.syspromptPath ? context.syspromptPath : undefined}
        </JobNotice>
      )}
    </>
  );
}

export function AutoCaptionSample({ activeItems, plan }: OperationSampleProps<"auto_caption">) {
  if (plan.actionCount === 0) return null;
  const pics = activeItems.filter((item) => item.media_type !== "audio").slice(0, 4);
  const draftItem = activeItems.find((item) => item.has_description && item.description?.trim());
  if (pics.length === 0 && !draftItem) return null;
  return (
    <>
      {pics.length > 0 && (
        <div className="job-pics">
          {pics.map((item) => (
            <figure key={item.path} className="job-pics__item">
              <img
                src={optionalThumbnailUrl(
                  item.path,
                  240,
                  mediaCacheKey(item.modified_at, item.size),
                )}
                alt={item.name}
                loading="lazy"
              />
            </figure>
          ))}
        </div>
      )}
      {draftItem?.description && (
        <p className="job-sample-note">
          Drafts are used as a starting point: &ldquo;
          {captionPreviewText(draftItem.description).trim()}&rdquo;
        </p>
      )}
    </>
  );
}
