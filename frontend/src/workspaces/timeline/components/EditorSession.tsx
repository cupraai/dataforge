import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { deleteVideoProject, renderVideoProjectFrame } from "@/entities/project/api/videoProjects";
import { useAudioProxies } from "@/workspaces/timeline/hooks/useAudioProxies";
import { useAutoAdjust } from "@/workspaces/timeline/hooks/useAutoAdjust";
import { useEditorCommands } from "@/workspaces/timeline/hooks/useEditorCommands";
import { useEditorKeys } from "@/workspaces/timeline/hooks/useEditorKeys";
import { useEditorLayout } from "@/workspaces/timeline/hooks/useEditorLayout";
import { useEditorNotice } from "@/entities/project/useEditorNotice";
import { useExportNotifications } from "@/workspaces/timeline/hooks/useExportNotifications";
import { useMonitorView } from "@/workspaces/timeline/hooks/useMonitorView";
import { useMediaProblems } from "@/workspaces/timeline/hooks/usePlayhead";
import { useProjectActions } from "@/workspaces/timeline/hooks/useProjectActions";
import { useProjectExport } from "@/workspaces/timeline/hooks/useProjectExport";
import { useProjectSources } from "@/workspaces/timeline/hooks/useProjectSources";
import {
  useVideoProject,
  type VideoProjectState,
} from "@/workspaces/timeline/hooks/useVideoProject";
import { CLIP_TABS, clipTabOf } from "@/workspaces/timeline/lib/clipTabs";
import { pasteAttributes } from "@/workspaces/timeline/lib/clipboard";
import { useEditorClipboard } from "@/workspaces/timeline/lib/clipboardStore";
import { editorHint } from "@/workspaces/timeline/lib/editorHints";
import { EDITOR_ROUTE } from "@/entities/navigation/editorLocation";
import { notice } from "@/entities/project/editorNotice";
import { editorMediaKind } from "@/entities/project/mediaKinds";
import { DeleteProjectDialog } from "@/entities/project/ui/DeleteProjectDialog";
import { LeaveUnsavedProjectDialog } from "@/entities/project/ui/LeaveUnsavedProjectDialog";
import { useLeaveProject } from "@/entities/project/useLeaveProject";
import { PreviewEngine, type SourceLocation } from "@/workspaces/timeline/lib/previewEngine";
import {
  clipSelection,
  isNothingSelected,
  NOTHING_SELECTED,
  prunedSelection,
  type EditorSelection,
} from "@/workspaces/timeline/lib/selection";
import {
  WHOLE_SOURCE,
  type MonitorMode,
  type SourceRange,
  type SourceTransport,
} from "@/workspaces/timeline/lib/sourceMonitor";
import {
  clipEnd,
  clipLabel,
  isTimedClip,
  isVisualClip,
  projectDuration,
  snapToFrame,
  type Project,
  type TimeRange,
} from "@/workspaces/timeline/lib/timeline";
import type { EdgeMode, TimelineTool } from "@/workspaces/timeline/lib/timelineTools";
import { createTimelineView } from "@/workspaces/timeline/lib/timelineView";
import { ShortcutsDialog } from "@/features/shortcuts/ShortcutsDialog";
import { VIDEO_EDITOR_SHORTCUT_LIST } from "@/features/shortcuts/shortcutList";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { classNames } from "@/shared/lib/classNames";
import { isTextEntryTarget } from "@/shared/lib/isEditableTarget";
import type { GalleryItem, VideoProjectDocument } from "@/shared/types";
import { useTabList } from "@/shared/hooks/useTabList";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { EmptyState } from "@/shared/ui/EmptyState";
import { ClipInspector } from "./ClipInspector";
import { EditorStatusBar } from "./EditorStatusBar";
import { EditorTopBar } from "./EditorTopBar";
import { ExportDialog } from "./ExportDialog";
import { FilesDialog } from "./FilesDialog";
import { MediaBrowser } from "./MediaBrowser";
import { PasteAttributesDialog } from "./PasteAttributesDialog";
import { VideoProjectsDialog } from "./VideoProjectsDialog";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { SourceMonitor } from "./SourceMonitor";
import { Splitter } from "./Splitter";
import { TimelineMonitor, type TimelineMonitorHandle } from "./TimelineMonitor";
import { TimelinePanel, type TimelinePanelHandle } from "./TimelinePanel";
import { VersionsDialog } from "./VersionsDialog";
import type { VideoEditorWorkspaceProps } from "./VideoEditorWorkspace";

type EditorSessionProps = Omit<VideoEditorWorkspaceProps, "request"> & {
  document: VideoProjectDocument;
};

const MONITOR_MODES: readonly MonitorMode[] = ["timeline", "source"];

/** The dialog that is open over the editor; one at a time, each leads back here. */
type OpenDialog = "projects" | "settings" | "versions" | "delete" | "files" | "paste" | "keys";

function sourceLocations(
  statuses: VideoProjectState["sources"],
  sources: Project["sources"],
): Map<string, SourceLocation> {
  const locations = new Map<string, SourceLocation>();
  for (const status of statuses) {
    const source = sources.find((item) => item.id === status.source_id);
    locations.set(status.source_id, {
      path: status.path,
      version: source ? `${source.size}-${source.modified_us}` : "",
      missing: status.state === "missing",
    });
  }
  return locations;
}

/** How often each file is on the timeline; a video and its own sound count once. */
function fileUses(project: Project, statuses: VideoProjectState["sources"]) {
  const paths = new Map(statuses.map((status) => [status.source_id, status.path]));
  const pictures = new Set(
    project.clips.filter(isVisualClip).map((clip) => `${clip.source_id} ${clip.link_id}`),
  );
  const uses = new Map<string, number>();
  for (const clip of project.clips) {
    const path = clip.source_id && paths.get(clip.source_id);
    if (!path) continue;
    const ownSound = clip.kind === "audio" && clip.link_id;
    if (ownSound && pictures.has(`${clip.source_id} ${clip.link_id}`)) continue;
    uses.set(path, (uses.get(path) ?? 0) + 1);
  }
  return uses;
}

/** One project being edited: what is chosen and shown, and everything that changes it. */
export function EditorSession({
  document,
  items,
  activity,
  onExit,
  onOpenInGallery,
  onRelocate,
  onOpenProject,
}: EditorSessionProps) {
  const state = useVideoProject(document);
  const { project } = state;
  const projectRef = useLatestRef(project);
  const [engine] = useState(() => new PreviewEngine());
  const [timelineView] = useState(createTimelineView);
  const { current: said, say, refuse } = useEditorNotice();
  const { layout, gridStyle, narrow, browserShown, inspectorShown, ...panes } = useEditorLayout();
  const monitor = useMonitorView();
  const clipboard = useEditorClipboard();
  const mediaProblems = useMediaProblems(engine);
  const projectExport = useProjectExport(state);

  const [selected, setSelection] = useState<EditorSelection>(NOTHING_SELECTED);
  // Undo and redo can take away what is chosen; a choice never names something that is gone.
  const selection = prunedSelection(selected, project);
  if (selection !== selected) setSelection(selection);
  const [range, setRange] = useState<TimeRange | null>(null);
  const [tool, setTool] = useState<TimelineTool>("select");
  const [edges, setEdges] = useState<EdgeMode>("trim");
  const [snapping, setSnapping] = useState(true);
  const [mode, setMode] = useState<MonitorMode>("timeline");
  const [opened, setOpened] = useState<GalleryItem | null>(null);
  const [sourceRange, setSourceRange] = useState<SourceRange>(WHOLE_SOURCE);
  const [wantedPicks, setPicks] = useState<string[]>([]);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);

  const frameRef = useRef<HTMLDivElement>(null);
  const activityRef = useRef<HTMLDivElement>(null);
  const monitorRef = useRef<TimelineMonitorHandle>(null);
  const transportRef = useRef<SourceTransport | null>(null);
  const timelineRef = useRef<TimelinePanelHandle>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const chosen = project.clips.filter((clip) => selection.clips.has(clip.id));
  const only = chosen.length === 1 ? chosen[0] : null;
  const duration = projectDuration(project);
  const files = useMemo(
    () => items.filter((item) => editorMediaKind(item.file.name) !== null),
    [items],
  );
  // Files can leave the folder while the editor is open.
  const picks = useMemo(
    () => wantedPicks.filter((path) => files.some((file) => file.file.path === path)),
    [files, wantedPicks],
  );
  const locations = useMemo(
    () => sourceLocations(state.sources, project.sources),
    [state.sources, project.sources],
  );
  const uses = useMemo(() => fileUses(project, state.sources), [project, state.sources]);

  useEffect(() => () => engine.dispose(), [engine]);
  /** Where to go once the engine has the edit; it cannot seek past the end it knows. */
  const goToRef = useRef<number | null>(null);
  useEffect(() => {
    engine.setProject(project, locations);
    if (goToRef.current !== null) engine.seek(goToRef.current);
    goToRef.current = null;
  }, [engine, project, locations]);
  const audioProxies = useAudioProxies(project, locations);
  useEffect(() => engine.setProxies(audioProxies.ready), [engine, audioProxies.ready]);
  const { repeat } = monitor.view;
  useEffect(() => engine.setRepeat(repeat, range), [engine, range, repeat]);

  const showTimeline = () => setMode("timeline");
  const seek = (time: number) => {
    showTimeline();
    engine.seek(time);
  };
  const scrub = (time: number) => {
    showTimeline();
    engine.scrub(time);
  };
  const playhead = () => snapToFrame(engine.currentTime, project.frame_rate);

  const commands = useEditorCommands({
    state,
    engine,
    selection,
    chosen,
    onSelect: setSelection,
    range,
    onRange: setRange,
    clipboard,
    say,
    seek,
  });
  const { apply } = commands;
  const auto = useAutoAdjust({ projectRef, locations, apply, say });

  /* ---------- Files ---------- */

  const followRef = useRef(false);
  const sources = useProjectSources({
    state,
    projectRef,
    apply,
    say,
    onPlaced: (ids, end) => {
      setSelection(clipSelection(ids));
      setPicks([]);
      showTimeline();
      // The next file goes after this one; a drop leaves the playhead where it was.
      if (followRef.current) goToRef.current = end;
    },
  });
  const placeFiles = (paths: readonly string[], insert: boolean, part?: SourceRange) => {
    followRef.current = true;
    void sources.place(paths, { start: playhead(), insert, range: part });
  };
  const openFile = (item: GalleryItem, part = WHOLE_SOURCE) => {
    engine.pause();
    setOpened(item);
    setSourceRange(part);
    setMode("source");
  };
  // Ctrl picks a file without showing it; until one is shown the monitor offers the last pick.
  const offered = opened ?? files.find((file) => file.file.path === picks.at(-1)) ?? null;
  // On the Source tab without a file, the first one picked shows itself.
  if (mode === "source" && !opened && offered) setOpened(offered);
  const tabs = useTabList(MONITOR_MODES, mode, (next) => {
    if (next === "source") engine.pause();
    setMode(next);
  });
  const videosInOrder = files
    .filter((file) => editorMediaKind(file.file.name) === "video")
    .map((file) => file.file.path);

  const usedIds = new Set(project.clips.map((clip) => clip.source_id));
  const unsettled = state.sources.filter(
    (status) => status.state !== "ok" && usedIds.has(status.source_id),
  );
  const unplayable = mediaProblems.filter(
    (problem) =>
      usedIds.has(problem.sourceId) &&
      !unsettled.some((status) => status.source_id === problem.sourceId),
  );

  /* ---------- Leaving ---------- */

  const parentSuspended = useContext(DialogSuspendedContext);
  const { leave, promptProps: leavePrompt } = useLeaveProject(state, {
    staysOpenAt: (routeId) => routeId === EDITOR_ROUTE,
    beforeLeave: () => engine.pause(),
    onExit,
  });
  const draftPath = state.path;
  useEffect(() => {
    if (draftPath && !parentSuspended) onRelocate?.({ kind: "project", path: draftPath });
  }, [draftPath, parentSuspended, onRelocate]);

  const openInGallery = useLatestRef((path: string) => leave(() => onOpenInGallery(path)));
  useExportNotifications(
    useCallback((path: string) => openInGallery.current(path), [openInGallery]),
    EXPORT_ACTION,
  );

  const projects = useProjectActions({
    state,
    engine,
    say,
    onOpenProject,
    onReplaced: () => {
      setSelection(NOTHING_SELECTED);
      setRange(null);
      showTimeline();
    },
  });

  /* ---------- What the panels do ---------- */

  const showProjectTab = (projectTab: "mix" | "markers") => {
    setSelection(NOTHING_SELECTED);
    panes.update({ projectTab });
    panes.show("inspector", true);
  };
  const editText = () => {
    // The field must be there before it can take the focus.
    flushSync(() => {
      panes.update({ clipTab: "text" });
      panes.show("inspector", true);
    });
    textRef.current?.select();
  };
  const addTitle = () => {
    if (!commands.addTitle()) return;
    showTimeline();
    panes.update({ clipTab: "text" });
    panes.show("inspector", true);
  };
  const pasteSettings = commands.pastable.length > 0 ? () => setDialog("paste") : null;
  const pasteSettingsByKey = () => {
    if (pasteSettings) return pasteSettings();
    say(
      notice.hint(
        commands.donor && chosen.length > 0
          ? "The selected clips cannot take any of the copied clip's settings."
          : "Copy a clip, select the clips to change, then paste its settings.",
      ),
    );
  };
  const onlyPath = only?.source_id ? locations.get(only.source_id)?.path : undefined;
  const onlyFile = files.find((file) => file.file.path === onlyPath);
  const showInMedia =
    only && onlyFile
      ? () => {
          panes.show("browser", true);
          setPicks([onlyFile.file.path]);
          const end = only.source_in + only.duration * only.speed;
          openFile(onlyFile, only.kind === "image" ? WHOLE_SOURCE : { start: only.source_in, end });
        }
      : null;

  // The crop is drawn on its own clip's Frame tab, so leaving either one ends it.
  const tabShown = only ? clipTabOf(only, layout.clipTab) : null;
  if (monitor.view.cropping && tabShown !== "frame") monitor.update({ cropping: false });

  const escape = (): boolean => {
    // Activity lies over the editor and closes itself on this key.
    if (activityRef.current?.hasChildNodes()) return false;
    if (monitor.view.full) monitor.update({ full: false });
    else if (monitor.view.cropping) monitor.update({ cropping: false });
    else if (monitorRef.current?.closeFrame()) return true;
    else if (narrow && (browserShown || inspectorShown)) {
      panes.show(browserShown ? "browser" : "inspector", false);
    } else if (mode === "source") showTimeline();
    else if (tool !== "select") setTool("select");
    else if (range || !isNothingSelected(selection)) {
      setRange(null);
      setSelection(NOTHING_SELECTED);
    } else return false;
    return true;
  };
  useEditorKeys({
    frameRef,
    state,
    engine,
    commands,
    source: mode === "source" ? transportRef : null,
    timelineRef,
    hasClips: selection.clips.size > 0,
    onTool: setTool,
    onEdges: (next) => {
      setTool("select");
      setEdges((current) => (current === next ? "trim" : next));
    },
    onSnapping: () => setSnapping((on) => !on),
    onFullScreen: () => monitor.update({ full: !monitor.view.full }),
    onPasteSettings: pasteSettingsByKey,
    onTab: (index) => {
      const tab = only && CLIP_TABS[only.kind].at(index);
      if (!tab) return;
      panes.update({ clipTab: tab });
      panes.show("inspector", true);
    },
    onShortcuts: () => setDialog("keys"),
    onEscape: escape,
  });

  const initialPath = project.initial_source_id
    ? locations.get(project.initial_source_id)?.path
    : undefined;
  const initialFile = initialPath
    ? files.find((file) => file.file.path === initialPath)
    : undefined;
  const initialHasCaption = initialFile
    ? initialFile.caption.has_description || Boolean(initialFile.caption.description?.trim())
    : undefined;

  const exporting = projectExport.latest?.status === "running" ? projectExport.latest : undefined;
  const closeDialog = () => setDialog(null);
  return (
    <DialogShell
      block="video-editor"
      label={`Video editor: ${project.name}`}
      onClose={() => leave(onExit)}
      escape="none"
      scrollLock="editor-open"
      enterAnimation="none"
      suspended={dialog !== null || projectExport.open || leavePrompt !== null}
    >
      <div
        ref={frameRef}
        className={classNames(
          "video-editor__frame",
          browserShown && "video-editor__frame--media",
          inspectorShown && "video-editor__frame--inspector",
        )}
        style={gridStyle}
        // Clips and lanes keep the browser from moving the focus, which would leave the editor's
        // keys in the field typed in last.
        onPointerDownCapture={(event) => {
          const field = event.currentTarget.ownerDocument.activeElement;
          if (!isTextEntryTarget(field) || !(field instanceof HTMLElement)) return;
          if (event.target instanceof Node && !field.contains(event.target)) field.blur();
        }}
      >
        <EditorTopBar
          state={state}
          tabs={tabs}
          sourceName={offered?.file.name ?? null}
          problems={unsettled.length + unplayable.length}
          onFiles={() => setDialog("files")}
          browserOpen={browserShown}
          inspectorOpen={inspectorShown}
          onToggleBrowser={() => panes.toggle("browser")}
          onToggleInspector={() => panes.toggle("inspector")}
          activity={activity?.button}
          project={{
            onOpenProject: () => setDialog("projects"),
            onSettings: () => setDialog("settings"),
            onDuplicate: () => void projects.duplicate(),
            onVersions: () => setDialog("versions"),
            onShortcuts: () => setDialog("keys"),
            onDelete: () => setDialog("delete"),
          }}
          onExport={() => {
            // The dialog shows the timeline's picture, not the file being looked at.
            showTimeline();
            projectExport.show();
          }}
          canExport={duration > 0}
          onBack={() => leave(onExit)}
        />

        {narrow && (browserShown || inspectorShown) && (
          <button
            type="button"
            className="video-editor__veil"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => panes.show(browserShown ? "browser" : "inspector", false)}
          />
        )}
        {browserShown && (
          <div className="video-editor__media-pane">
            <MediaBrowser
              items={files}
              uses={uses}
              view={layout.mediaView}
              onView={(mediaView) => panes.update({ mediaView })}
              picks={picks}
              onPicks={setPicks}
              onOpen={(item) => openFile(item)}
              onAdd={(paths, insert) => placeFiles(paths, insert)}
              onClose={narrow ? () => panes.show("browser", false) : undefined}
            />
            <Splitter
              label="Width of Media"
              orientation="vertical"
              onResize={(delta) => panes.resize("browser", delta)}
              onReset={() => panes.reset("browser")}
            />
          </div>
        )}

        <section
          className={classNames(
            "video-editor__monitor",
            monitor.view.full && "video-editor__monitor--full",
          )}
          aria-label="Preview"
        >
          <div className="project-view" {...tabs.panelProps(mode)}>
            {mode === "source" ? (
              opened ? (
                <SourceMonitor
                  key={opened.file.path}
                  item={opened}
                  range={sourceRange}
                  onRange={setSourceRange}
                  onAdd={() => placeFiles([opened.file.path], false, sourceRange)}
                  onInsert={() => placeFiles([opened.file.path], true, sourceRange)}
                  onReplace={(policy) =>
                    only &&
                    void sources.replace(
                      opened.file.path,
                      only.id,
                      policy,
                      sourceRange,
                      showTimeline,
                    )
                  }
                  replaceLabel={only && only.kind !== "title" ? clipLabel(project, only) : null}
                  frameRate={project.frame_rate}
                  transportRef={transportRef}
                />
              ) : (
                <div className="video-editor__no-source">
                  <EmptyState
                    title="No file picked"
                    description="Click one in Media to play it on its own and mark the part to use."
                    action={
                      !browserShown && (
                        <Button onClick={() => panes.toggle("browser")}>Show Media</Button>
                      )
                    }
                  />
                </div>
              )
            ) : (
              <TimelineMonitor
                ref={monitorRef}
                engine={engine}
                project={project}
                view={monitor.view}
                onView={monitor.update}
                guides={layout.guides}
                onGuides={() => panes.update({ guides: !layout.guides })}
                clip={only && isVisualClip(only) ? only : null}
                handles={tabShown !== "color" && tabShown !== "effects"}
                range={range}
                timelineView={timelineView}
                onShowSpan={(span) => timelineRef.current?.showSpan(span)}
                onJump={commands.jumpToCut}
                onPick={(clip) => setSelection(clip ? clipSelection([clip.id]) : NOTHING_SELECTED)}
                onTransform={commands.transform}
                onTitle={commands.editTitle}
                onEdit={commands.editOnly}
                onEditText={editText}
                onError={(text) => say(notice.error(text))}
                renderFrame={(time) => renderVideoProjectFrame(state.folder, project, time)}
                emptyAction={
                  <EmptyState
                    title="An empty timeline"
                    description="Drag files from Media onto a track, or pick several and add them in one go."
                    action={
                      <>
                        {videosInOrder.length > 0 && (
                          <Button
                            variant="primary"
                            busy={sources.busy}
                            onClick={() => placeFiles(videosInOrder, false)}
                          >
                            Add all videos in order
                          </Button>
                        )}
                        {state.canUndo && <Button onClick={state.undo}>Undo</Button>}
                      </>
                    }
                  />
                }
              />
            )}
          </div>
        </section>

        {inspectorShown && (
          <aside className="video-editor__inspector" aria-label="Inspector">
            <Splitter
              label="Width of the inspector"
              orientation="vertical"
              onResize={(delta) => panes.resize("inspector", -delta)}
              onReset={() => panes.reset("inspector")}
            />
            <ClipInspector
              engine={engine}
              project={project}
              sources={locations}
              selection={chosen}
              transitionId={selection.transitionId}
              clipTab={layout.clipTab}
              onClipTab={(clipTab) => panes.update({ clipTab })}
              projectTab={layout.projectTab}
              onProjectTab={(projectTab) => panes.update({ projectTab })}
              cropping={monitor.view.cropping}
              onCropping={(cropping) => {
                showTimeline();
                // The crop is drawn on the frame at the playhead, so the clip has to be there.
                const time = engine.currentTime;
                if (cropping && only && (time < only.start || time >= clipEnd(only))) {
                  engine.seek(only.start);
                }
                monitor.update({ cropping });
              }}
              onSeek={seek}
              autoPending={only !== null && auto.pending.has(only.id)}
              preparingSound={audioProxies.preparing}
              textRef={textRef}
              onClose={narrow ? () => panes.show("inspector", false) : undefined}
              actions={{
                edit: commands.editOnly,
                editEach: commands.editEach,
                setEachLength: commands.setEachLength,
                editTrack: commands.editTrack,
                editMix: commands.editMix,
                editMarkers: apply,
                setStart: commands.setStart,
                setSourceIn: commands.setSourceIn,
                setLength: commands.setLength,
                setSpeed: commands.setSpeed,
                addDissolve: commands.addDissolve,
                setDissolveLength: commands.setDissolveLength,
                removeDissolve: commands.removeDissolve,
                link: () => commands.link?.(),
                unlink: () => commands.unlink?.(),
                remove: commands.remove,
                pasteSettings,
                auto: () => only && void auto.run(only),
                openSettings: () => setDialog("settings"),
                openFiles: () => setDialog("files"),
              }}
            />
          </aside>
        )}

        <section className="video-editor__timeline" aria-label="Timeline">
          <Splitter
            label="Height of the timeline"
            orientation="horizontal"
            onResize={(delta) => panes.resize("timeline", -delta)}
            onReset={() => panes.reset("timeline")}
          />
          <TimelinePanel
            ref={timelineRef}
            state={state}
            engine={engine}
            sources={locations}
            selection={selection}
            onSelect={setSelection}
            range={range}
            onRange={setRange}
            tool={tool}
            onTool={setTool}
            edges={edges}
            onEdges={(next) => {
              setTool("select");
              setEdges(next);
            }}
            snapping={snapping}
            onSnapping={() => setSnapping((on) => !on)}
            laneSize={layout.laneSize}
            onLaneSize={(laneSize) => panes.update({ laneSize })}
            view={timelineView}
            commands={{
              split: commands.split,
              duplicate: commands.duplicate,
              remove: commands.remove,
              closeGap: commands.closeGap,
              addTitle,
              addMarker: commands.addMarker,
              copy: commands.copy,
              paste: commands.paste,
              pasteSettings,
              dissolve: commands.dissolve,
              link: commands.link,
              unlink: commands.unlink,
              showInMedia,
              selectForward: () => commands.selectForward(false),
            }}
            canPaste={clipboard !== null}
            onError={refuse}
            onSeek={seek}
            onScrub={scrub}
            onDropSources={(paths, start, trackId) => {
              followRef.current = false;
              void sources.place(paths, { start, trackId });
            }}
            onOpenMix={() => showProjectTab("mix")}
          />
        </section>

        <EditorStatusBar
          hint={editorHint({
            mode,
            hasSource: opened !== null,
            cropping: monitor.view.cropping,
            tool,
            edges,
            gap: selection.gap !== null,
            dissolve: selection.transitionId !== null,
            selected: chosen.length,
            canSlip: only !== null && isTimedClip(only),
          })}
          notice={said}
          project={project}
          selected={chosen}
          range={range}
          exporting={exporting}
          onStopExport={projectExport.cancelLatest}
          onSettings={() => setDialog("settings")}
        />
        <div ref={activityRef} className="video-editor__activity">
          {activity?.panel(leave)}
        </div>
      </div>

      <DialogSuspendedContext.Provider value={parentSuspended || leavePrompt !== null}>
        {projectExport.open && (
          <ExportDialog
            project={project}
            engine={engine}
            range={range}
            selectionSpan={
              chosen.length > 0
                ? {
                    start: Math.min(...chosen.map((clip) => clip.start)),
                    end: Math.max(...chosen.map(clipEnd)),
                  }
                : null
            }
            busy={projectExport.busy}
            error={projectExport.error}
            unsettled={unsettled.length}
            initialHasCaption={initialHasCaption}
            onFiles={() => {
              projectExport.close();
              setDialog("files");
            }}
            onExport={(settings, span) => void projectExport.start(settings, span)}
            onCancel={projectExport.close}
          />
        )}
        {dialog === "projects" && (
          <VideoProjectsDialog
            currentPath={state.path}
            onOpen={(path) => {
              closeDialog();
              void projects.open(path);
            }}
            onClose={closeDialog}
          />
        )}
        {dialog === "files" && (
          <FilesDialog
            project={project}
            statuses={unsettled}
            problems={unplayable}
            items={files}
            busy={sources.busy}
            converting={sources.converting}
            onRelink={(sourceId, path) => void sources.resolve(sourceId, path)}
            onRetry={(sourceId) => engine.retry(sourceId)}
            onConvert={(sourceId) => void sources.convert(sourceId)}
            onClose={closeDialog}
          />
        )}
        {dialog === "keys" && (
          <ShortcutsDialog
            title="Shortcuts of the video editor"
            groups={VIDEO_EDITOR_SHORTCUT_LIST}
            onClose={closeDialog}
          />
        )}
        {dialog === "delete" && state.path && (
          <DeleteProjectDialog
            title="Delete this video project?"
            name={project.name}
            keeps="Its source media and any videos exported from it stay where they are."
            onClose={closeDialog}
            onDelete={async () => {
              const path = state.path;
              if (!path) return;
              engine.pause();
              // Pending edits land first, so no save can write the file back after it is gone.
              await state.flush();
              await deleteVideoProject(path);
              state.discard();
              onExit();
            }}
          />
        )}
        {dialog === "paste" && commands.donor && (
          <PasteAttributesDialog
            donorLabel={clipLabel(project, commands.donor)}
            targetCount={chosen.length}
            groups={commands.pastable}
            onCancel={closeDialog}
            onPaste={(groups) => {
              if (!commands.donor) return;
              if (apply(pasteAttributes(project, selection.clips, commands.donor, groups))) {
                closeDialog();
              }
            }}
          />
        )}
        {dialog === "versions" && (
          <VersionsDialog project={project} onRestore={projects.restore} onClose={closeDialog} />
        )}
        {dialog === "settings" && (
          <ProjectSettingsDialog
            project={project}
            onCancel={closeDialog}
            onSave={(patch) => {
              state.commit({ ...project, ...patch });
              closeDialog();
            }}
          />
        )}
      </DialogSuspendedContext.Provider>
      {leavePrompt && <LeaveUnsavedProjectDialog {...leavePrompt} />}
    </DialogShell>
  );
}

const EXPORT_ACTION = { key: "video-editor-exports", label: "Open in gallery" };
