import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { CropAndSizeTools } from "./EditPanelParts";
import {
  IDENTITY_CROP,
  ORIGINAL_ASPECT_ID,
  cropAspectRatio,
  cropForAspect,
  type CropRect,
  type Size,
} from "@/shared/geometry/crop";
import { MIN_SCALE, clamp } from "@/shared/geometry/editSpec";
import { fittedSize } from "@/entities/edit/sizeFit";
import type { SizeFit } from "@/shared/types";

function cropped(source: Size, crop: CropRect): Size {
  return {
    width: Math.round(source.width * crop.width),
    height: Math.round(source.height * crop.height),
  };
}

function outputSize(source: Size, crop: CropRect, scale: number, fit: SizeFit | null): Size {
  const base = cropped(source, crop);
  if (fit) return fittedSize(base, fit) ?? base;
  if (Math.abs(scale - 1) < 1e-9) return base;
  return {
    width: Math.max(1, Math.round(base.width * scale)),
    height: Math.max(1, Math.round(base.height * scale)),
  };
}

function StatefulCropTools({
  source,
  initialScale = 1,
  initialFit = null,
}: {
  source: Size;
  initialScale?: number;
  initialFit?: SizeFit | null;
}) {
  const [aspectId, setAspectId] = useState(ORIGINAL_ASPECT_ID);
  const [crop, setCrop] = useState<CropRect>(IDENTITY_CROP);
  const [scale, setScaleState] = useState(initialScale);
  const [fit, setFitState] = useState<SizeFit | null>(initialFit);

  const ratio = cropAspectRatio(aspectId, source);
  const base = cropped(source, crop);
  const output = outputSize(source, crop, scale, fit);

  const setScale = (next: number) => {
    setFitState(null);
    setScaleState(next);
  };
  const setFit = (next: SizeFit | null) => {
    setScaleState(1);
    setFitState(next);
  };

  return (
    <CropAndSizeTools
      aspectId={aspectId}
      crop={crop}
      source={source}
      ratio={ratio}
      scale={scale}
      fit={fit}
      outputWidth={output.width}
      outputHeight={output.height}
      disabled={false}
      onSelectAspect={(nextId) => {
        setAspectId(nextId);
        const nextRatio = cropAspectRatio(nextId, source);
        if (nextRatio !== null) {
          setCrop(cropForAspect(nextRatio / (source.width / source.height)));
        }
      }}
      onCrop={setCrop}
      onScale={setScale}
      onFit={setFit}
      onOutputWidth={(width) => setScale(clamp(width / base.width, MIN_SCALE, 1))}
      onOutputHeight={(height) => setScale(clamp(height / base.height, MIN_SCALE, 1))}
    />
  );
}

const savedSizeRadio = (name: string) =>
  within(screen.getByRole("radiogroup", { name: "Saved size" })).getByRole("radio", { name });

describe("CropAndSizeTools saved size behavior", () => {
  it("opens Long side on a 1024px frame by picking the largest fitting preset", async () => {
    const user = userEvent.setup();
    render(<StatefulCropTools source={{ width: 1024, height: 1024 }} />);

    await user.click(savedSizeRadio("Long side"));

    expect(savedSizeRadio("Long side")).toBeChecked();
    const presets = within(screen.getByRole("group", { name: "Long side" }));
    expect(presets.getByRole("button", { name: "768" })).toHaveAttribute("aria-pressed", "true");
    expect(presets.getByRole("button", { name: "512" })).toBeEnabled();
    expect(presets.getByRole("button", { name: "1024" })).toBeDisabled();
    expect(presets.getByRole("button", { name: "1280" })).toBeDisabled();
    expect(presets.getByRole("button", { name: "1536" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Output width" })).toHaveValue("768");
    expect(screen.getByRole("textbox", { name: "Output height" })).toHaveValue("768");
  });

  it("opens Long side on an 800x600 frame and disables presets that cannot shrink it", async () => {
    const user = userEvent.setup();
    render(<StatefulCropTools source={{ width: 800, height: 600 }} />);

    await user.click(savedSizeRadio("Long side"));

    expect(savedSizeRadio("Long side")).toBeChecked();
    const presets = within(screen.getByRole("group", { name: "Long side" }));
    expect(presets.getByRole("button", { name: "768" })).toHaveAttribute("aria-pressed", "true");
    expect(presets.getByRole("button", { name: "1024" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Output width" })).toHaveValue("768");
    expect(screen.getByRole("textbox", { name: "Output height" })).toHaveValue("576");
  });

  it("disables Long side when no bucket preset can shrink the frame", () => {
    render(<StatefulCropTools source={{ width: 512, height: 512 }} />);

    expect(savedSizeRadio("Long side")).toBeDisabled();
  });

  it("stays in Scale mode even when a percentage lands on a bucket resolution", async () => {
    const user = userEvent.setup();
    // 50% of 2048 is 1024, 75% is 1536, and 25% is 512 - all bucket presets.
    render(<StatefulCropTools source={{ width: 2048, height: 2048 }} />);

    await user.click(savedSizeRadio("Scale"));
    expect(savedSizeRadio("Scale")).toBeChecked();

    const scaleGroup = within(screen.getByRole("group", { name: "Scale" }));
    expect(scaleGroup.getByRole("button", { name: "50%" })).toHaveAttribute("aria-pressed", "true");

    await user.click(scaleGroup.getByRole("button", { name: "75%" }));
    expect(savedSizeRadio("Scale")).toBeChecked();
    expect(scaleGroup.getByRole("button", { name: "75%" })).toHaveAttribute("aria-pressed", "true");

    await user.click(scaleGroup.getByRole("button", { name: "25%" }));
    expect(savedSizeRadio("Scale")).toBeChecked();
    expect(scaleGroup.getByRole("button", { name: "25%" })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not jump to Long side when typing a bucket pixel size into Output width", async () => {
    const user = userEvent.setup();
    render(<StatefulCropTools source={{ width: 1920, height: 1080 }} />);

    const outW = screen.getByRole("textbox", { name: "Output width" });
    await user.clear(outW);
    await user.type(outW, "1024{Enter}");

    expect(savedSizeRadio("Scale")).toBeChecked();
    expect(outW).toHaveValue("1024");
  });

  it("scales the true cropped long side when leaving MP on a near-square frame", async () => {
    const user = userEvent.setup();
    // Under a 64px grid, 1000x1005 fits to square 1024x1024; the true long side is height (1005).
    render(
      <StatefulCropTools
        source={{ width: 1000, height: 1005 }}
        initialFit={{ megapixels: 1, multiple: 64, mode: "both" }}
      />,
    );

    await user.click(savedSizeRadio("Long side"));

    expect(savedSizeRadio("Long side")).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Output height" })).toHaveValue("768");
    expect(screen.getByRole("textbox", { name: "Output width" })).toHaveValue("764");
  });

  it("keeps shared bucket/percent sizes intact when switching between Scale and Long side", async () => {
    const user = userEvent.setup();
    render(<StatefulCropTools source={{ width: 2048, height: 2048 }} />);

    await user.click(savedSizeRadio("Scale"));
    expect(screen.getByRole("textbox", { name: "Output width" })).toHaveValue("1024");

    await user.click(savedSizeRadio("Long side"));
    expect(savedSizeRadio("Long side")).toBeChecked();
    const longGroup = within(screen.getByRole("group", { name: "Long side" }));
    expect(longGroup.getByRole("button", { name: "1024" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("textbox", { name: "Output width" })).toHaveValue("1024");

    await user.click(savedSizeRadio("Scale"));
    expect(savedSizeRadio("Scale")).toBeChecked();
    const scaleGroup = within(screen.getByRole("group", { name: "Scale" }));
    expect(scaleGroup.getByRole("button", { name: "50%" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clamps typed Output width to the cropped frame and keeps Long side steady on no-op Enter", async () => {
    const user = userEvent.setup();
    render(<StatefulCropTools source={{ width: 1920, height: 1080 }} />);

    await user.click(savedSizeRadio("Long side"));
    const outW = screen.getByRole("textbox", { name: "Output width" });
    expect(outW).toHaveValue("1024");

    await user.clear(outW);
    await user.type(outW, "1024{Enter}");
    expect(savedSizeRadio("Long side")).toBeChecked();

    await user.clear(outW);
    await user.type(outW, "4000{Enter}");
    expect(outW).toHaveValue("1920");
    expect(savedSizeRadio("Keep")).toBeChecked();
  });

  it("keeps Long side open with disabled oversize presets when cropped under the target", () => {
    render(
      <CropAndSizeTools
        aspectId="free"
        crop={{ x: 0, y: 0, width: 800 / 1920, height: 600 / 1080 }}
        source={{ width: 1920, height: 1080 }}
        ratio={null}
        scale={1}
        fit={null}
        sizeIntent={{ kind: "long", pixels: 1024 }}
        outputWidth={800}
        outputHeight={600}
        disabled={false}
        onSelectAspect={() => {}}
        onCrop={() => {}}
        onScale={() => {}}
        onLongSide={() => {}}
        onFit={() => {}}
        onOutputWidth={() => {}}
        onOutputHeight={() => {}}
      />,
    );

    expect(savedSizeRadio("Long side")).toBeChecked();
    const presets = within(screen.getByRole("group", { name: "Long side" }));
    expect(presets.getByRole("button", { name: "512" })).toBeEnabled();
    expect(presets.getByRole("button", { name: "768" })).toBeEnabled();
    expect(presets.getByRole("button", { name: "1024" })).toBeDisabled();
    expect(presets.getByRole("button", { name: "1024" })).toHaveAttribute("aria-pressed", "false");
  });
});
