import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { JobsButton } from "./JobsButton";

const jobsContext = {
  activeCount: 0,
  drawerOpen: false,
  toggleDrawer: vi.fn<() => void>(),
  unseenCount: 0,
  unseenFailed: false,
  unseenWarning: false,
};

vi.mock("@/features/jobs/context/JobsContext", () => ({
  useJobs: () => jobsContext,
}));

beforeEach(() => {
  Object.assign(jobsContext, {
    activeCount: 0,
    unseenCount: 0,
    unseenFailed: false,
    unseenWarning: false,
  });
});

describe("JobsButton", () => {
  it("shows no count when every finished job has been seen", () => {
    const { container } = render(<JobsButton />);

    expect(screen.getByRole("button", { name: "Open automation jobs" })).toBeInTheDocument();
    expect(container.querySelector(".count-badge")).toBeNull();
  });

  it("counts jobs that finished while nobody was looking", () => {
    jobsContext.unseenCount = 3;
    const { container } = render(<JobsButton />);

    expect(
      screen.getByRole("button", { name: "Open automation jobs (3 new)" }),
    ).toBeInTheDocument();
    expect(container.querySelector(".count-badge")).toHaveTextContent("3");
    expect(container.querySelector(".count-badge--danger")).toBeNull();
    expect(screen.getByRole("button")).not.toHaveClass("jobs-button--failed");
  });

  it("tints the button and badge by unseen severity, letting failures outrank warnings", () => {
    Object.assign(jobsContext, { unseenCount: 2, unseenWarning: true });
    const { container, unmount } = render(<JobsButton />);
    const warned = screen.getByRole("button", {
      name: "Open automation jobs (2 new, some with warnings)",
    });
    expect(warned).toHaveClass("jobs-button--warning");
    expect(warned).not.toHaveClass("jobs-button--failed");
    expect(container.querySelector(".count-badge--warning")).toBeInTheDocument();
    unmount();

    Object.assign(jobsContext, {
      activeCount: 1,
      unseenCount: 1,
      unseenFailed: true,
      unseenWarning: false,
    });
    const runningFailed = render(<JobsButton />);
    expect(
      screen.getByRole("button", { name: "Open automation jobs (running, 1 new, some failed)" }),
    ).toHaveClass("jobs-button--running", "jobs-button--failed");
    expect(runningFailed.container.querySelector(".count-badge--danger")).toBeInTheDocument();
    expect(runningFailed.container.querySelector(".jobs-button__dot")).toBeNull();
    expect(runningFailed.container.querySelectorAll(".count-badge")).toHaveLength(1);
    runningFailed.unmount();

    Object.assign(jobsContext, {
      activeCount: 0,
      unseenCount: 2,
      unseenFailed: true,
      unseenWarning: true,
    });
    const both = render(<JobsButton />);
    const failed = screen.getByRole("button", {
      name: "Open automation jobs (2 new, some failed, some with warnings)",
    });
    expect(failed).toHaveClass("jobs-button--failed");
    expect(failed).not.toHaveClass("jobs-button--warning");
    expect(both.container.querySelector(".count-badge--danger")).toBeInTheDocument();
  });

  // _jobs-dialog.scss finds the eyes by path data; a redrawn eye would silently stop moving.
  it("draws the running anvil buddy with the eyes its animation targets", () => {
    jobsContext.activeCount = 1;
    const { container } = render(<JobsButton />);

    const icon = container.querySelector(".jobs-button--running .jobs-button__icon");
    expect(icon).toHaveClass("lucide-anvil-buddy");
    expect(icon?.querySelector('[d="M10.5 6v6"]')).toBeInTheDocument();
    expect(icon?.querySelector('[d="M16.5 6v6"]')).toBeInTheDocument();
  });
});
