import {
  IMPORT_EXTENSIONS,
  NON_CAPTION_JSON_SUFFIXES,
  SYSPROMPT_FILENAME,
} from "@/shared/constants";

const IMPORT_EXTENSION_SET = new Set<string>(IMPORT_EXTENSIONS);

export function isImportableFileName(name: string): boolean {
  if (name === SYSPROMPT_FILENAME) {
    return true;
  }

  const dot = name.lastIndexOf(".");
  if (dot === -1) {
    return false;
  }

  const lowered = name.toLowerCase();
  // `photo.png.issue.json` ends in a caption extension but is no caption.
  if (NON_CAPTION_JSON_SUFFIXES.some((suffix) => lowered.endsWith(suffix))) {
    return false;
  }
  return IMPORT_EXTENSION_SET.has(lowered.slice(dot));
}

export function filterImportableFiles(files: FileList | File[]): File[] {
  const list = Array.from(files);
  return list.filter((file) => isImportableFileName(file.name));
}
