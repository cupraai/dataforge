import { useEffect, useState, type ComponentProps } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as folderApi from "@/entities/folder/api/folderContents";
import type { ReviewQueueId } from "@/entities/navigation/folderHistory";
import * as captionsApi from "@/entities/caption/api/captions";
import * as candidatesApi from "@/entities/comfy/comfyCandidates";
import * as duplicatesApi from "@/features/review/duplicates";
import * as mediaApi from "@/entities/asset/api/media";
import * as qualityApi from "@/entities/asset/api/quality";
import { FolderReviewView } from "@/workspaces/review/FolderReviewView";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import type {
  CaptionSaveResponse,
  ComfyCandidateStateResponse,
  DuplicateGroup,
  GalleryItem,
  OperationId,
} from "@/shared/types";
import { HOME_PATH, homeFolder, mediaItem, type MediaItemOverrides } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeIssueItem(name: string, description: string, fixes: string[], rules: string[] = []) {
  return mediaItem(name, HOME_PATH, {
    file: { width: 1640, height: 920, size: 2_500_000 },
    caption: {
      description: description,
      has_description: Boolean(description),
      has_caption_file: true,
      status: "text",
      revision: `rev-${name}`,
    },
    review: { has_issue_file: true, issue_fixes: fixes, rule_findings: rules },
  });
}

function makeQualityItem(
  name: string,
  findings: GalleryItem["review"]["quality_findings"],
  extra: MediaItemOverrides = {},
) {
  return mediaItem(name, HOME_PATH, {
    ...extra,
    file: { width: 1280, height: 720, size: 1_200_000, ...extra.file },
    review: { quality_findings: findings, ...extra.review },
  });
}

function renderReview(props: Partial<ComponentProps<typeof FolderReviewView>> = {}) {
  const initialItems = [...(props.allItems ?? props.items ?? [])];
  installMockBackend({
    folderByPath: {
      undefined: { ...homeFolder, items: initialItems, item_count: initialItems.length },
      [HOME_PATH]: { ...homeFolder, items: initialItems, item_count: initialItems.length },
    },
  });
  const onSelectQueue = props.onSelectQueue ?? vi.fn<(queue: ReviewQueueId) => void>();
  const onEditItem = props.onEditItem ?? vi.fn<(item: GalleryItem) => void>();
  const onRequestJob = props.onRequestJob ?? vi.fn<(jobType: OperationId) => void>();
  const onItemsDeleted = props.onItemsDeleted ?? vi.fn<(paths: string[]) => void>();
  const onRefreshFolder = props.onRefreshFolder ?? vi.fn<() => void>();
  /** Stands in for a changed folder listing. */
  const listing = { replace: (_items: GalleryItem[]) => {} };

  function Harness() {
    const [items, setItems] = useState<GalleryItem[]>(() => [...(props.items ?? [])]);
    useEffect(() => {
      listing.replace = setItems;
    }, []);
    const [activeQueue, setActiveQueue] = useState<ReviewQueueId | undefined>(props.queue);
    const counts: Record<ReviewQueueId, number> = {
      issues: items.filter((item) => item.review.has_issue_file).length,
      duplicates:
        props.counts?.duplicates ?? items.filter((item) => item.review.has_duplicate_file).length,
      quality: items.filter((item) => item.review.quality_findings.length > 0).length,
      candidates:
        props.counts?.candidates ?? items.filter((item) => item.candidate.has_candidate).length,
    };

    const handleCaptionSaved = (path: string, update: CaptionSaveResponse) => {
      props.onCaptionSaved?.(path, update);
      setItems((current) =>
        current.map((item) =>
          item.file.path === path
            ? {
                ...item,
                caption: {
                  ...item.caption,
                  description: update.description,
                  has_description: update.has_description,
                  revision: update.caption_revision,
                },
                review: {
                  ...item.review,
                  has_issue_file: update.has_issue_file,
                  issue_fixes: update.issue_fixes,
                  rule_findings: update.rule_findings,
                },
              }
            : item,
        ),
      );
    };

    return (
      <NotificationsProvider>
        <FolderReviewView
          folderPath={HOME_PATH}
          allItems={props.allItems ?? items}
          items={items}
          queue={activeQueue}
          counts={counts}
          onSelectQueue={(next) => {
            onSelectQueue(next);
            setActiveQueue(next);
          }}
          onCaptionSaved={handleCaptionSaved}
          onItemsDeleted={onItemsDeleted}
          onRefreshFolder={onRefreshFolder}
          onEditItem={onEditItem}
          onRequestJob={onRequestJob}
          scope={props.scope}
          folderCount={props.folderCount}
          onShowAll={props.onShowAll}
          reviewPaths={props.reviewPaths}
          focusPath={props.focusPath}
          onConsumeFocusPath={props.onConsumeFocusPath}
          suspended={props.suspended}
        />
      </NotificationsProvider>
    );
  }

  return {
    ...renderWithQueryClient(<Harness />),
    onSelectQueue,
    onEditItem,
    onRequestJob,
    onItemsDeleted,
    onRefreshFolder,
    listing,
  };
}

function stubWorkflowCheck() {
  vi.spyOn(captionsApi, "fetchComfyWorkflow").mockResolvedValue({ has_workflow: false });
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("FolderReviewView", () => {
  describe("Caption issues queue", () => {
    it("resolves with Ctrl+Enter from inside the caption editor, steps with arrows, and shows Queue cleared", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const first = makeIssueItem(
        "ridge_020.png",
        "Snowy peaks at sunset with warm orange light.",
        ['Replace "at sunset" with midday lighting.'],
        ['Avoid repeated word "peaks".'],
      );
      const second = makeIssueItem("night_007.jpg", "Northern lights over a quiet lake.", [
        'Clarify "quiet lake".',
      ]);

      const saveSpy = vi
        .spyOn(captionsApi, "saveCaption")
        .mockImplementation(async (path, text) => ({
          description: text,
          has_description: Boolean(text),
          has_caption_file: true,
          caption_status: "text",
          caption_revision: "rev-saved",
          caption_read_error: null,
          caption_extension: ".txt",
          caption_file: path.replace(/\.[^.]+$/, ".txt"),
          issue_fixes: [],
          rule_findings: [],
          has_issue_file: false,
        }));

      const onRequestJob = vi.fn<(jobType: OperationId) => void>();
      renderReview({
        items: [first, second],
        queue: "issues",
        counts: { issues: 2, duplicates: 0, quality: 1, candidates: 0 },
        onRequestJob,
      });

      expect(screen.getByRole("heading", { name: "ridge_020.png" })).toBeInTheDocument();
      const verifySource = screen.getByText("Verify captions");
      const ruleSource = screen.getByText("Caption rule");
      expect(verifySource).toBeInTheDocument();
      expect(ruleSource).toBeInTheDocument();
      expect(
        verifySource.closest("li")?.querySelector(".lucide-message-square-exclamation-point"),
      ).not.toBeNull();
      expect(
        ruleSource.closest("li")?.querySelector(".lucide-message-square-squiggle"),
      ).not.toBeNull();
      expect(screen.getByText("1 of 2")).toBeInTheDocument();

      // Arrow keys navigate the queue when focus is not in the editor.
      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("heading", { name: "night_007.jpg" })).toBeInTheDocument();
      expect(screen.getByText("2 of 2")).toBeInTheDocument();
      await user.keyboard("{Home}");
      expect(screen.getByRole("heading", { name: "ridge_020.png" })).toBeInTheDocument();

      // Editing then pressing Ctrl+Enter resolves and advances to the second item.
      const editor = screen.getByLabelText("Caption for ridge_020.png");
      await user.clear(editor);
      await user.type(editor, "Snowy peaks under midday light.");
      await user.keyboard("{Control>}{Enter}{/Control}");

      await waitFor(() => {
        expect(saveSpy).toHaveBeenCalledWith(first.file.path, "Snowy peaks under midday light.", {
          baseRevision: "rev-ridge_020.png",
          resolveIssue: true,
        });
      });

      expect(await screen.findByRole("heading", { name: "night_007.jpg" })).toBeInTheDocument();
      expect(screen.getByText("1 of 1")).toBeInTheDocument();

      // Resolve the final item to reach "Queue cleared".
      await user.keyboard("{Control>}{Enter}{/Control}");
      expect(await screen.findByText("Queue cleared")).toBeInTheDocument();
      expect(screen.getByText("2 decisions made in this session.")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Verify captions..." }));
      expect(onRequestJob).toHaveBeenCalledWith("verify_captions");
    });

    it("guards unsaved caption edits before stepping to another file", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const first = makeIssueItem("a.png", "Original text", ['Fix "Original".']);
      const second = makeIssueItem("b.png", "Second text", ['Fix "Second".']);

      renderReview({ items: [first, second], queue: "issues" });

      const editor = screen.getByLabelText("Caption for a.png");
      await user.type(editor, " edited");
      await user.click(screen.getByRole("button", { name: "Skip" }));

      const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
      await user.click(within(prompt).getByRole("button", { name: "Keep editing" }));
      expect(screen.getByRole("heading", { name: "a.png" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Skip" }));
      const promptAgain = await screen.findByRole("alertdialog", { name: "Discard changes?" });
      await user.click(within(promptAgain).getByRole("button", { name: "Discard" }));
      expect(await screen.findByRole("heading", { name: "b.png" })).toBeInTheDocument();
    });

    it("never applies rapid Ctrl+Enter presses to the next issue while saving", async () => {
      stubWorkflowCheck();
      const first = makeIssueItem("one.png", "First", ['Fix "First".']);
      const second = makeIssueItem("two.png", "Second", ['Fix "Second".']);
      const pendingSave = deferred<CaptionSaveResponse>();
      const saveSpy = vi.spyOn(captionsApi, "saveCaption").mockReturnValue(pendingSave.promise);

      renderReview({ items: [first, second], queue: "issues" });

      // Fire three rapid Ctrl+Enter events (including a key repeat) before the first save resolves.
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true, repeat: true });
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });

      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledWith(first.file.path, "First", expect.any(Object));

      await act(async () => {
        pendingSave.resolve({
          description: "First",
          has_description: true,
          has_caption_file: true,
          caption_status: "text",
          caption_revision: "rev-2",
          caption_read_error: null,
          caption_extension: ".txt",
          caption_file: `${HOME_PATH}\\one.txt`,
          issue_fixes: [],
          rule_findings: [],
          has_issue_file: false,
        });
      });

      expect(await screen.findByRole("heading", { name: "two.png" })).toBeInTheDocument();
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("Duplicates queue", () => {
    function makeDuplicateGroups(): DuplicateGroup[] {
      const large = mediaItem("inlet_007.png", HOME_PATH, {
        file: { width: 1920, height: 1280, size: 4_100_000 },
        caption: { description: "Sunset over the mountain ridge and bay", has_description: true },
        review: { has_duplicate_file: true, duplicate_group: "g1" },
      });
      const small = mediaItem("inlet_004_crop.jpg", HOME_PATH, {
        file: { width: 1536, height: 1024, size: 395_000 },
        caption: { description: "Sunset over the mountain ridge and bay", has_description: true },
        review: { has_duplicate_file: true, duplicate_group: "g1" },
      });
      const secondA = mediaItem("ridge_a.jpg", HOME_PATH, {
        file: { width: 1200, height: 800, size: 900_000 },
        caption: { description: "Morning mist across snowy peaks", has_description: true },
        review: { has_duplicate_file: true, duplicate_group: "g2" },
      });
      const secondB = mediaItem("ridge_b.jpg", HOME_PATH, {
        file: { width: 1000, height: 600, size: 500_000 },
        caption: { description: "Evening fog across rocky cliffs", has_description: true },
        review: { has_duplicate_file: true, duplicate_group: "g2" },
      });
      return [
        { group: "g1", max_distance: 0, threshold: "exact", members: [small, large] },
        { group: "g2", max_distance: 1, threshold: "near", members: [secondA, secondB] },
      ];
    }

    it("drops a group that a new scan no longer finds", async () => {
      stubWorkflowCheck();
      const [first, second] = makeDuplicateGroups();
      const found = (groups: DuplicateGroup[]) => ({
        folder: HOME_PATH,
        groups,
        stale: [],
        deletes_to_trash: true,
      });
      const fetchSpy = vi
        .spyOn(duplicatesApi, "fetchDuplicateGroups")
        .mockResolvedValue(found([first, second]));
      const items = [...first.members, ...second.members];
      const { listing } = renderReview({ items, queue: "duplicates" });
      expect(await screen.findByText("1 of 2")).toBeInTheDocument();

      fetchSpy.mockResolvedValue(found([first]));
      act(() =>
        listing.replace(
          items.map((item) =>
            item.review.duplicate_group === "g2"
              ? {
                  ...item,
                  review: { ...item.review, duplicate_group: null, has_duplicate_file: false },
                }
              : item,
          ),
        ),
      );

      expect(await screen.findByText("1 of 1")).toBeInTheDocument();
    });

    it("sorts largest-first, picks keeper with digit keys, shows Same caption or diff, and resolves with Ctrl+Enter", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const groups = makeDuplicateGroups();
      vi.spyOn(duplicatesApi, "fetchDuplicateGroups").mockResolvedValue({
        folder: HOME_PATH,
        groups,
        stale: [],
        deletes_to_trash: true,
      });
      const resolveSpy = vi.spyOn(duplicatesApi, "resolveDuplicateGroup").mockResolvedValue({
        kept: `${HOME_PATH}\\inlet_004_crop.jpg`,
        deleted: [`${HOME_PATH}\\inlet_007.png`],
        failed: [],
        deletes: [
          {
            path: `${HOME_PATH}\\inlet_007.png`,
            deleted: ["inlet_007.png"],
            retained: [],
            recycled: [`${HOME_PATH}\\inlet_007.png`],
          },
        ],
      });
      const dismissSpy = vi.spyOn(duplicatesApi, "dismissDuplicateGroup").mockResolvedValue({
        cleared: [],
        failed: [],
      });

      renderReview({
        queue: "duplicates",
        counts: { issues: 0, duplicates: 2, quality: 0, candidates: 0 },
      });

      // Largest file is sorted first and checked by default.
      const radios = await screen.findAllByRole("radio");
      expect(radios[0]).toHaveAccessibleName(/inlet_007\.png/);
      expect(radios[0]).toHaveAttribute("aria-checked", "true");
      expect(screen.getByText("Same caption")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Keep 1, delete 1/ })).toBeInTheDocument();

      // Press "2" to pick the second file, then Ctrl+Enter to resolve.
      await user.keyboard("2");
      expect(radios[1]).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("button", { name: /Keep 2, delete 1/ })).toBeInTheDocument();

      await user.keyboard("{Control>}{Enter}{/Control}");
      await waitFor(() => {
        expect(resolveSpy).toHaveBeenCalledWith(`${HOME_PATH}\\inlet_004_crop.jpg`, [
          `${HOME_PATH}\\inlet_007.png`,
        ]);
      });

      // Second group has differing captions -> shows Caption difference instead of Same caption.
      expect(await screen.findByRole("heading", { name: "ridge_a.jpg" })).toBeInTheDocument();
      expect(screen.getByText("Caption difference")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Keep all" }));
      await waitFor(() => {
        expect(dismissSpy).toHaveBeenCalledWith([
          `${HOME_PATH}\\ridge_a.jpg`,
          `${HOME_PATH}\\ridge_b.jpg`,
        ]);
      });
    });

    it("asks for confirmation before permanent deletion when the drive has no trash, and guards rapid Ctrl+Enter", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const groups = makeDuplicateGroups();
      vi.spyOn(duplicatesApi, "fetchDuplicateGroups").mockResolvedValue({
        folder: HOME_PATH,
        groups,
        stale: [],
        deletes_to_trash: false,
      });
      const pendingResolve =
        deferred<Awaited<ReturnType<typeof duplicatesApi.resolveDuplicateGroup>>>();
      const resolveSpy = vi
        .spyOn(duplicatesApi, "resolveDuplicateGroup")
        .mockReturnValue(pendingResolve.promise);

      renderReview({
        queue: "duplicates",
        counts: { issues: 0, duplicates: 2, quality: 0, candidates: 0 },
      });
      await screen.findAllByRole("radio");

      await user.keyboard("{Control>}{Enter}{/Control}");
      const confirm = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
      await user.click(within(confirm).getByRole("button", { name: "Delete permanently" }));

      // Rapid follow-up Ctrl+Enter while pending must not open confirm or resolve group 2.
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      expect(resolveSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        pendingResolve.resolve({
          kept: `${HOME_PATH}\\inlet_007.png`,
          deleted: [`${HOME_PATH}\\inlet_004_crop.jpg`],
          failed: [],
          deletes: [],
        });
      });

      expect(await screen.findByRole("heading", { name: "ridge_a.jpg" })).toBeInTheDocument();
      expect(resolveSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("Quality queue", () => {
    it("opens the editor on E, keeps on Ctrl+Enter, deletes with confirmation, and guards rapid keys", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const first = makeQualityItem("dark_shot.png", [
        { check: "dark", severity: "warning", message: "The image is very dark." },
      ]);
      const second = makeQualityItem("broken.png", [
        { check: "low_resolution", severity: "error", message: "Below 1 MP training size." },
      ]);

      const pendingDismiss = deferred<{ cleared: string[]; failed: string[] }>();
      const dismissSpy = vi
        .spyOn(qualityApi, "dismissQualityFindings")
        .mockReturnValue(pendingDismiss.promise);
      const deleteSpy = vi.spyOn(mediaApi, "deleteMedia").mockResolvedValue({
        path: second.file.path,
        deleted: ["broken.png"],
        retained: [],
        recycled: [second.file.path],
      });
      const onEditItem = vi.fn<(item: GalleryItem) => void>();

      renderReview({
        items: [first, second],
        queue: "quality",
        onEditItem,
      });

      expect(screen.getByRole("heading", { name: "dark_shot.png" })).toBeInTheDocument();
      expect(screen.getByText("The image is very dark.")).toBeInTheDocument();

      // Pressing E triggers Fix in the editor.
      await user.keyboard("e");
      expect(onEditItem).toHaveBeenCalledWith(first, second);

      // Rapid Ctrl+Enter only dismisses the first file.
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      expect(dismissSpy).toHaveBeenCalledTimes(1);
      expect(dismissSpy).toHaveBeenCalledWith([first.file.path]);

      await act(async () => {
        pendingDismiss.resolve({ cleared: [first.file.path], failed: [] });
      });

      expect(await screen.findByRole("heading", { name: "broken.png" })).toBeInTheDocument();

      // Delete key opens confirmation dialog.
      await user.keyboard("{Delete}");
      const confirm = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
      await user.click(within(confirm).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(second.file.path));
      expect(await screen.findByText("Queue cleared")).toBeInTheDocument();
    });
  });

  describe("Candidates queue", () => {
    function setupCandidates(firstEdited = false) {
      const sourceA = mediaItem("lake_009.png", HOME_PATH, {
        file: { width: 1024, height: 576, size: 1_200_000 },
        edit: { has_backup: firstEdited },
        candidate: { has_candidate: true, name: "lake_009.png" },
      });
      const sourceB = mediaItem("inlet_008.jpg", HOME_PATH, {
        file: { width: 1024, height: 576, size: 980_000 },
        candidate: { has_candidate: true, name: "inlet_008.jpg" },
      });
      const staging = `${HOME_PATH}\\staging`;
      const candA = mediaItem("lake_009.png", staging, {
        file: { width: 2048, height: 1152, size: 4_800_000 },
      });
      const candB = mediaItem("inlet_008.jpg", staging, {
        file: { width: 2048, height: 1152, size: 4_200_000 },
      });

      vi.spyOn(folderApi, "fetchFolder").mockResolvedValue({
        path: staging,
        parent: HOME_PATH,
        home: HOME_PATH,
        breadcrumbs: [],
        subfolders: [],
        items: [candA, candB],
        item_count: 2,
        subfolder_count: 0,
        orphaned_candidate_count: 0,
        revision: 1,
        has_sysprompt: false,
        sysprompt_applies: false,
        has_caption_rules: false,
        has_caption_backup: false,
        note: "",
      });

      vi.spyOn(candidatesApi, "fetchCandidateState").mockImplementation(
        async (path): Promise<ComfyCandidateStateResponse> => ({
          path,
          candidate_path: `${staging}\\${path.split("\\").pop()}`,
          has_candidate: true,
          preset: "Upscale Qwen 2.1",
          prompt_id: null,
          seed: null,
          difference_percent: 3.5,
          frame_rate: null,
          source_frame_rate: null,
          frame_count: null,
          source_frame_count: null,
          duration_seconds: null,
          source_duration_seconds: null,
          length_mismatch: false,
          dropped_audio: false,
          created_at: null,
        }),
      );

      return { sourceA, sourceB };
    }

    it("shows Replaces the source for good, supports Space hold-to-flip, Ctrl+Enter accept, Ctrl+Backspace reject, and guards fast keypresses", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const { sourceA, sourceB } = setupCandidates(false);

      const pendingAccept = deferred<Awaited<ReturnType<typeof candidatesApi.acceptCandidate>>>();
      const acceptSpy = vi
        .spyOn(candidatesApi, "acceptCandidate")
        .mockReturnValue(pendingAccept.promise);
      const rejectSpy = vi.spyOn(candidatesApi, "rejectCandidate").mockResolvedValue({
        path: sourceB.file.path,
        accepted: false,
        size: 980_000,
        modified_at: new Date().toISOString(),
      });

      renderReview({
        allItems: [sourceA, sourceB],
        items: [sourceA, sourceB],
        queue: "candidates",
        counts: { issues: 0, duplicates: 0, quality: 0, candidates: 2 },
      });

      expect(await screen.findByRole("heading", { name: "lake_009.png" })).toBeInTheDocument();
      expect(screen.getByText("Replaces the source for good.")).toBeInTheDocument();
      expect(await screen.findByText("Upscale Qwen 2.1")).toBeInTheDocument();
      expect(screen.getByText("2.0× (4.0× pixels)")).toBeInTheDocument();
      const keepMetaCheckbox = screen.getByRole("checkbox", { name: /Keep original metadata/ });
      expect(keepMetaCheckbox).toBeChecked();

      // Holding Space flips Slider to show "Now" (clip reveals 100%) and releases on keyup.
      const sliderStage = document.querySelector<HTMLElement>(".review-compare--slide");
      expect(sliderStage).not.toBeNull();
      fireEvent.keyDown(window, { key: " " });
      expect(sliderStage?.style.getPropertyValue("--x")).toBe("100%");
      fireEvent.keyUp(window, { key: " " });
      expect(sliderStage?.style.getPropertyValue("--x")).toBe("50%");

      // Fire Ctrl+Enter followed immediately by Ctrl+Backspace while accept is still in flight.
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(window, { key: "Backspace", ctrlKey: true });
      expect(acceptSpy).toHaveBeenCalledTimes(1);
      expect(rejectSpy).not.toHaveBeenCalled();

      await act(async () => {
        pendingAccept.resolve({
          path: sourceA.file.path,
          accepted: true,
          size: 4_800_000,
          modified_at: new Date().toISOString(),
        });
      });

      expect(await screen.findByRole("heading", { name: "inlet_008.jpg" })).toBeInTheDocument();

      // Ctrl+Backspace rejects the second candidate.
      await user.keyboard("{Control>}{Backspace}{/Control}");
      await waitFor(() => expect(rejectSpy).toHaveBeenCalledWith(sourceB.file.path));
    });

    it("moves on after a result in another format, and shows a later result for the same file", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const { sourceA, sourceB } = setupCandidates();
      const fetchSpy = vi.mocked(folderApi.fetchFolder);
      const staged = await folderApi.fetchFolder("staging");
      const [candA, candB] = staged.items;
      const source: GalleryItem = {
        ...sourceA,
        file: { ...sourceA.file, name: "lake_009.webp", path: `${HOME_PATH}\\lake_009.webp` },
      };
      // Accepting a PNG over a WebP renames the file, so its path is no longer in the listing.
      const accepted: GalleryItem = {
        ...sourceA,
        candidate: { has_candidate: false, name: null },
      };
      vi.spyOn(candidatesApi, "acceptCandidate").mockResolvedValue({
        path: accepted.file.path,
        accepted: true,
        size: 4_800_000,
        modified_at: new Date().toISOString(),
      });
      const { listing } = renderReview({
        items: [source, sourceB],
        queue: "candidates",
        onRefreshFolder: () => {
          fetchSpy.mockResolvedValue({ ...staged, items: [candB] });
          listing.replace([accepted, sourceB]);
        },
      });
      expect(await screen.findByRole("heading", { name: "lake_009.webp" })).toBeInTheDocument();

      await user.keyboard("{Control>}{Enter}{/Control}");

      expect(await screen.findByRole("heading", { name: "inlet_008.jpg" })).toBeInTheDocument();
      expect(screen.getByText("1 of 1")).toBeInTheDocument();
      expect(screen.queryByText("Original file missing")).not.toBeInTheDocument();

      fetchSpy.mockResolvedValue({ ...staged, items: [candA, candB] });
      act(() => listing.replace([sourceA, sourceB]));
      expect(await screen.findByText(/ of 2$/)).toBeInTheDocument();
    });

    it("warns and asks for confirmation before accepting a candidate over an edited file", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const { sourceA, sourceB } = setupCandidates(true);
      const acceptSpy = vi.spyOn(candidatesApi, "acceptCandidate").mockResolvedValue({
        path: sourceA.file.path,
        accepted: true,
        size: 4_800_000,
        modified_at: new Date().toISOString(),
      });

      renderReview({
        allItems: [sourceA, sourceB],
        items: [sourceA, sourceB],
        queue: "candidates",
        counts: { issues: 0, duplicates: 0, quality: 0, candidates: 2 },
      });

      expect(await screen.findByText("This file has an edit")).toBeInTheDocument();
      await user.keyboard("{Control>}{Enter}{/Control}");

      const confirm = await screen.findByRole("alertdialog", {
        name: "Discard the edit and accept?",
      });
      await user.click(within(confirm).getByRole("button", { name: "Discard edit and accept" }));

      await waitFor(() => expect(acceptSpy).toHaveBeenCalledWith(sourceA.file.path, true, true));
    });

    it("drops stale focus on a side-by-side image container when stepping with arrow keys", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const { sourceA, sourceB } = setupCandidates(false);

      renderReview({
        allItems: [sourceA, sourceB],
        items: [sourceA, sourceB],
        queue: "candidates",
        counts: { issues: 0, duplicates: 0, quality: 0, candidates: 2 },
      });

      expect(await screen.findByRole("heading", { name: "lake_009.png" })).toBeInTheDocument();
      await user.click(screen.getByRole("radio", { name: "Side by side" }));
      const zoomBox = screen.getAllByRole("button", { name: "Zoom in lake_009.png" })[0];
      act(() => zoomBox.focus());
      expect(zoomBox).toHaveFocus();

      await user.keyboard("{ArrowRight}");
      expect(await screen.findByRole("heading", { name: "inlet_008.jpg" })).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Zoom in inlet_008.jpg" })[0]).not.toHaveFocus();
    });

    it("remembers the chosen comparison mode across remounts and ignores invalid stored values", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const { sourceA, sourceB } = setupCandidates(false);
      const props = {
        allItems: [sourceA, sourceB],
        items: [sourceA, sourceB],
        queue: "candidates" as const,
        counts: { issues: 0, duplicates: 0, quality: 0, candidates: 2 },
      };

      localStorage.setItem("review-candidate-compare-mode", "unknown");
      const first = renderReview(props);

      expect(await screen.findByRole("heading", { name: "lake_009.png" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Slider" })).toBeChecked();

      await user.click(screen.getByRole("radio", { name: "Side by side" }));
      expect(localStorage.getItem("review-candidate-compare-mode")).toBe("side");
      first.unmount();

      const second = renderReview(props);
      expect(await screen.findByRole("heading", { name: "lake_009.png" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Side by side" })).toBeChecked();

      await user.click(screen.getByRole("radio", { name: "Flip" }));
      expect(localStorage.getItem("review-candidate-compare-mode")).toBe("hold");
      second.unmount();

      renderReview(props);
      expect(await screen.findByRole("heading", { name: "lake_009.png" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Flip" })).toBeChecked();
    });

    it("keeps the remembered image compare mode after stepping past a video candidate", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const staging = `${HOME_PATH}\\staging`;
      const sourceVideo = mediaItem("clip_001.mp4", HOME_PATH, {
        file: { media_type: "video", width: 1280, height: 720, size: 5_000_000, duration: 4 },
        candidate: { has_candidate: true, name: "clip_001.mp4" },
      });
      const sourceImage = mediaItem("still_002.png", HOME_PATH, {
        file: { width: 1024, height: 576, size: 1_200_000 },
        candidate: { has_candidate: true, name: "still_002.png" },
      });
      const candVideo = mediaItem("clip_001.mp4", staging, {
        file: { media_type: "video", width: 1280, height: 720, size: 6_000_000, duration: 4 },
      });
      const candImage = mediaItem("still_002.png", staging, {
        file: { width: 2048, height: 1152, size: 4_800_000 },
      });

      vi.spyOn(folderApi, "fetchFolder").mockResolvedValue({
        path: staging,
        parent: HOME_PATH,
        home: HOME_PATH,
        breadcrumbs: [],
        subfolders: [],
        items: [candVideo, candImage],
        item_count: 2,
        subfolder_count: 0,
        orphaned_candidate_count: 0,
        revision: 1,
        has_sysprompt: false,
        sysprompt_applies: false,
        has_caption_rules: false,
        has_caption_backup: false,
        note: "",
      });
      vi.spyOn(candidatesApi, "fetchCandidateState").mockResolvedValue({
        path: sourceVideo.file.path,
        candidate_path: candVideo.file.path,
        has_candidate: true,
        preset: "Upscale",
        prompt_id: null,
        seed: null,
        difference_percent: 2.0,
        frame_rate: null,
        source_frame_rate: null,
        frame_count: null,
        source_frame_count: null,
        duration_seconds: null,
        source_duration_seconds: null,
        length_mismatch: false,
        dropped_audio: false,
        created_at: null,
      });

      localStorage.setItem("review-candidate-compare-mode", "hold");
      renderReview({
        allItems: [sourceVideo, sourceImage],
        items: [sourceVideo, sourceImage],
        queue: "candidates",
        counts: { issues: 0, duplicates: 0, quality: 0, candidates: 2 },
      });

      expect(await screen.findByRole("heading", { name: "clip_001.mp4" })).toBeInTheDocument();
      expect(screen.queryByRole("radiogroup", { name: "Comparison" })).not.toBeInTheDocument();

      await user.keyboard("{ArrowRight}");
      expect(await screen.findByRole("heading", { name: "still_002.png" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Flip" })).toBeChecked();
    });

    it("hides accept-only controls and shows preset or orphan fallback for orphaned candidates", async () => {
      stubWorkflowCheck();
      const user = userEvent.setup();
      const staging = `${HOME_PATH}\\staging`;
      const orphanWithPreset = mediaItem("orphan.jpg", staging, {
        file: { width: 1280, height: 720, size: 800_000 },
        candidate: { preset: "example_lanczos_2x" },
      });
      const orphanWithoutPreset = mediaItem("bare.jpg", staging, {
        file: { width: 640, height: 480, size: 200_000 },
      });

      vi.spyOn(folderApi, "fetchFolder").mockResolvedValue({
        path: staging,
        parent: HOME_PATH,
        home: HOME_PATH,
        breadcrumbs: [],
        subfolders: [],
        items: [orphanWithPreset, orphanWithoutPreset],
        item_count: 2,
        subfolder_count: 0,
        orphaned_candidate_count: 0,
        revision: 1,
        has_sysprompt: false,
        sysprompt_applies: false,
        has_caption_rules: false,
        has_caption_backup: false,
        note: "",
      });

      renderReview({
        allItems: [],
        items: [],
        queue: "candidates",
        counts: { issues: 0, duplicates: 0, quality: 0, candidates: 2 },
      });

      expect(await screen.findByRole("heading", { name: "orphan.jpg" })).toBeInTheDocument();
      const sidebar = screen.getByRole("complementary", { name: "Queues" });
      expect(within(sidebar).getByText("example_lanczos_2x")).toBeInTheDocument();
      expect(within(sidebar).getByText("Original file missing")).toBeInTheDocument();
      expect(within(sidebar).queryByText("Pending candidate")).not.toBeInTheDocument();

      // Right panel shows preset from staged sidecar, hides Keep original metadata, omits accept note.
      expect(screen.getAllByText("example_lanczos_2x")).toHaveLength(2);
      expect(
        screen.queryByRole("checkbox", { name: /Keep original metadata/ }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Replaces the source for good.")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Accept result/ })).toBeDisabled();
      expect(screen.getByRole("button", { name: /Reject/ })).toBeEnabled();

      await user.keyboard("{ArrowRight}");
      expect(await screen.findByRole("heading", { name: "bare.jpg" })).toBeInTheDocument();
      expect(
        screen.queryByRole("checkbox", { name: /Keep original metadata/ }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Replaces the source for good.")).not.toBeInTheDocument();
    });
  });

  it("offers Next queue when another queue still has items", async () => {
    stubWorkflowCheck();
    const user = userEvent.setup();
    const qualityItem = makeQualityItem("soft.png", [
      { check: "soft", severity: "warning", message: "Image looks soft." },
    ]);

    renderReview({
      items: [qualityItem],
      queue: "issues",
    });

    expect(screen.getByText("No caption issues")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next queue" }));
    expect(await screen.findByRole("heading", { name: "soft.png" })).toBeInTheDocument();
  });

  it("shows selected and total folder file counts in the sidebar even when no findings are hidden", async () => {
    stubWorkflowCheck();
    const user = userEvent.setup();
    const selectedItems = Array.from({ length: 22 }, (_, idx) =>
      makeIssueItem(`sel_${idx + 1}.png`, "Caption", ['Fix "Caption".']),
    );
    const unselectedItems = Array.from({ length: 5 }, (_, idx) =>
      mediaItem(`plain_${idx + 1}.png`, HOME_PATH),
    );
    const onShowAll = vi.fn<() => void>();

    renderReview({
      allItems: [...selectedItems, ...unselectedItems],
      items: selectedItems,
      scope: { kind: "selected", fileCount: selectedItems.length },
      folderCount: undefined,
      onShowAll,
      queue: "issues",
    });

    const sidebar = screen.getByRole("complementary", { name: "Queues" });
    expect(within(sidebar).getByText("Selected files: 22 of 27")).toBeInTheDocument();
    await user.click(within(sidebar).getByRole("button", { name: "Show all" }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });

  it("shows scoped file counts in the sidebar while keeping hidden finding counts in the empty state", () => {
    stubWorkflowCheck();
    const selectedFlagged = makeIssueItem("a.png", "Caption A", ['Fix "A".']);
    const selectedClean = mediaItem("b.png", HOME_PATH);
    const unselectedFlagged = makeIssueItem("c.png", "Caption C", ['Fix "C".']);
    const unselectedCleanA = mediaItem("d.png", HOME_PATH);
    const unselectedCleanB = mediaItem("e.png", HOME_PATH);
    const onShowAll = vi.fn<() => void>();

    renderReview({
      allItems: [
        selectedFlagged,
        selectedClean,
        unselectedFlagged,
        unselectedCleanA,
        unselectedCleanB,
      ],
      items: [selectedFlagged, selectedClean],
      scope: { kind: "selected", fileCount: 2 },
      folderCount: 2,
      onShowAll,
      queue: "quality",
    });

    const sidebar = screen.getByRole("complementary", { name: "Queues" });
    expect(within(sidebar).getByText("Selected files: 2 of 5")).toBeInTheDocument();
    expect(screen.getByText("1 more finding in the rest of the folder.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all 2" })).toBeInTheDocument();
  });
});
