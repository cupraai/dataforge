import type { Subfolder } from "@/shared/types";

export function folderFindings({ issue_count: issues }: Subfolder): string[] {
  if (!issues) return [];
  return [issues === 1 ? "1 caption issue" : `${issues} caption issues`];
}

export function folderCardLabel(folder: Subfolder): string {
  const findings = folderFindings(folder);
  return findings.length > 0 ? `${folder.name} (${findings.join(", ")})` : folder.name;
}
