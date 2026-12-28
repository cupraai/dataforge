import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { BatchRenameForm, BatchRenameSample } from "@/features/operations/forms/BatchRenameForm";
import { hasControlChars } from "@/features/operations/forms/captionHelpers";
import { iconTextCursorInput } from "@/shared/icons";
import type { BatchRenameJobSettings } from "@/shared/types";

const DEFAULT_BATCH_RENAME = emptyAutomationSettings("").batch_rename;
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/;

export const batchRenameOperation = defineOperation({
  id: "batch_rename",
  icon: iconTextCursorInput,
  group: "files",
  description:
    "Gives files sequential names, together with their captions and other related files.",
  Form: BatchRenameForm,
  Sample: BatchRenameSample,
  usesServerPlan: true,

  toDraft(saved): BatchRenameJobSettings {
    return { ...DEFAULT_BATCH_RENAME, ...saved };
  },

  fromRun(settings): BatchRenameJobSettings {
    return { ...DEFAULT_BATCH_RENAME, ...settings };
  },

  problem(draft): string | null {
    const stem = draft.stem.trim();
    if (!stem) return "Enter a name stem.";
    if (
      stem === "." ||
      stem === ".." ||
      INVALID_FILENAME_CHARS.test(stem) ||
      hasControlChars(stem)
    ) {
      return 'A name cannot contain < > : " / \\ | ? *';
    }
    if (!Number.isInteger(draft.start_number) || draft.start_number < 0) {
      return "Start number must be 0 or higher.";
    }
    return null;
  },

  toSettings(draft): BatchRenameJobSettings {
    return { stem: draft.stem.trim(), start_number: draft.start_number };
  },

  toStep(draft): BatchRenameJobSettings {
    return { ...draft };
  },

  summary(settings): string {
    return `${settings.stem || "Unnamed"}, numbered from ${settings.start_number}`;
  },
});
