import { frameSaveOutcome, type FrameNotice } from "@/entities/asset/frameCapture";
import { importFiles } from "@/entities/folder/api/files";

/** Saves the frame as a JPEG in `destination` and reports how that went; true once it landed. */
export async function importFrame(
  destination: string,
  blob: Blob,
  targetName: string,
  notify: (notice: FrameNotice) => void,
): Promise<boolean> {
  const file = new File([blob], targetName, { type: "image/jpeg" });
  const outcome = frameSaveOutcome(await importFiles(destination, [file], true), targetName);
  notify(outcome);
  return outcome.variant === "success";
}
