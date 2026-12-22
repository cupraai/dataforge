import type { ComfyEmbeddedGeneration, ComfyOutputBranch } from "@/shared/types";

/** One output of a file's own workflow, handed from the workflow dialog to the Job sheet. */
export interface EmbeddedGenerateWorkflow {
  mediaPath: string;
  mediaName: string;
  nodeId: string;
  generation: ComfyEmbeddedGeneration;
  /** Drawn as the map, so the sheet shows what it runs without another request. */
  branch: ComfyOutputBranch;
}
