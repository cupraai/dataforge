import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { iconLoader2 } from "@/shared/icons";
import { Badge } from "./Badge";

describe("Badge", () => {
  it("renders tones, sizes, plain casing, and spinning icons", () => {
    const { rerender } = render(
      <Badge tone="warning" size="md">
        Pending
      </Badge>,
    );

    const badge = screen.getByText("Pending");
    expect(badge).toHaveClass("badge", "badge--warning", "badge--md");

    rerender(
      <Badge tone="accent" uppercase={false} icon={iconLoader2} spin>
        Running
      </Badge>,
    );

    const running = screen.getByText("Running").closest(".badge");
    expect(running).toHaveClass("badge--accent", "badge--plain", "badge--icon");
    expect(running?.querySelector(".app-icon--spin")).not.toBeNull();
  });
});
