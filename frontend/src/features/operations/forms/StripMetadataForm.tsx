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
