import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import * as api from "@/features/videoEditor/api/videoProjects";
import { GradePresets } from "./GradePresets";
import type {
  deleteVideoProjectGrade,
  listVideoProjectGrades,
  saveVideoProjectGrade,
} from "@/features/videoEditor/api/videoProjects";
import type { ColorAdjust } from "@/shared/types";
import { RESTING_ADJUST } from "@/features/gallery/lib/colorAdjust";

vi.mock("@/features/videoEditor/api/videoProjects", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listVideoProjectGrades: vi.fn<typeof listVideoProjectGrades>(),
  saveVideoProjectGrade: vi.fn<typeof saveVideoProjectGrade>(),
  deleteVideoProjectGrade: vi.fn<typeof deleteVideoProjectGrade>(),
}));

const dusk = {
  id: "g1",
  name: "Dusk",
  adjust: { ...RESTING_ADJUST, warmth: 0.4 },
  created_at: "",
};

describe("GradePresets", () => {
  beforeEach(() => {
    installMockBackend();
    vi.mocked(api.listVideoProjectGrades).mockResolvedValue({ grades: [dusk] });
    vi.mocked(api.saveVideoProjectGrade).mockResolvedValue(dusk);
  });

  it("applies a saved grade and saves the current one under a name", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn<(adjust: ColorAdjust) => void>();
    const current = { ...RESTING_ADJUST, contrast: 0.2 };
    renderWithProviders(<GradePresets current={current} onApply={onApply} />);

    await user.click(await screen.findByRole("button", { name: "Dusk" }));
    expect(onApply).toHaveBeenCalledWith(dusk.adjust);

    await user.click(screen.getByRole("button", { name: "Save this one" }));
    await user.type(screen.getByRole("textbox", { name: "Name of the grade" }), "Contrasty{Enter}");
    expect(api.saveVideoProjectGrade).toHaveBeenCalledWith("Contrasty", current);
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Name of the grade" })).not.toBeInTheDocument(),
    );
  });

  it("marks the grade a clip already has, and has nothing to save for untouched colors", async () => {
    const { unmount } = renderWithProviders(
      <GradePresets current={dusk.adjust} onApply={vi.fn<(adjust: ColorAdjust) => void>()} />,
    );
    expect(await screen.findByRole("button", { name: "Dusk" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    unmount();

    renderWithProviders(
      <GradePresets
        current={{ ...RESTING_ADJUST }}
        onApply={vi.fn<(adjust: ColorAdjust) => void>()}
      />,
    );
    expect(await screen.findByRole("button", { name: "Dusk" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Save this one" })).toBeDisabled();
  });

  it("brings a deleted grade back with Undo", async () => {
    const user = userEvent.setup();
    vi.mocked(api.deleteVideoProjectGrade).mockResolvedValue({ deleted: true } as never);
    renderWithProviders(<GradePresets onApply={vi.fn<(adjust: ColorAdjust) => void>()} />);

    await user.click(await screen.findByRole("button", { name: "Delete the grade Dusk" }));
    expect(api.deleteVideoProjectGrade).toHaveBeenCalledWith("g1");
    await user.click(await screen.findByRole("button", { name: "Undo" }));

    expect(api.saveVideoProjectGrade).toHaveBeenCalledWith("Dusk", dusk.adjust);
  });
});
