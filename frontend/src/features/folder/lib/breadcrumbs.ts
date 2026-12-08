import type { Breadcrumb } from "@/shared/types";

/** The crumbs the backend sends for a POSIX folder: `/` first, then one per segment. */
function posixBreadcrumbs(path: string): Breadcrumb[] {
  const crumbs: Breadcrumb[] = [{ name: "/", path: "/" }];
  let current = "";
  for (const segment of path.split("/").filter(Boolean)) {
    current += `/${segment}`;
    crumbs.push({ name: segment, path: current });
  }
  return crumbs;
}

export function buildBreadcrumbs(folderPath: string): Breadcrumb[] {
  const trimmed = folderPath.trim();
  if (!trimmed) return [];
  // A single leading slash is a POSIX root; two are a Windows network share.
  if (/^\/(?!\/)/.test(trimmed)) return posixBreadcrumbs(trimmed);

  const normalized = trimmed.replace(/\//g, "\\");

  const driveMatch = normalized.match(/^([A-Za-z]:)(?:\\|$)/);
  if (driveMatch) {
    const drive = driveMatch[1];
    const crumbs: Breadcrumb[] = [{ name: drive, path: `${drive}\\` }];
    const remainder = normalized.slice(drive.length + 1);
    const segments = remainder.split("\\").filter(Boolean);

    let current = `${drive}\\`;
    for (const segment of segments) {
      current += segment;
      crumbs.push({ name: segment, path: current });
      current += "\\";
    }

    const last = crumbs[crumbs.length - 1];
    if (last) {
      last.path = normalized;
    }

    return crumbs;
  }

  const isAbsolute = normalized.startsWith("\\");
  const segments = normalized.split("\\").filter(Boolean);
  const crumbs: Breadcrumb[] = [];
  let current = isAbsolute ? "\\" : "";

  for (const segment of segments) {
    current = current ? `${current.replace(/\\$/, "")}\\${segment}` : segment;
    crumbs.push({ name: segment, path: current });
  }

  if (crumbs.length > 0) {
    crumbs[crumbs.length - 1].path = normalized;
  }

  return crumbs;
}
