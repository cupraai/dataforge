import { useCallback, useState } from "react";
import { readStoredJson, writeStoredJson } from "@/shared/lib/storage";

const STORAGE_KEY = "workspace-inspector-sections";

export type InspectorSection = "details" | "modelMetadata" | "comfyWorkflow" | "relatedFiles";

const DEFAULTS: Readonly<Record<InspectorSection, boolean>> = {
  details: true,
  modelMetadata: true,
  comfyWorkflow: true,
  relatedFiles: false,
};

type StoredSections = Partial<Record<InspectorSection, boolean>>;

function parseStoredSections(value: unknown): StoredSections | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const parsed: StoredSections = {};
  for (const key of Object.keys(DEFAULTS) as InspectorSection[]) {
    if (typeof record[key] === "boolean") parsed[key] = record[key];
  }
  return parsed;
}

function readStoredSections(): StoredSections {
  return readStoredJson(STORAGE_KEY, parseStoredSections, {});
}

/** Remembered open state for a collapsible section in the inspector and Focus view. */
export function useInspectorSection(section: InspectorSection): [boolean, () => void] {
  const [open, setOpen] = useState<boolean>(
    () => readStoredSections()[section] ?? DEFAULTS[section],
  );

  const toggle = useCallback(() => {
    setOpen((current) => {
      const next = !current;
      writeStoredJson(STORAGE_KEY, { ...readStoredSections(), [section]: next });
      return next;
    });
  }, [section]);

  return [open, toggle];
}
