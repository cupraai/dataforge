import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchTrainingLoss, fetchTrainingSamples } from "@/features/jobs/api/externalJobs";
import type { ExternalJob } from "@/shared/types";
import { externalJob } from "@/test/fixtures";
import { ExternalJobCard } from "./ExternalJobCard";
import { renderWithQueryClient } from "@/test/queryClient";

vi.mock("@/features/jobs/api/externalJobs", () => ({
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

function badgeIcon(container: HTMLElement) {
  return container.querySelector(".badge__icon");
}

beforeEach(() => {
  fetchSamples.mockResolvedValue({ samples: [], unit: "step", position: null, available: true });
  fetchLoss.mockResolvedValue({ points: [], available: true });
});

function stat(label: string) {
  return screen.getByText(label, { selector: "dt" }).closest(".job-card__stat");
}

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

    await user.click(screen.getByRole("button", { name: "Stop job sample_train_v1" }));

    expect(onStop).toHaveBeenCalledExactlyOnceWith(runningJob);
  });

  it("promises a checkpoint only when stopping now keeps the training", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithQueryClient(
      <ExternalJobCard job={runningJob} onStop={vi.fn<(job: ExternalJob) => void>()} />,
    );
    const stop = screen.getByRole("button", { name: "Stop job sample_train_v1" });

    await user.hover(stop);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Stop job and save checkpoint");

    rerender(
      <ExternalJobCard
        job={{ ...runningJob, stop_saves_checkpoint: false, info: "Cache Preparation" }}
        onStop={vi.fn<(job: ExternalJob) => void>()}
      />,
    );
    await user.unhover(stop);
    await user.hover(stop);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/^Stop job$/);
  });

  it("shows the step, epoch and loss a trainer reports as labelled figures", () => {
    renderWithQueryClient(
      <ExternalJobCard job={{ ...fizgigRun, step: 1250, total_steps: 126592 }} />,
    );

    expect(stat("Step")).toHaveTextContent("Step1,250/126,592");
    expect(stat("Epoch")).toHaveTextContent("Epoch2/10");
    expect(stat("Loss")).toHaveTextContent("Loss0.1235");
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

  it("asks a queued run for no loss", async () => {
    renderWithQueryClient(<ExternalJobCard job={queuedJob} />);

    await waitFor(() => expect(screen.getByText("Queued")).toBeInTheDocument());
    expect(fetchLoss).not.toHaveBeenCalled();
  });

  it("names the run's own trainer while it waits in the queue", () => {
    renderWithQueryClient(<ExternalJobCard job={{ ...fizgigRun, status: "queued" }} />);

    expect(screen.getByText("Waiting in the Fizgig queue")).toBeInTheDocument();
  });

  it("shows a paused run still, with its progress but no time left", () => {
    const { container } = renderWithQueryClient(
      <ExternalJobCard job={{ ...fizgigRun, status: "paused" }} />,
    );

    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(badgeIcon(container)).not.toHaveClass("app-icon--spin");
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(container.querySelector(".job-card__remaining")).not.toBeInTheDocument();
  });

  it("spins the badge while the run is training", () => {
    const { container } = renderWithQueryClient(<ExternalJobCard job={runningJob} />);

    expect(badgeIcon(container)).toHaveClass("app-icon--spin");
    expect(screen.getByText("Running")).toBeInTheDocument();
  });

  it("shows a still badge while the run only waits in the queue", () => {
    const { container } = renderWithQueryClient(<ExternalJobCard job={queuedJob} />);

    expect(badgeIcon(container)).not.toHaveClass("app-icon--spin");
    expect(screen.getByText("Queued")).toBeInTheDocument();
  });

  it("draws a queued run like a queued internal job, without a progress bar", () => {
    const { container } = renderWithQueryClient(<ExternalJobCard job={queuedJob} />);

    expect(screen.getByRole("article")).toHaveClass("job-card--queued");
    expect(screen.getByRole("article")).not.toHaveClass("job-card--active");
    expect(container.querySelector(".job-card__badge--queued")).toBeInTheDocument();
    expect(screen.getByText("Waiting in the AI-Toolkit queue")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("spins again once a stop is in flight for a queued run", () => {
    const { container } = renderWithQueryClient(
      <ExternalJobCard job={queuedJob} onStop={vi.fn<(job: ExternalJob) => void>()} stopping />,
    );

    expect(badgeIcon(container)).toHaveClass("app-icon--spin");
  });

  it("shows the run's samples as a compact strip", async () => {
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
    expect(container.querySelector(".training-samples")).toHaveClass("training-samples--compact");
    expect(fetchSamples).toHaveBeenCalledWith(
      "ai_toolkit",
      "sample_train_v1",
      expect.any(AbortSignal),
    );
  });

  it("shows no strip before the run has any samples", async () => {
    fetchSamples.mockResolvedValue({ samples: [], unit: "step", position: null, available: true });

    const { container } = renderWithQueryClient(<ExternalJobCard job={runningJob} />);

    await waitFor(() => expect(fetchSamples).toHaveBeenCalled());
    expect(container.querySelector(".training-samples")).not.toBeInTheDocument();
  });
});
