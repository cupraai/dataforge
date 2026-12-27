import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchTrainingLoss, fetchTrainingSamples } from "@/entities/operation/api/externalJobs";
import type { ExternalJob } from "@/shared/types";
import { externalJob } from "@/test/fixtures";
import { ExternalJobCard } from "./ExternalJobCard";
import { renderWithQueryClient } from "@/test/queryClient";

vi.mock("@/entities/operation/api/externalJobs", () => ({
  fetchTrainingSamples: vi.fn<typeof fetchTrainingSamples>(),
  fetchTrainingLoss: vi.fn<typeof fetchTrainingLoss>(),
}));

const fetchSamples = vi.mocked(fetchTrainingSamples);
const fetchLoss = vi.mocked(fetchTrainingLoss);

const runningJob = externalJob({ id: "ostris-1", dataset_folder: "C:\\datasets\\landscapes" });

const queuedJob: ExternalJob = {
  ...runningJob,
  status: "queued",
  step: 0,
  stop_saves_checkpoint: false,
};

const fizgigRun = externalJob({
  provider: "fizgig",
  id: "run:0123456789ab",
  epoch: 2,
  total_epochs: 10,
  loss: 0.12345,
});

beforeEach(() => {
  fetchSamples.mockResolvedValue({ samples: [], unit: "step", position: null, available: true });
  fetchLoss.mockResolvedValue({ points: [], available: true });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("ExternalJobCard", () => {
  it("opens the run's dataset folder", async () => {
    const user = userEvent.setup();
    const onOpenFolder = vi.fn<(folderPath: string) => void>();
    renderWithQueryClient(<ExternalJobCard job={runningJob} onOpenFolder={onOpenFolder} />);

    await user.click(screen.getByText("sample_train_v1"));

    expect(onOpenFolder).toHaveBeenCalledExactlyOnceWith(runningJob.dataset_folder);
  });

  it("stops the run", async () => {
    const user = userEvent.setup();
    const onStop = vi.fn<(job: ExternalJob) => void>();
    renderWithQueryClient(<ExternalJobCard job={runningJob} onStop={onStop} />);

    await user.click(screen.getByRole("button", { name: "Stop and save" }));

    expect(onStop).toHaveBeenCalledExactlyOnceWith(runningJob);
  });

  it("promises a checkpoint only when stopping now keeps the training", () => {
    renderWithQueryClient(
      <ExternalJobCard
        job={{ ...runningJob, stop_saves_checkpoint: false, info: "Cache Preparation" }}
        onStop={vi.fn<(job: ExternalJob) => void>()}
      />,
    );

    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop and save" })).not.toBeInTheDocument();
  });

  it("says where a run is, and which trainer and model it uses", () => {
    renderWithQueryClient(
      <ExternalJobCard job={{ ...fizgigRun, step: 1250, total_steps: 126592 }} />,
    );

    expect(screen.getByText("Step 1,250 of 126,592")).toBeInTheDocument();
    expect(screen.getByText(/^Fizgig · /)).toHaveTextContent("epoch 2 of 10");
    expect(screen.getByRole("heading", { name: /^Loss/ })).toHaveTextContent("0.1235");
  });

  it("draws the run's loss below its progress bar", async () => {
    fetchLoss.mockResolvedValue({
      points: [
        { step: 10, loss: 0.2 },
        { step: 20, loss: 0.15 },
      ],
      available: true,
    });

    renderWithQueryClient(<ExternalJobCard job={fizgigRun} />);

    const graph = await screen.findByRole("img", {
      name: "Loss from step 10 to step 20, lowest 0.1500 at step 20",
    });
    expect(fetchLoss).toHaveBeenCalledWith("fizgig", fizgigRun.name, expect.any(AbortSignal));
    const progress = screen.getByRole("progressbar");
    expect(graph.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("shows a paused run still, with its progress but no time left", () => {
    renderWithQueryClient(<ExternalJobCard job={{ ...fizgigRun, status: "paused" }} />);

    expect(screen.getByText("Paused")).not.toHaveClass("job-card__state--active");
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("shows a queued run without progress, then says that it stops", () => {
    const onStop = vi.fn<(job: ExternalJob) => void>();
    const { rerender } = renderWithQueryClient(<ExternalJobCard job={queuedJob} onStop={onStop} />);

    expect(screen.getByText("Queued")).not.toHaveClass("job-card__state--active");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

    rerender(<ExternalJobCard job={queuedJob} onStop={onStop} stopping />);
    expect(screen.getByText("Stopping")).toHaveClass("job-card__state--active");
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled();
  });

  it("shows the run's samples", async () => {
    fetchSamples.mockResolvedValue({
      samples: [
        {
          path: "C:\\AI-Toolkit\\output\\sample_train_v1\\samples\\1__000000200_0.jpg",
          name: "1__000000200_0.jpg",
          prompt: "a mountain lake at sunrise",
        },
      ],
      unit: "step",
      position: 200,
      available: true,
    });

    const { container } = renderWithQueryClient(<ExternalJobCard job={runningJob} />);

    await waitFor(() => expect(container.querySelector(".training-samples")).toBeInTheDocument());
    expect(fetchSamples).toHaveBeenCalledWith(
      "ai_toolkit",
      "sample_train_v1",
      expect.any(AbortSignal),
    );
  });
});
