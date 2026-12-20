import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { iconCheck, iconImages } from "@/shared/icons";
import { SectionHeader } from "./SectionHeader";

// jsdom has no layout, so only the markup is covered; docking is checked by hand.
describe("SectionHeader", () => {
  it("renders the count against the unfiltered total with an optional decorative icon", () => {
    const { container, rerender } = render(
      <SectionHeader section="gallery" icon={iconImages} title="Media" count={3} total={12} />,
    );

    expect(screen.getByRole("heading", { name: "Media" })).toBeInTheDocument();
    expect(screen.getByLabelText("3 of 12")).toHaveClass("gallery-section__count");
    expect(container.querySelector(".section-header__count-icon")).toBeNull();

    rerender(
      <SectionHeader
        section="gallery"
        icon={iconImages}
        title="Media"
        count={1}
        total={12}
        countIcon={iconCheck}
      />,
    );

    expect(container.querySelector(".section-header__count-icon")).toBeInTheDocument();
    expect(screen.getByLabelText("1 of 12")).toHaveClass("gallery-section__count");
  });

  it("docks with a sentinel and below row only when sticky", () => {
    const { container, rerender } = render(
      <SectionHeader section="folder" icon={iconImages} title="Folders" count={2} />,
    );

    expect(container.querySelector(".sticky-sentinel")).toBeNull();
    expect(container.querySelector(".folder-section__header")).not.toHaveClass(
      "folder-section__header--sticky",
    );

    rerender(
      <SectionHeader
        section="gallery"
        icon={iconImages}
        title="Media"
        count={3}
        sticky
        below={<span>Column headings</span>}
      />,
    );

    expect(container.firstElementChild).toHaveClass("sticky-sentinel");
    const header = container.querySelector(".gallery-section__header");
    expect(header).toHaveClass(
      "gallery-section__header--sticky",
      "gallery-section__header--with-below",
    );
    expect(header?.lastElementChild).toHaveClass("gallery-section__header-below");
    expect(header?.lastElementChild).toHaveTextContent("Column headings");
  });
});
