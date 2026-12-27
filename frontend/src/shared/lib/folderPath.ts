export function folderLeafName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  const parts = trimmed.split(/[/\\]/);
  return parts[parts.length - 1] || trimmed || path;
}

/** One spelling per folder: a POSIX path keeps its slashes, a Windows path gets backslashes. */
export function normalizeFolderPath(path: string): string {
  const posix = path.trim();
  // A single leading slash is a POSIX root; two are a Windows network share.
  if (/^\/(?!\/)/.test(posix)) return posix.replace(/\/+$/, "") || "/";
  const trimmed = posix.replace(/\//g, "\\");
  const driveRootMatch = trimmed.match(/^([A-Za-z]:)(?:\\)?$/i);

  if (driveRootMatch) {
    return `${driveRootMatch[1].toUpperCase()}\\`;
  }

  return trimmed.replace(/\\+$/, "");
}

/** A drive-letter or network-share path, as `normalizeFolderPath` spells it. */
function isWindowsFolderPath(normalized: string): boolean {
  return /^(?:[A-Za-z]:|\\\\)/.test(normalized);
}

/** One spelling per folder; only a Windows path folds case, as POSIX names are case-sensitive. */
export function folderCaseKey(path: string): string {
  const normalized = normalizeFolderPath(path);
  return isWindowsFolderPath(normalized) ? normalized.toLowerCase() : normalized;
}

/** One spelling per folder, for comparisons: `/` separators, Windows paths lowercased. */
export function folderKey(path: string): string {
  const key = folderCaseKey(path);
  return isWindowsFolderPath(key) ? key.replace(/\\/g, "/") : key;
}

export function foldersMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return folderKey(a) === folderKey(b);
}

export function folderPathsEqual(left: string, right: string): boolean {
  return foldersMatch(left, right);
}

/** Whether `path` lies somewhere below `ancestor`; a folder is not inside itself. */
export function isInsideFolder(path: string, ancestor: string): boolean {
  const child = folderKey(path);
  const parent = folderKey(ancestor);
  if (child === parent) return false;
  const prefix = parent.endsWith("/") ? parent : `${parent}/`;
  return child.startsWith(prefix);
}

/** Parses a pasted/typed absolute filesystem path (Windows drive, UNC, or POSIX) for navigation. */
export function parseDirectFolderPath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const unquoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  if (!unquoted) return null;
  const isWindowsDrive = /^[A-Za-z]:[\\/]/.test(unquoted);
  const isUnc = /^\\\\[^\\/\s]+[\\/][^\\/\s]+/.test(unquoted);
  const isPosix = /^\/(?!\/)/.test(unquoted);
  if (!isWindowsDrive && !isUnc && !isPosix) return null;
  return normalizeFolderPath(unquoted);
}

/** The folder holding a file; a path with no separator is its own folder. */
export function parentFolderPath(path: string): string {
  const cut = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  if (cut < 0) return path;
  if (cut === 0) return "/";
  const parent = path.slice(0, cut);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}
