import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import captionSaveStatusCss from "@/styles/components/_caption-save-status.scss?inline";
import galleryItemDialogCss from "@/styles/components/_gallery-item-dialog.scss?inline";
import type { SaveState } from "@/shared/hooks/useDebouncedSave";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { GalleryItemCaption } from "./GalleryItemCaption";

const LONG_BACKEND_ERROR =
  "Backend unreachable. Start DataForge again: run start.bat in the DataForge folder.";

function declarationsFor(css: string, selector: string): string {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const matched: string[] = [];
  for (const [, rawSelectors, body] of withoutComments.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
    const selectors = rawSelectors.split(",").map((part) => part.trim());
    if (selectors.includes(selector)) matched.push(body);
  }
  return matched.join(";\n");
}

function makeEditorStub(overrides: {
  caption?: string;
  saveState?: SaveState;
  saveError?: string | null;
  hasUnsavedChanges?: boolean;
  retrySave?: () => Promise<boolean>;
}) {
  return {
    caption: overrides.caption ?? "Golden hour over the lake",
    captionLocked: false,
    readError: null,
    saveState: overrides.saveState ?? "idle",
    saveError: overrides.saveError ?? null,
    conflict: false,
    saving: overrides.saveState === "saving",
    hasUnsavedChanges: overrides.hasUnsavedChanges ?? false,
    handleCaptionChange: vi.fn<(next: string) => void>(),
    flushPendingSave: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    retrySave: overrides.retrySave ?? vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    reloadCaption: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    overwriteCaption: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    replaceUnreadableCaption: vi.fn<() => void>(),
    baseRevisionFor: vi.fn<(path: string) => string | null>(() => null),
    discardCaptionChanges: vi.fn<() => void>(),
    resolveIssue: vi.fn<() => Promise<string | null>>().mockResolvedValue(null),
  };
}

function renderCaption(overrides: Parameters<typeof makeEditorStub>[0] = {}) {
  const editor = makeEditorStub(overrides);
  const view = renderWithProviders(
    <GalleryItemCaption
      item={makeItem("sunset.png")}
      editor={editor}
      completions={[]}
      searchQuery=""
      searchRegex={false}
      busy={false}
      leaving={false}
      autoFocus={false}
      backupCaption={null}
      showingBackupDiff={false}
      onToggleComparison={vi.fn<() => void>()}
      onLeaveComparison={vi.fn<() => void>()}
      leaveFailure={null}
    />,
  );
  return { ...view, editor };
}

describe("GalleryItemCaption save status layout", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("wraps long save errors inside the caption box while keeping Retry clickable and counts intact", async () => {
    const user = userEvent.setup();
    const retrySave = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const { container } = renderCaption({
      saveState: "error",
      saveError: LONG_BACKEND_ERROR,
      hasUnsavedChanges: true,
      retrySave,
    });

    const footer = container.querySelector<HTMLElement>(".gallery-item-dialog__caption-foot")!;
    expect(footer).toHaveClass("gallery-item-dialog__caption-foot--error");

    const status = within(footer).getByRole("status", { name: "Caption save state" });
    expect(status).toHaveClass("caption-save-status--error");
    expect(status).toHaveTextContent(LONG_BACKEND_ERROR);
    expect(within(footer).getByText("5 words")).toBeInTheDocument();
    expect(within(footer).getByText("~7 tokens")).toBeInTheDocument();

    const retry = within(footer).getByRole("button", { name: "Retry" });
    await user.click(retry);
    expect(retrySave).toHaveBeenCalledOnce();

    // Layout contract: flex items shrink/wrap within the box and Retry never shrinks off-screen.
    const statusRules = declarationsFor(captionSaveStatusCss, ".caption-save-status");
    expect(statusRules).toMatch(/min-width:\s*0/);
    expect(statusRules).toMatch(/max-width:\s*100%/);

    const textRules = declarationsFor(captionSaveStatusCss, ".caption-save-status__text");
    expect(textRules).toMatch(/min-width:\s*0/);

    const errorTextRules = declarationsFor(
      captionSaveStatusCss,
      ".caption-save-status--error .caption-save-status__text",
    );
    expect(errorTextRules).toMatch(/white-space:\s*normal/);
    expect(errorTextRules).toMatch(/overflow-wrap:\s*anywhere/);

    const retryRules = declarationsFor(captionSaveStatusCss, ".caption-save-status__retry");
    expect(retryRules).toMatch(/flex-shrink:\s*0/);

    const boxRules = declarationsFor(galleryItemDialogCss, ".gallery-item-dialog__caption-box");
    expect(boxRules).toMatch(/min-width:\s*0/);

    const errorFootRules = declarationsFor(
      galleryItemDialogCss,
      ".gallery-item-dialog__caption-foot--error",
    );
    expect(errorFootRules).toMatch(/height:\s*auto/);
    expect(errorFootRules).toMatch(/flex-wrap:\s*wrap/);

    const countsRules = declarationsFor(
      galleryItemDialogCss,
      ".gallery-item-dialog__caption-counts",
    );
    expect(countsRules).toMatch(/flex-shrink:\s*0/);
  });

  it("keeps single-line Saved and Saving... footer states without the error modifier", () => {
    const saved = renderCaption({ saveState: "saved", hasUnsavedChanges: false });
    const savedFoot = saved.container.querySelector<HTMLElement>(
      ".gallery-item-dialog__caption-foot",
    )!;
    expect(savedFoot).not.toHaveClass("gallery-item-dialog__caption-foot--error");
    expect(within(savedFoot).getByRole("status")).toHaveTextContent("Saved");
    expect(within(savedFoot).getByText("5 words")).toBeInTheDocument();
    expect(within(savedFoot).getByText("~7 tokens")).toBeInTheDocument();
    saved.unmount();

    const saving = renderCaption({ saveState: "saving", hasUnsavedChanges: true });
    const savingFoot = saving.container.querySelector<HTMLElement>(
      ".gallery-item-dialog__caption-foot",
    )!;
    expect(savingFoot).not.toHaveClass("gallery-item-dialog__caption-foot--error");
    expect(within(savingFoot).getByRole("status")).toHaveTextContent("Saving...");
    expect(screen.getByText("~7 tokens")).toBeInTheDocument();
  });
});
