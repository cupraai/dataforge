import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { Button } from "./Button";
import { DecisionBar } from "./DecisionBar";

describe("DecisionBar", () => {
  it("disables Back at the start, Skip at the end, and runs primary and navigation actions", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn<() => void>();
    const onSkip = vi.fn<() => void>();
    const onPrimary = vi.fn<() => void>();

    const { rerender } = render(
      <DecisionBar
        index={0}
        total={3}
        onBack={onBack}
        onSkip={onSkip}
        primaryLabel="Accept result"
        onPrimary={onPrimary}
        note="Replaces the source for good."
        secondaryActions={<Button variant="danger">Reject</Button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Skip" })).toBeEnabled();
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(screen.getByText("Replaces the source for good.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(onSkip).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Accept result" }));
    expect(onPrimary).toHaveBeenCalledOnce();

    rerender(
      <DecisionBar
        index={2}
        total={3}
        onBack={onBack}
        onSkip={onSkip}
        primaryLabel="Accept result"
        onPrimary={onPrimary}
      />,
    );

    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Skip" })).toBeDisabled();
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
  });
});
