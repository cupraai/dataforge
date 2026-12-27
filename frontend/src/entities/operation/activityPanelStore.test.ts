import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import {
  useActivityOpen,
  useActivityPanelStore,
  useActivityTab,
  useFocusedJobId,
} from "./activityPanelStore";

describe("activityPanelStore", () => {
  it("tracks open state, active tab, and focused job id via selectors", () => {
    const { result } = renderHook(() => ({
      open: useActivityOpen(),
      tab: useActivityTab(),
      focusedJobId: useFocusedJobId(),
    }));

    expect(result.current).toEqual({ open: false, tab: "jobs", focusedJobId: null });

    act(() => {
      useActivityPanelStore.getState().openActivity("training");
    });
    expect(result.current).toEqual({ open: true, tab: "training", focusedJobId: null });

    act(() => {
      useActivityPanelStore.getState().showJob("job-42");
    });
    expect(result.current).toEqual({ open: true, tab: "jobs", focusedJobId: "job-42" });

    act(() => {
      useActivityPanelStore.getState().clearFocusedJob();
      useActivityPanelStore.getState().toggleDrawer();
    });
    expect(result.current).toEqual({ open: false, tab: "jobs", focusedJobId: null });

    act(() => {
      useActivityPanelStore.getState().openDrawer();
      useActivityPanelStore.getState().setTab("notifications");
    });
    expect(result.current).toEqual({ open: true, tab: "notifications", focusedJobId: null });

    act(() => {
      useActivityPanelStore.getState().closeDrawer();
    });
    expect(result.current.open).toBe(false);
  });
});
