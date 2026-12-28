import { describe, expect, it } from "vite-plus/test";
import { editProgressFromEvent } from "@/features/editing/editProgressEvent";
import {
  emptyHistoryStack,
  pushHistoryStep,
  redoHistoryStep,
  undoHistoryStep,
} from "@/entities/edit/historyCore";
import type { RunProgressEvent } from "@/shared/types";

function editEvent(
  operation: "video_edit" | "audio_edit",
  target: string,
  seconds: number,
  duration: number | null,
  progress: number | null = null,
): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "edit",
    id: "run-1",
    operation,
    revision: 1,
    status: "running",
    folder: "C:/",
    target,
    seconds,
    duration,
    progress,
  };
}

describe("historyCore", () => {
  it("supports both stack (draft) and queue (timeline) redo orders with bounded depth", () => {
    let stack = emptyHistoryStack<string>();
    stack = pushHistoryStep(stack, "a", 2);
    stack = pushHistoryStep(stack, "b", 2);
    stack = pushHistoryStep(stack, "c", 2);
    expect(stack.past).toEqual(["b", "c"]);

    const draftUndo = undoHistoryStep(stack, "d");
    expect(draftUndo?.value).toBe("c");
    expect(draftUndo?.stack.future).toEqual(["d"]);
    const draftRedo = redoHistoryStep(draftUndo!.stack, "c");
    expect(draftRedo?.value).toBe("d");

    const timelineUndo1 = undoHistoryStep(stack, "d", { futureOrder: "queue" });
    const timelineUndo2 = undoHistoryStep(timelineUndo1!.stack, "c", { futureOrder: "queue" });
    expect(timelineUndo2?.stack.future).toEqual(["c", "d"]);
    const timelineRedo = redoHistoryStep(timelineUndo2!.stack, "b", { futureOrder: "queue" });
    expect(timelineRedo?.value).toBe("c");
    expect(timelineRedo?.stack.future).toEqual(["d"]);
  });
});

describe("editProgressFromEvent", () => {
  it("matches only the targeted edit operation and path and clamps progress", () => {
    expect(
      editProgressFromEvent(editEvent("video_edit", "C:/a.mp4", 3, 6), "video_edit", "C:/a.mp4"),
    ).toBe(0.5);
    expect(
      editProgressFromEvent(
        editEvent("video_edit", "C:/a.mp4", 9, 6, 1.4),
        "video_edit",
        "C:/a.mp4",
      ),
    ).toBe(1);
    expect(
      editProgressFromEvent(editEvent("audio_edit", "C:/a.mp3", 2, null), "audio_edit", "C:/a.mp3"),
    ).toBeNull();
    expect(
      editProgressFromEvent(
        editEvent("video_edit", "C:/other.mp4", 3, 6),
        "video_edit",
        "C:/a.mp4",
      ),
    ).toBeUndefined();
    expect(
      editProgressFromEvent(editEvent("audio_edit", "C:/a.mp4", 3, 6), "video_edit", "C:/a.mp4"),
    ).toBeUndefined();
    expect(editProgressFromEvent({ type: "heartbeat" }, "video_edit", "C:/a.mp4")).toBeUndefined();
  });
});
