import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { iconFolder } from "@/shared/icons";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("renders title, description, actions, and tones in lg and sm sizes", () => {
    const { rerender } = render(
      <EmptyState
        icon={iconFolder}
        title="No files match"
        description="12 files are hidden by filters."
        variant="muted"
        action={<Button variant="primary">Reset filters</Button>}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "No files match" })).toBeInTheDocument();
    expect(screen.getByText("12 files are hidden by filters.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset filters" })).toBeInTheDocument();

    rerender(
      <EmptyState buddy="resting" size="sm" variant="error" role="alert" title="Could not load" />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveClass("empty-state--sm", "empty-state--error");
    expect(alert.querySelector(".anvil-buddy")).not.toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
