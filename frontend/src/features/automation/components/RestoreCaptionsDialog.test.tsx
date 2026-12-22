import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { previewCaptionRestore } from "@/features/automation/api/jobs";
import { saveCaption } from "@/features/gallery/api/captions";
import { ApiError } from "@/shared/api/http";
import { renderWithQueryClient } from "@/test/queryClient";
import type { CaptionBackupCompareSample, RestoreCaptionsPreviewResponse } from "@/shared/types";
import { RestoreCaptionsDialog } from "./RestoreCaptionsDialog";

vi.mock("@/features/automation/api/jobs", () => ({
  previewCaptionRestore: vi.fn<typeof previewCaptionRestore>(),
}));

vi.mock("@/features/gallery/api/captions", () => ({
  saveCaption: vi.fn<typeof saveCaption>(),
}));

const FOLDER = "C:/datasets/photos";

function sample(
  name: string,
  current: string | null,
  backup: string,
  error: string | null = null,
): CaptionBackupCompareSample {
  return {
    name,
    path: `${FOLDER}/${name}`,
    version: "1-1",
    current,
    revision: current === null ? null : `rev-${name}`,
    backup,
    error,
  };
}

function previewOf(
  samples: CaptionBackupCompareSample[],
  extra: Partial<RestoreCaptionsPreviewResponse> = {},
): RestoreCaptionsPreviewResponse {
  const missing = samples.filter((entry) => entry.current === null && !entry.error).length;
  return {
    total: samples.length,
    changed: samples.length - missing,
    missing,
    unchanged: 0,
    unchanged_paths: [],
    orphaned: 0,
    updated_at: null,
    samples,
    ...extra,
  };
}

const MIXED = previewOf(
  [
    sample("dog.png", "a blue dog", "a red dog"),
    sample("lake.png", null, "a calm lake"),
    sample("tree.png", null, "an oak tree", "Could not read the current caption"),
  ],
  { total: 6, unchanged: 2, orphaned: 1 },
);

function renderDialog(selectedPaths?: string[], canRestoreOne = false) {
  const onConfirm = vi.fn<() => void>();
  const onCancel = vi.fn<() => void>();
  renderWithQueryClient(
    <RestoreCaptionsDialog
      scope={{ itemCount: 4, folderLabel: "Photos", kind: "folder" as const }}
      folderPath={FOLDER}
      selectedPaths={selectedPaths}
      canRestoreOne={canRestoreOne}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  return { onConfirm, onCancel };
}

function pressEnter(target: Element) {
  // Past the grace period that ignores the Enter which opened the dialog.
  const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
  try {
    fireEvent.keyDown(target, { key: "Enter" });
  } finally {
    clock.mockRestore();
  }
}

function rows() {
  return within(screen.getByRole("list", { name: "Captions that differ from the backup" }))
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"));
}

describe("RestoreCaptionsDialog", () => {
  beforeEach(() => {
    vi.mocked(previewCaptionRestore).mockReset();
    vi.mocked(saveCaption).mockReset();
    localStorage.clear();
  });

  it("reviews every differing caption for the files in scope", async () => {
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    renderDialog([`${FOLDER}/dog.png`]);

    const dog = await screen.findByRole("listitem", { name: "dog.png" });
    expect(previewCaptionRestore).toHaveBeenCalledWith(
      FOLDER,
      [`${FOLDER}/dog.png`],
      expect.any(AbortSignal),
    );
    expect(dog.querySelector("del")).toHaveTextContent("blue");
    expect(dog.querySelector("ins")).toHaveTextContent("red");
    expect(dog.querySelector("p.caption-diff")).not.toHaveClass("caption-diff--json");
    expect(within(dog).getByText("−1").parentElement).toHaveTextContent("−1+1");
    expect(dog.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining(encodeURIComponent(`${FOLDER}/dog.png`)),
    );

    const lake = screen.getByRole("listitem", { name: "lake.png" });
    expect(within(lake).getByText("New caption")).toBeInTheDocument();
    expect(lake.querySelector("del")).toBeNull();

    const tree = screen.getByRole("listitem", { name: "tree.png" });
    expect(within(tree).getByText("Unreadable")).toBeInTheDocument();
    expect(tree).toHaveTextContent("Could not read the current caption");

    expect(
      screen.getByText("2 captions already match · 1 backup has no media and will be skipped."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore 3 captions" })).toBeEnabled();
  });

  it("narrows the list by kind and by text, and says when nothing matches", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    renderDialog();
    await screen.findByRole("listitem", { name: "dog.png" });

    const show = screen.getByRole("radiogroup", { name: "Show" });
    expect(
      within(show)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["All3", "Changed1", "New1", "Unreadable1"]);

    await user.click(within(show).getByRole("radio", { name: /New/ }));
    expect(rows()).toEqual(["lake.png"]);
    expect(screen.getByText(/Showing 1 of 3/)).toBeInTheDocument();

    await user.click(within(show).getByRole("radio", { name: /All/ }));
    await user.type(screen.getByRole("searchbox", { name: /Filter by file name/ }), "OAK");
    expect(rows()).toEqual(["tree.png"]);

    await user.type(screen.getByRole("searchbox"), "s");
    expect(screen.getByText(/No differing caption matches/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(rows()).toEqual(["dog.png", "lake.png", "tree.png"]);
  });

  it("keeps Enter and Escape in the search box from confirming or closing", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    const { onConfirm, onCancel } = renderDialog();
    const search = await screen.findByRole("searchbox");

    await user.type(search, "dog");
    pressEnter(search);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("switches to a side-by-side diff and remembers the choice", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(
      previewOf([sample("dog.png", "a blue dog", "a red dog")]),
    );
    renderDialog();
    const row = await screen.findByRole("listitem", { name: "dog.png" });
    expect(row.querySelectorAll("p.caption-diff")).toHaveLength(1);
    expect(screen.getByText("Only in the current caption")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Side by side" }));

    const [current, restored] = screen
      .getByRole("listitem", { name: "dog.png" })
      .querySelectorAll("p.caption-diff");
    expect(current).toHaveTextContent("a blue dog");
    expect(current.querySelector("ins")).toBeNull();
    expect(restored).toHaveTextContent("a red dog");
    expect(restored.querySelector("del")).toBeNull();
    expect(screen.getByText("After restore")).toBeInTheDocument();
    expect(localStorage.getItem("restore-captions-diff-layout")).toBe("split");
  });

  it("fills both sides of the side-by-side view for new and unreadable captions", async () => {
    const user = userEvent.setup();
    localStorage.setItem("restore-captions-diff-layout", "split");
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    renderDialog();

    const lake = await screen.findByRole("listitem", { name: "lake.png" });
    const [before, after] = lake.querySelectorAll("p.caption-diff");
    expect(before).toHaveTextContent("No caption");
    // A side with nothing in common is left unmarked; its panel already says what it is.
    expect(after).toHaveTextContent("a calm lake");
    expect(after.querySelector("ins")).toBeNull();

    const [unreadable, restored] = screen
      .getByRole("listitem", { name: "tree.png" })
      .querySelectorAll("p.caption-diff");
    expect(unreadable).toHaveTextContent("Could not read the current caption.");
    expect(restored).toHaveTextContent("an oak tree");

    expect(screen.getByText("Current caption")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Inline" }));
    expect(screen.queryByText("Current caption")).toBeNull();
  });

  it("shows a JSON caption's changed lines only, and restores it as written", async () => {
    const user = userEvent.setup();
    const backup = JSON.stringify({
      high_level_description: "A calm lake at dusk.",
      compositional_deconstruction: {
        background: "Pine trees on the far shore.",
        elements: [
          { type: "obj", bbox: [100, 200, 600, 400], desc: "A wooden pier" },
          { type: "obj", bbox: [500, 300, 700, 600], desc: "A small red boat" },
        ],
      },
    });
    vi.mocked(previewCaptionRestore).mockResolvedValue(
      previewOf([sample("lake.png", backup.replace("red", "blue"), backup)]),
    );
    vi.mocked(saveCaption).mockResolvedValue({} as Awaited<ReturnType<typeof saveCaption>>);
    renderDialog(undefined, true);

    const lake = await screen.findByRole("listitem", { name: "lake.png" });
    const diff = lake.querySelector("p.caption-diff");
    expect(diff?.textContent).toBe('…\n        "desc": "A small bluered boat"\n…');
    expect(diff).toHaveClass("caption-diff--json");
    expect(diff?.querySelector("del")).toHaveTextContent("blue");
    expect(diff?.querySelector("ins")).toHaveTextContent("red");
    expect(within(lake).getByText("−1").parentElement).toHaveTextContent("−1+1");

    await user.click(
      within(lake).getByRole("button", { name: "Restore the backed up caption for lake.png" }),
    );
    expect(saveCaption).toHaveBeenCalledWith(`${FOLDER}/lake.png`, backup, {
      baseRevision: "rev-lake.png",
    });
  });

  it("refuses to start a restore that would change nothing, by button or Enter", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(previewOf([], { total: 2, unchanged: 2 }));
    const { onConfirm } = renderDialog();

    expect(await screen.findByText("Every caption matches the backup")).toBeInTheDocument();
    expect(screen.getByText("2 captions already match.")).toBeInTheDocument();
    const restore = screen.getByRole("button", { name: "Restore captions" });
    expect(restore).toBeDisabled();

    await user.click(restore);
    pressEnter(screen.getByRole("alertdialog"));

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("starts the restore on Enter once something would change", async () => {
    vi.mocked(previewCaptionRestore).mockResolvedValue(
      previewOf([sample("dog.png", "a cat", "a dog")]),
    );
    const { onConfirm } = renderDialog();
    await screen.findByRole("button", { name: "Restore 1 caption" });

    pressEnter(screen.getByRole("alertdialog"));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows a loading state, then still allows a restore after the comparison fails", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(previewOf([sample("dog.png", "a cat", "a dog")]));
    const { onConfirm } = renderDialog();

    expect(
      screen.getByRole("status", { name: "Comparing with the backup..." }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Could not compare with the backup")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore captions" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("listitem", { name: "dog.png" })).toBeInTheDocument();
  });

  it("restores one caption at once and takes it off the list", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    vi.mocked(saveCaption).mockResolvedValue({} as Awaited<ReturnType<typeof saveCaption>>);
    const { onConfirm } = renderDialog(undefined, true);
    const dog = await screen.findByRole("listitem", { name: "dog.png" });

    await user.click(
      within(dog).getByRole("button", { name: "Restore the backed up caption for dog.png" }),
    );

    expect(saveCaption).toHaveBeenCalledWith(`${FOLDER}/dog.png`, "a red dog", {
      baseRevision: "rev-dog.png",
    });
    await waitFor(() => expect(rows()).toEqual(["lake.png", "tree.png"]));
    expect(screen.getByRole("button", { name: "Restore 2 captions" })).toBeEnabled();
    expect(screen.getByText(/3 captions already match/)).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();

    // The last one of its kind leaves an empty filter behind; the list falls back to all.
    await user.click(screen.getByRole("radio", { name: /New/ }));
    await user.click(
      screen.getByRole("button", { name: "Restore the backed up caption for lake.png" }),
    );
    expect(saveCaption).toHaveBeenLastCalledWith(`${FOLDER}/lake.png`, "a calm lake", {
      baseRevision: null,
    });
    await waitFor(() => expect(rows()).toEqual(["tree.png"]));
    expect(screen.getByRole("radio", { name: /All/ })).toBeChecked();
  });

  it("keeps a caption edited since the comparison and compares again", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    vi.mocked(saveCaption).mockRejectedValue(
      new ApiError(409, "The caption changed since it was loaded", "caption_conflict"),
    );
    renderDialog(undefined, true);
    const dog = await screen.findByRole("listitem", { name: "dog.png" });

    await user.click(
      within(dog).getByRole("button", { name: "Restore the backed up caption for dog.png" }),
    );

    expect(await within(dog).findByRole("alert")).toHaveTextContent(
      "The caption changed since the comparison, so it was not restored.",
    );
    expect(rows()).toEqual(["dog.png", "lake.png", "tree.png"]);
    await waitFor(() => expect(previewCaptionRestore).toHaveBeenCalledTimes(2));
  });

  it("offers no single restore unless the caller allows it", async () => {
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    renderDialog();

    const dog = await screen.findByRole("listitem", { name: "dog.png" });

    expect(within(dog).queryByRole("button", { name: /Restore the backed up/ })).toBeNull();
  });

  it("closes on Cancel without asking to discard anything", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionRestore).mockResolvedValue(MIXED);
    const { onCancel } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull();
  });
});
