import { describe, expect, it } from "vite-plus/test";
import { editProgressFromEvent } from "@/features/editing/editProgressEvent";
import {
  emptyHistoryStack,
  pushHistoryStep,
  redoHistoryStep,
  undoHistoryStep,
} from "@/entities/edit/historyCore";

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
  it("matches only the targeted edit kind and path and clamps progress", () => {
    expect(
      editProgressFromEvent(
        { type: "video_edit", path: "C:/a.mp4", seconds: 3, duration: 6 },
        "video_edit",
        "C:/a.mp4",
      ),
    ).toBe(0.5);
    expect(
      editProgressFromEvent(
        { type: "video_edit", path: "C:/a.mp4", seconds: 9, duration: 6 },
        "video_edit",
        "C:/a.mp4",
      ),
    ).toBe(1);
    expect(
      editProgressFromEvent(
        { type: "audio_edit", path: "C:/a.mp3", seconds: 2, duration: null },
        "audio_edit",
        "C:/a.mp3",
      ),
    ).toBeNull();
    expect(
      editProgressFromEvent(
        { type: "video_edit", path: "C:/other.mp4", seconds: 3, duration: 6 },
        "video_edit",
        "C:/a.mp4",
      ),
    ).toBeUndefined();
    expect(editProgressFromEvent({ type: "heartbeat" }, "video_edit", "C:/a.mp4")).toBeUndefined();
  });
});
