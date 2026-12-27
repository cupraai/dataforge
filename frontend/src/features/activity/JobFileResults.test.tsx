import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchJobResults } from "@/entities/operation/api/jobs";
import type { Job, JobFileResult } from "@/shared/types";
import { JobFileResults } from "./JobFileResults";
import { renderWithQueryClient } from "@/test/queryClient";

vi.mock("@/entities/operation/api/jobs", () => ({
  fetchJobResults: vi.fn<typeof fetchJobResults>(),
}));

const fetchResults = vi.mocked(fetchJobResults);

const finishedJob: Job = {
  generates: false,
  finished_cleanly: true,
  undoable: false,
  id: "job-1",
  folder: "C:\\Photos",
  folder_name: "Photos",
  job_type: "auto_caption",
  status: "completed",
  effective_status: "completed",
  total: 3,
  processed: 3,
  current_file: null,
  current_name: null,
  stats: { total: 3, success: 1, write_error: 1, skipped: 1 },
  error: null,
  created_at: "2026-01-01T00:00:00Z",
  revision: 1,
  started_at: "2026-01-01T00:00:01Z",
  finished_at: "2026-01-01T00:01:00Z",
};

const results: JobFileResult[] = [
  { path: "C:\\Photos\\done.png", name: "done.png", status: "success", shared_with: [] },
  { path: "C:\\Photos\\skipped.png", name: "skipped.png", status: "skipped", shared_with: [] },
  {
    path: "C:\\Photos\\broken.png",
    name: "broken.png",
    status: "write_error",
    message: "Permission denied",
    shared_with: [],
  },
];

const cancelledJob: Job = {
  ...finishedJob,
  status: "cancelled",
  effective_status: "cancelled",
  total: 200,
  processed: 11,
  stats: { total: 200, success: 11, cancelled: 189 },
};

function makeResult(name: string, status: string): JobFileResult {
  return { path: `C:\\Photos\\${name}`, name, status, shared_with: [] };
}

beforeEach(() => {
  fetchResults.mockResolvedValue(results);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("JobFileResults", () => {
  it("lists the files by outcome, failures first, with the reason", async () => {
    renderWithQueryClient(<JobFileResults job={finishedJob} />);

    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.querySelector(".job-file-results__name")?.textContent)).toEqual([
      "broken.png",
      "done.png",
      "skipped.png",
    ]);
    expect(screen.getByRole("heading", { name: "1 failed" })).toBeInTheDocument();
    expect(within(rows[0]).queryByRole("button")).not.toBeInTheDocument();
    expect(within(rows[0]).getByText("Permission denied")).toBeInTheDocument();
    // The heading already says that the file is done.
    expect(rows[1]).toHaveTextContent(/^done\.png$/);
  });

  it("opens a file from its row", async () => {
    const user = userEvent.setup();
    const onOpenItem = vi.fn<(path: string) => void>();
    renderWithQueryClient(<JobFileResults job={finishedJob} onOpenItem={onOpenItem} />);

    await user.click(await screen.findByRole("button", { name: "broken.png" }));

    expect(onOpenItem).toHaveBeenCalledWith("C:\\Photos\\broken.png");
  });

  it("counts every file a cancel left unrun, not just the interrupted one", async () => {
    const done = Array.from({ length: 11 }, (_, index) =>
      makeResult(`done-${index}.png`, "success"),
    );
    fetchResults.mockResolvedValue([...done, makeResult("interrupted.png", "cancelled")]);
    renderWithQueryClient(<JobFileResults job={cancelledJob} />);

    expect(await screen.findByRole("heading", { name: "189 not run" })).toBeInTheDocument();
    expect(screen.getByText("interrupted.png")).toBeInTheDocument();
    expect(screen.getByText("188 more never started.")).toBeInTheDocument();
  });

  it("names the unrun files when the cancel landed between them", async () => {
    fetchResults.mockResolvedValue([]);
    renderWithQueryClient(
      <JobFileResults job={{ ...cancelledJob, stats: { total: 189, cancelled: 189 } }} />,
    );

    expect(await screen.findByText("189 files never started.")).toBeInTheDocument();
    expect(screen.queryByText(/recorded no per-file results/)).not.toBeInTheDocument();
  });

  it("says so when a job's results are gone", async () => {
    fetchResults.mockRejectedValue(new Error("Job not found"));
    renderWithQueryClient(<JobFileResults job={finishedJob} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("no longer stored");
  });
});
