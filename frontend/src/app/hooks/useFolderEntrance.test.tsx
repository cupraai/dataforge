import { useRef } from "react";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DURATION_MOVE_MS } from "@/shared/lib/motion";
import { useFolderEntrance } from "./useFolderEntrance";

function Content({ folder }: { folder: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useFolderEntrance(ref, folder);
  return <div ref={ref} data-testid="content" />;
}

describe("useFolderEntrance", () => {
  let animate: ReturnType<typeof vi.fn<Element["animate"]>>;

  beforeEach(() => {
    animate = vi.fn<Element["animate"]>();
    // jsdom has no Web Animations; the entrance needs only the calls.
    Element.prototype.animate = animate;
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).animate;
    vi.unstubAllGlobals();
  });

  it("fades the folder in once, and again only for another folder", () => {
    const { rerender } = render(<Content folder="a" />);
    rerender(<Content folder="a" />);
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({ duration: DURATION_MOVE_MS }),
    );

    rerender(<Content folder="b" />);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("stays still under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }) as MediaQueryList);
    render(<Content folder="a" />);
    expect(animate).not.toHaveBeenCalled();
  });
});
