/** Close an open find bar inside `root`. Returns true if one was open. */
export function closeCodeEditorSearchPanel(root: ParentNode | null | undefined): boolean {
  const closeButton = root?.querySelector<HTMLElement>("[data-find-close]");
  if (!closeButton) return false;
  closeButton.click();
  return true;
}
