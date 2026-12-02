import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { mediaItem } from "@/test/fixtures";
import type { QualityFinding } from "@/shared/types";
import { MediaInfoBar } from "./MediaInfoBar";

const SOFT: QualityFinding = {
  check: "soft",
  severity: "warning",
  message: "Lacks fine detail at the training size.",
};
const CUT: QualityFinding = {
  check: "scene_cut",
  severity: "error",
  message: "The picture cuts to another shot at 2.0 s.",
};

describe("MediaInfoBar quality", () => {
  it("shows nothing for a file without findings", () => {
    render(<MediaInfoBar item={mediaItem("clean.png", "C:/set")} resolution={undefined} />);

    expect(screen.queryByText("Quality")).not.toBeInTheDocument();
  });

  it("pins every finding on click and lets go on blur", async () => {
    const user = userEvent.setup();
    render(
      <MediaInfoBar
        item={mediaItem("clip.mp4", "C:/set", { quality_findings: [CUT, SOFT] })}
        resolution={undefined}
      />,
    );
    const badge = screen.getByRole("button", { name: "2 findings" });

    expect(badge).toHaveClass("media-info__badge--danger");
    await user.click(badge);

    expect(badge).toHaveAttribute("aria-pressed", "true");
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent(`Scene cut. ${CUT.message}`);
    expect(tooltip).toHaveTextContent(`Soft or upscaled. ${SOFT.message}`);

    await user.tab();
    expect(badge).toHaveAttribute("aria-pressed", "false");
  });

  it("reads as a warning when no finding is an error", () => {
    render(
      <MediaInfoBar
        item={mediaItem("soft.png", "C:/set", { quality_findings: [SOFT] })}
        resolution={undefined}
      />,
    );

    expect(screen.getByRole("button", { name: "Soft or upscaled" })).toHaveClass(
      "media-info__badge--warning",
    );
  });
});
