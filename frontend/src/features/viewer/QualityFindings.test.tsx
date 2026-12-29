import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { QualityFindings } from "./QualityFindings";

describe("QualityFindings", () => {
  it("separates each finding's check title from its message sentence", async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn<() => void>();
    const onReview = vi.fn<() => void>();
    const item = mediaItem("city_night_small.jpg", HOME_PATH, {
      review: {
        quality_findings: [
          {
            check: "low_resolution",
            severity: "error",
            message: "480 × 320 is under the 1024 px target.",
          },
          {
            check: "dark",
            severity: "warning",
            message: "The frame sits near pure black.",
          },
        ],
      },
    });

    render(
      <QualityFindings
        item={item}
        keeping={false}
        disabled={false}
        error={null}
        onKeep={onKeep}
        onReview={onReview}
      />,
    );

    const card = screen.getByRole("region", {
      name: "Quality findings for city_night_small.jpg",
    });
    const entries = within(card).getAllByRole("listitem");
    expect(entries).toHaveLength(2);

    const lowResTitle = within(entries[0]).getByText("Low resolution");
    const lowResMessage = within(entries[0]).getByText("480 × 320 is under the 1024 px target.");
    expect(lowResTitle).toHaveClass("findings-card__entry-title");
    expect(lowResMessage).toHaveClass("findings-card__entry-message");
    expect(lowResTitle.parentElement).toHaveClass("findings-card__entry-body");
    expect(lowResMessage.tagName).toBe("P");
    expect(entries[0]).toHaveClass("findings-card__entry--bad");

    const darkTitle = within(entries[1]).getByText("Too dark");
    const darkMessage = within(entries[1]).getByText("The frame sits near pure black.");
    expect(darkTitle).toHaveClass("findings-card__entry-title");
    expect(darkMessage).toHaveClass("findings-card__entry-message");
    expect(entries[1]).not.toHaveClass("findings-card__entry--bad");

    await user.click(within(card).getByRole("button", { name: "Review" }));
    await user.click(within(card).getByRole("button", { name: "Keep" }));
    expect(onReview).toHaveBeenCalledOnce();
    expect(onKeep).toHaveBeenCalledOnce();
  });
});
