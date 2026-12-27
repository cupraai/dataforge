import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { useZoomKeys, type ZoomKeyActions } from "./useZoomKeys";

function Harness({ enabled, actions }: { enabled: boolean; actions: ZoomKeyActions }) {
  useZoomKeys(enabled, actions);
  return null;
}

describe("useZoomKeys", () => {
  it("ignores zoom keys and leaves them uncanceled while the host dialog is suspended", () => {
    const actions: ZoomKeyActions = {
      zoomIn: vi.fn<() => void>(),
      zoomOut: vi.fn<() => void>(),
      actualSize: vi.fn<() => void>(),
      fit: vi.fn<() => void>(),
    };

    render(
      <DialogSuspendedContext.Provider value={true}>
        <Harness enabled actions={actions} />
      </DialogSuspendedContext.Provider>,
    );

    for (const key of ["+", "=", "-", "1", "0"]) {
      const event = new KeyboardEvent("keydown", { key, cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(actions.zoomIn).not.toHaveBeenCalled();
    expect(actions.zoomOut).not.toHaveBeenCalled();
    expect(actions.actualSize).not.toHaveBeenCalled();
    expect(actions.fit).not.toHaveBeenCalled();
  });
});
