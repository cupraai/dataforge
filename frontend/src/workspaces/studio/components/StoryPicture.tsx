import { memo, useEffect, useRef, type MouseEvent } from "react";
import { isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl } from "@/entities/asset/model/thumbnail";
import { useHoverVideoPreview } from "@/features/gallery/hooks/useHoverVideoPreview";
import { classNames } from "@/shared/lib/classNames";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { halfOf, useDragHandle, useDropTarget } from "@/workspaces/studio/hooks/useDragAndDrop";
import type { PromptState } from "@/workspaces/studio/lib/standing";
import { moveBeside, promptLabel, type Prompt } from "@/workspaces/studio/lib/story";
import { openInFocus } from "@/workspaces/studio/lib/storyActions";
import { OutputPicture } from "./OutputPicture";

interface StoryPictureProps {
  prompt: Prompt;
  /** Its place in the story, counted from 1. */
  number: number;
  state: PromptState;
  /** False until the takes are listed, and while the prompt's preset is not there. */
  canRender: boolean;
  /** How long a render of it usually takes, in seconds; null when nothing says so. */
  estimate: number | null;
}

/** One prompt of the story as its picture, to drag to another place. */
export const StoryPicture = memo(function StoryPicture({
  prompt,
  number,
  state,
  canRender,
  estimate,
}: StoryPictureProps) {
  const studio = useStudio();
  const { editor, view } = studio;
  const { id } = prompt;
  const figureRef = useRef<HTMLElement>(null);
  const current = useStudioView((shown) => shown.current === id);
  const wanted = useStudioView((shown) => shown.wanted?.id === id);
  useEffect(() => {
    if (!wanted) return;
    view.setState({ wanted: null });
    figureRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [view, wanted]);

  const dragHandle = useDragHandle({ kind: "prompt", id }, figureRef);
  const drop = useDropTarget({
    placeFor: (dragged, event) =>
      dragged.kind === "prompt" && dragged.id !== id ? halfOf(event, "x") : null,
    onDrop: (dragged, place) => {
      if (place !== "into") editor.edit(moveBeside(dragged.id, id, place));
    },
  });

  const { take, standing, changed } = state;
  const { previewing, hoverHandlers } = useHoverVideoPreview(take !== null && isVideo(take.item));
  const makeCurrent = () => view.setState({ current: id });
  const open = () => openInFocus(studio, id);
  return (
    <figure
      ref={figureRef}
      data-prompt={id}
      className={classNames(
        "studio-picture",
        current && "studio-picture--current",
        drop.place && `studio-picture--${drop.place}`,
      )}
      aria-label={`Prompt ${number}, ${promptLabel(prompt)}`}
      onFocusCapture={makeCurrent}
      onPointerDownCapture={makeCurrent}
      onDoubleClick={take ? open : undefined}
      {...dragHandle}
      {...drop.dropProps}
      {...hoverHandlers}
    >
      <OutputPicture
        promptId={id}
        number={number}
        state={state}
        canRender={canRender}
        estimate={estimate}
        // A mouse opens it with a second click; without one there is only the first.
        onOpen={(event: MouseEvent) => {
          if (event.detail === 0) open();
        }}
      >
        {previewing && take && (
          <video src={galleryItemMediaUrl(take.item.file)} autoPlay loop muted playsInline />
        )}
      </OutputPicture>
      <figcaption>
        <b>{number}</b>
        <span>{promptLabel(prompt)}</span>
        {standing === "changed" && (
          <Tooltip content={`Changed since its take: ${changed.join(", ")}`}>
            <i className="studio-picture__changed" role="img" aria-label="Changed since its take" />
          </Tooltip>
        )}
      </figcaption>
    </figure>
  );
});
