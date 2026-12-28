import { defineOperation } from "@/features/operations/defineOperation";
import { NO_OPERATION_SETTINGS } from "@/features/operations/forms/captionHelpers";
import { StripMetadataForm } from "@/features/operations/forms/StripMetadataForm";
import { iconEraser } from "@/shared/icons";

export const stripMetadataOperation = defineOperation({
  id: "strip_metadata",
  icon: iconEraser,
  group: "files",
  description:
    "Removes EXIF, XMP, text and workflow metadata, video tags and chapters. The picture is not re-encoded.",
  Form: StripMetadataForm,
  usesServerPlan: true,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
  summary: () => NO_OPERATION_SETTINGS,
});
