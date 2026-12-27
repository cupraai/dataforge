import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { folderKey } from "@/shared/lib/folderPath";
import {
  fetchFolderInstructions,
  type InstructionKind,
} from "@/entities/caption/folderInstructions";
import { formatApiError } from "@/shared/api/http";
import type { FolderInstructionsResponse, InstructionFileResponse, JobType } from "@/shared/types";

export type FolderInstructionsState =
  | { status: "loading" }
  | { status: "ready"; instructions: FolderInstructionsResponse }
  | { status: "error"; message: string };

export const FOLDER_INSTRUCTIONS_KEY = ["folder-instructions"] as const;

/** Jobs that can read an instruction file; the backend says which file a running one locks. */
export const INSTRUCTION_READING_JOB_TYPES: ReadonlySet<JobType> = new Set([
  "auto_caption",
  "check_caption_rules",
  "edit_captions",
  "verify_captions",
]);

export const folderInstructionsKey = (folderPath: string) => [
  ...FOLDER_INSTRUCTIONS_KEY,
  folderKey(folderPath),
];

/** The folder's instruction files; `setFile` takes the response of a save. */
export function useFolderInstructions(folderPath: string) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: folderInstructionsKey(folderPath),
    queryFn: ({ signal }) => fetchFolderInstructions(folderPath, signal),
    enabled: folderPath !== "",
  });

  const state: FolderInstructionsState = query.data
    ? { status: "ready", instructions: query.data }
    : query.isError
      ? { status: "error", message: formatApiError(query.error) }
      : { status: "loading" };

  const setFile = useCallback(
    (kind: InstructionKind, saved: InstructionFileResponse) =>
      queryClient.setQueryData<FolderInstructionsResponse>(
        folderInstructionsKey(folderPath),
        (current) => current && { ...current, [kind]: saved },
      ),
    [folderPath, queryClient],
  );

  return { state, instructions: query.data ?? null, setFile, retry: query.refetch };
}
