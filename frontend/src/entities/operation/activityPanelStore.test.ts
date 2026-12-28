import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import {
  useActivityOpen,
  useActivityPanelStore,
  useActivitySeenAtMs,
  useActivityTab,
  useFocusedJobId,
} from "./activityPanelStore";

describe("activityPanelStore", () => {
  it("tracks open state, active tab, focused job id, seen marker, and filter via selectors", () => {
    const { result } = renderHook(() => ({
      open: useActivityOpen(),
      tab: useActivityTab(),
      focusedJobId: useFocusedJobId(),
      seenAtMs: useActivitySeenAtMs(),
    }));

    expect(result.current).toEqual({
      open: false,
      tab: "jobs",
      focusedJobId: null,
      seenAtMs: null,
    });

    act(() => {
      useActivityPanelStore.getState().openActivity("training");
      useActivityPanelStore.getState().setSeenAtMs(1234);
    });
    expect(result.current).toEqual({
      open: true,
      tab: "training",
      focusedJobId: null,
      seenAtMs: 1234,
    });

    act(() => {
      useActivityPanelStore.getState().showJob("job-42");
    });
    expect(result.current).toEqual({
      open: true,
      tab: "jobs",
      focusedJobId: "job-42",
      seenAtMs: 1234,
    });

    act(() => {
      useActivityPanelStore.getState().clearFocusedJob();
      useActivityPanelStore.getState().toggleDrawer();
    });
    expect(result.current).toEqual({
      open: false,
      tab: "jobs",
      focusedJobId: null,
      seenAtMs: 1234,
    });

    act(() => {
      useActivityPanelStore.getState().openDrawer();
      useActivityPanelStore.getState().setTab("notifications");
    });
    expect(result.current).toEqual({
      open: true,
      tab: "notifications",
      focusedJobId: null,
      seenAtMs: 1234,
    });

    act(() => {
      useActivityPanelStore.getState().closeDrawer();
    });
    expect(result.current.open).toBe(false);
  });
});
