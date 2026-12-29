import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { useTabList } from "@/shared/hooks/useTabList";
import { TabList, type TabItem } from "./TabList";

type Page = "general" | "advanced";

const PAGES: readonly Page[] = ["general", "advanced"];

function Harness({ items }: { items: Record<Page, TabItem> }) {
  const [active, setActive] = useState<Page>("general");
  const tabs = useTabList(PAGES, active, setActive);
  return (
    <>
      <TabList tabs={tabs} item={(id) => items[id]} label="Settings pages" />
      {PAGES.map((id) => (
        <div key={id} {...tabs.panelProps(id)}>
          {items[id].label} page
        </div>
      ))}
    </>
  );
}

const ITEMS: Record<Page, TabItem> = {
  general: { label: "General" },
  advanced: { label: "Advanced" },
};

describe("TabList", () => {
  it("selects with arrow keys and shows the selected tab's panel", async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <Harness items={ITEMS} />
      </StrictMode>,
    );

    expect(screen.getByRole("tablist", { name: "Settings pages" })).toBeInTheDocument();
    screen.getByRole("tab", { name: "General" }).focus();
    await user.keyboard("{ArrowRight}");

    const advanced = screen.getByRole("tab", { name: "Advanced" });
    expect(advanced).toHaveFocus();
    expect(advanced).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Advanced" })).toHaveTextContent("Advanced page");
  });

  it("reads a marked tab's state out with its name", () => {
    render(<Harness items={{ ...ITEMS, advanced: { ...ITEMS.advanced, mark: "unsaved" } }} />);

    expect(screen.getByRole("tab", { name: "Advanced, unsaved" })).toBeInTheDocument();
  });

  it("renders optional counts with attention styling", () => {
    const { container } = render(
      <Harness
        items={{
          general: { label: "Files", count: 129 },
          advanced: { label: "Review", count: 14, countTone: "attn" },
        }}
      />,
    );

    expect(screen.getByRole("tab", { name: /Files/ })).toHaveTextContent("129");
    const attnCount = container.querySelector(".tab-list__count--attn");
    expect(attnCount).toHaveTextContent("14");
  });

  it("steps cleanly on ArrowLeft and ArrowRight when the active tab is disabled", () => {
    const tabs3 = ["general", "extra", "advanced"] as const;
    const onSelect = vi.fn<(id: (typeof tabs3)[number]) => void>();
    function DisabledActiveHarness() {
      const tabs = useTabList(tabs3, "advanced", onSelect, "horizontal", (id) => id === "advanced");
      return (
        <TabList
          tabs={tabs}
          item={(id) => ({
            label: id === "extra" ? "Extra" : ITEMS[id].label,
            disabled: id === "advanced",
          })}
          label="Settings pages"
        />
      );
    }

    render(<DisabledActiveHarness />);
    const list = screen.getByRole("tablist", { name: "Settings pages" });
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("extra");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("general");
  });
});
