import { useQuery } from "@tanstack/react-query";
import { comfyLorasQueryOptions } from "@/features/automation/api/showcase";
import { formatApiError } from "@/shared/api/http";
import type { ComfyLora } from "@/shared/types";
import type { SearchSelectOption } from "@/shared/ui/SearchSelect";

/** The subfolder ComfyUI lists a LoRA under, such as an architecture's. */
function loraFolder(name: string): string | undefined {
  const cut = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  return cut > 0 ? name.slice(0, cut) : undefined;
}

export interface ShowcaseLoras {
  options: SearchSelectOption[];
  loading: boolean;
  /** Why none are listed. */
  note: string | null;
  refresh: () => void;
}

/** The LoRAs ComfyUI lists. */
export function useShowcaseLoras(): ShowcaseLoras {
  const query = useQuery(comfyLorasQueryOptions());
  const loras: readonly ComfyLora[] = query.data?.loras ?? [];

  let note = query.data?.error ?? null;
  if (query.isError) note = formatApiError(query.error);
  else if (query.data && !query.data.available) {
    note = "ComfyUI is not answering, so its LoRAs cannot be listed.";
  }

  return {
    options: loras.map((lora) => ({
      value: lora.name,
      label: lora.stem,
      detail: loraFolder(lora.name),
    })),
    loading: query.isPending,
    note,
    refresh: () => void query.refetch(),
  };
}
