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

  it("caps the visible count at 99+ while the label keeps the exact number", () => {
    jobsContext.unseenCount = 120;
    const { container } = render(<JobsButton />);

    expect(
      screen.getByRole("button", { name: "Open automation jobs (120 new)" }),
    ).toBeInTheDocument();
    expect(container.querySelector(".count-badge")).toHaveTextContent("99+");
  });

  it("turns the count red when an unseen job failed", () => {
    Object.assign(jobsContext, { activeCount: 1, unseenCount: 1, unseenFailed: true });
    const { container } = render(<JobsButton />);

    expect(
      screen.getByRole("button", { name: "Open automation jobs (running, 1 new, some failed)" }),
    ).toBeInTheDocument();
    expect(container.querySelector(".count-badge--danger")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /running/ })).toHaveClass(
      "jobs-button--running",
      "jobs-button--failed",
    );
    expect(container.querySelector(".jobs-button__dot")).toBeNull();
    expect(container.querySelectorAll(".count-badge")).toHaveLength(1);
  });

  it("turns the anvil buddy amber when an unseen job finished with warnings", () => {
    Object.assign(jobsContext, { unseenCount: 2, unseenWarning: true });
    const { container } = render(<JobsButton />);

    const button = screen.getByRole("button", {
      name: "Open automation jobs (2 new, some with warnings)",
    });
    expect(button).toHaveClass("jobs-button--warning");
    expect(button).not.toHaveClass("jobs-button--failed");
    expect(container.querySelector(".count-badge--warning")).toBeInTheDocument();
  });

  it("lets a failure outrank a warning", () => {
    Object.assign(jobsContext, { unseenCount: 2, unseenFailed: true, unseenWarning: true });
    const { container } = render(<JobsButton />);

    const button = screen.getByRole("button", {
      name: "Open automation jobs (2 new, some failed, some with warnings)",
    });
    expect(button).toHaveClass("jobs-button--failed");
    expect(button).not.toHaveClass("jobs-button--warning");
    expect(container.querySelector(".count-badge--danger")).toBeInTheDocument();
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
