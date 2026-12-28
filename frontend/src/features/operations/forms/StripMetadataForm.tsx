import { defineOperation } from "@/features/operations/defineOperation";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { iconInfo } from "@/shared/icons";

export function StripMetadataForm() {
  return (
    <>
      <JobNotice icon={iconInfo} title="Kept">
        Color profile, pixel density and every audio and video stream.
      </JobNotice>
      <p className="job-form__empty-note">This job has no options.</p>
    </>
  );
}

export const stripMetadataOperation = defineOperation({
  id: "strip_metadata",
  description:
    "Removes EXIF, XMP, text and workflow metadata, video tags and chapters. The picture is not re-encoded.",
  Form: StripMetadataForm,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
});
