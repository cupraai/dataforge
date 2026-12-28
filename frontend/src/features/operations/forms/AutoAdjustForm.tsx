import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import type { AutoAdjustRunSettings } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";

export function AutoAdjustForm({ value, onChange, disabled }: OperationFormProps<"auto_adjust">) {
  return (
    <>
      <Checkbox
        label="Replace earlier adjustments"
        hint="Every color tool goes back to zero first, discarding changes made by hand."
        disabled={disabled || value.reset_adjustments}
        checked={!value.reset_adjustments && value.replace_adjustments}
        onChange={(replace_adjustments) => onChange({ replace_adjustments })}
      />
      <Checkbox
        label="Reset all color adjustments to zero"
        hint="Clears color without applying the wand. Crops, masks and all other edits are kept."
        disabled={disabled}
        checked={value.reset_adjustments}
        onChange={(reset_adjustments) => onChange({ reset_adjustments })}
      />
    </>
  );
}

export function AutoAdjustSample({
  activeItems,
  value,
  plan,
}: OperationSampleProps<"auto_adjust">) {
  if (plan.actionCount === 0) return null;
  const pics = activeItems.filter((item) => item.file.media_type !== "audio").slice(0, 4);
  if (pics.length === 0) return null;
  const reset = Boolean(value.reset_adjustments);
  return (
    <>
      <div className="job-pics">
        {pics.map((item) => {
          const url = optionalThumbnailUrl(
            item.file.path,
            240,
            mediaCacheKey(item.file.modified_at, item.file.size),
          );
          return (
            <figure key={item.file.path} className="job-pics__item">
              <img src={url} alt={item.file.name} loading="lazy" />
              {!reset && (
                <img
                  className="job-pics__half"
                  src={url}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                />
              )}
            </figure>
          );
        })}
      </div>
      {!reset && <p className="job-sample-note">Left as it is, right adjusted.</p>}
    </>
  );
}

export const autoAdjustOperation = defineOperation({
  id: "auto_adjust",
  description:
    "Applies the Auto wand to each picture and video: exposure, contrast, color intensity and casts.",
  Form: AutoAdjustForm,
  Sample: AutoAdjustSample,

  toDraft(): AutoAdjustRunSettings {
    return { replace_adjustments: false, reset_adjustments: false };
  },

  fromRun(settings): AutoAdjustRunSettings {
    return {
      replace_adjustments: false,
      reset_adjustments: false,
      ...settings,
    };
  },

  problem: () => null,

  toSettings(draft): AutoAdjustRunSettings {
    return {
      replace_adjustments: !draft.reset_adjustments && draft.replace_adjustments,
      reset_adjustments: draft.reset_adjustments,
    };
  },

  toStep(draft): AutoAdjustRunSettings {
    return {
      replace_adjustments: !draft.reset_adjustments && draft.replace_adjustments,
      reset_adjustments: draft.reset_adjustments,
    };
  },
});
