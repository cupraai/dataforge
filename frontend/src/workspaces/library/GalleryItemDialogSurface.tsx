import type { ComponentProps, CSSProperties, ReactNode, RefObject } from "react";
import type { MediaAudioInfoState } from "@/entities/asset/model/useMediaAudioInfo";
import { InspectorFilmstrip } from "@/features/viewer/InspectorFilmstrip";
import { VideoAudioStrip } from "@/features/viewer/VideoAudioStrip";
import { classNames } from "@/shared/lib/classNames";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import type { GalleryItem } from "@/shared/types";
import { DialogShell } from "@/shared/ui/DialogShell";
import { InspectorPanel } from "@/shared/ui/InspectorPanel";
import {
  GalleryItemFrameBar,
  GalleryItemFrameHeader,
} from "@/workspaces/library/GalleryItemActions";

interface GalleryItemDialogSurfaceProps {
  item: GalleryItem;
  items: GalleryItem[];
  index: number;
  dialogRef: RefObject<HTMLDivElement | null>;
  inspectorWidth: number;
  separatorProps: ComponentProps<"div">;
  inline: boolean;
  isFocusView: boolean;
  workspaceFocusView: boolean;
  editing: boolean;
  editMode: boolean;
  frameMode: boolean;
  showingBackupDiff: boolean;
  busy: boolean;
  childOverlayOpen: boolean;
  inspectorHeader: ReactNode;
  mediaStage: ReactNode;
  inspectorBody: ReactNode;
  editorContent: ReactNode;
  audioInfo: MediaAudioInfoState;
  videoRef: RefObject<HTMLVideoElement | null>;
  videoKey: string;
  videoDuration: number | undefined;
  frameHeaderProps: Omit<
    ComponentProps<typeof GalleryItemFrameHeader>,
    "item" | "index" | "itemCount" | "busy"
  >;
  frameBarProps: ComponentProps<typeof GalleryItemFrameBar>;
  onClose: () => void;
  onGoTo: ((index: number) => void) | undefined;
  leave: (action: WorkspaceAction) => Promise<void>;
}

/** Renders the inline inspector, modal dialog, focus view, or full-screen editor shell. */
export function GalleryItemDialogSurface({
  item,
  items,
  index,
  dialogRef,
  inspectorWidth,
  separatorProps,
  inline,
  isFocusView,
  workspaceFocusView,
  editing,
  editMode,
  frameMode,
  showingBackupDiff,
  busy,
  childOverlayOpen,
  inspectorHeader,
  mediaStage,
  inspectorBody,
  editorContent,
  audioInfo,
  videoRef,
  videoKey,
  videoDuration,
  frameHeaderProps,
  frameBarProps,
  onClose,
  onGoTo,
  leave,
}: GalleryItemDialogSurfaceProps) {
  const focusContent = (
    <div className="gallery-item-dialog__focus">
      <div className="gallery-item-dialog__focus-main">
        {mediaStage}
        <VideoAudioStrip
          item={item}
          videoRef={videoRef}
          audioInfo={audioInfo}
          variant="focus"
          videoKey={videoKey}
          videoDuration={videoDuration}
        />
        <InspectorFilmstrip
          items={items}
          index={index}
          disabled={busy}
          onSelectIndex={(target) => onGoTo && void leave(() => onGoTo(target))}
        />
      </div>
      <div className="gallery-item-dialog__focus-inspector">
        {inspectorHeader}
        {inspectorBody}
      </div>
    </div>
  );

  if (workspaceFocusView) {
    return (
      <div
        ref={dialogRef}
        className={classNames(
          "gallery-item-dialog gallery-item-dialog--focus",
          editing && "gallery-item-dialog--editor",
        )}
        role="dialog"
        aria-label={`Viewing ${item.file.name}`}
        aria-hidden={childOverlayOpen || undefined}
        inert={childOverlayOpen}
        tabIndex={-1}
      >
        {editing ? editorContent : focusContent}
      </div>
    );
  }

  const Surface = inline ? InspectorPanel : DialogShell;
  return (
    <Surface
      block="gallery-item-dialog"
      panelClassName={
        editing
          ? "gallery-item-dialog__panel--editor"
          : isFocusView
            ? "gallery-item-dialog__panel--focus"
            : undefined
      }
      label={`Viewing ${item.file.name}`}
      onClose={onClose}
      busy={busy}
      suspended={childOverlayOpen}
      escape={frameMode || editMode || showingBackupDiff ? "none" : "close"}
      panelRef={dialogRef}
      scrollLock="gallery-item-dialog-open"
      style={{ "--inspector-width": `${inspectorWidth}px` } as CSSProperties}
    >
      {inline && <div className="workspace-inspector-resize" {...separatorProps} />}
      {inline ? (
        <>
          {inspectorHeader}
          {inspectorBody}
        </>
      ) : editing ? (
        editorContent
      ) : isFocusView ? (
        focusContent
      ) : (
        <>
          <GalleryItemFrameHeader
            {...frameHeaderProps}
            item={item}
            index={index}
            itemCount={items.length}
            busy={busy}
          />
          {mediaStage}
          <GalleryItemFrameBar {...frameBarProps} />
        </>
      )}
    </Surface>
  );
}
