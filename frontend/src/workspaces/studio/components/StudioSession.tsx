import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { STUDIO_ROUTE } from "@/entities/navigation/studioLocation";
import {
  deleteStudioProject,
  openStudioProject,
  saveStudioProject,
} from "@/entities/project/api/studioProjects";
import { DeleteProjectDialog } from "@/entities/project/ui/DeleteProjectDialog";
import { EditorMessage } from "@/entities/project/ui/EditorMessage";
import { LeaveUnsavedProjectDialog } from "@/entities/project/ui/LeaveUnsavedProjectDialog";
import { useEditorNotice } from "@/entities/project/useEditorNotice";
import { useLeaveProject } from "@/entities/project/useLeaveProject";
import { useProjectSwitch } from "@/entities/project/useProjectSwitch";
import { useStoredProject } from "@/entities/project/useStoredProject";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import { ShortcutsDialog } from "@/features/shortcuts/ShortcutsDialog";
import { STUDIO_SHORTCUT_LIST } from "@/features/shortcuts/shortcutList";
import { classNames } from "@/shared/lib/classNames";
import type { StudioProjectDocument } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { StudioContext, type StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { useStoryEdits } from "@/workspaces/studio/hooks/useStoryEdits";
import { useStudioKeys } from "@/workspaces/studio/hooks/useStudioKeys";
import { useStudioLayout } from "@/workspaces/studio/hooks/useStudioLayout";
import { useStudioWorkflows } from "@/workspaces/studio/hooks/useStudioWorkflows";
import { referenceUses } from "@/workspaces/studio/lib/slots";
import { countOf, partsOf, promptsOf } from "@/workspaces/studio/lib/story";
import { createStudioView } from "@/workspaces/studio/lib/studioView";
import { FirstPrompt } from "./FirstPrompt";
import { PastePromptsDialog } from "./PastePromptsDialog";
import { PromptList } from "./PromptList";
import { ReferenceShelf } from "./ReferenceShelf";
import { RenderSettings } from "./RenderSettings";
import { StoryStrip } from "./StoryStrip";
import { StudioProjectsDialog } from "./StudioProjectsDialog";
import { StudioTopBar } from "./StudioTopBar";
import type { StudioWorkspaceProps } from "./StudioWorkspace";
import { WorkflowMapDialog } from "./WorkflowMapDialog";

type StudioSessionProps = Omit<StudioWorkspaceProps, "path"> & {
  document: StudioProjectDocument;
};

/** The dialog that is open over Studio; one at a time, each leads back here. */
type OpenDialog = "projects" | "paste" | "map" | "keys" | "delete";

/** One story being written: its references on top, its prompts, and what they all share. */
export function StudioSession({
  document,
  items,
  activity,
  onExit,
  onRelocate,
  onOpenProject,
}: StudioSessionProps) {
  const state = useStoredProject(document, saveStudioProject);
  const { project, folder, path } = state;
  const { current: said, say } = useEditorNotice();
  const editor = useStoryEdits(state, say);
  const [view] = useState(createStudioView);
  const { workflows, presetsRead } = useStudioWorkflows(project);
  const layout = useStudioLayout();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const files = useMemo(
    () => items && new Map(items.map((item) => [item.file.name, item])),
    [items],
  );
  const { references } = project;
  const studio = useMemo<StudioContextValue>(
    () => ({ folder, files, references, workflows, editor, view, say }),
    [editor, files, folder, references, say, view, workflows],
  );
  const prompts = promptsOf(project);
  const parts = partsOf(project);

  // Kept as text, so that typing in a prompt leaves the shelf and the strip alone.
  const usesText = JSON.stringify([
    ...referenceUses(project, (workflowId) => workflows.get(workflowId)?.groups ?? []),
  ]);
  const uses = useMemo(
    () => new Map(JSON.parse(usesText) as [string, readonly number[]][]),
    [usesText],
  );

  // Everything that saves the project first takes along what is written on its empty page.
  const keepDraftRef = useRef<(() => void) | null>(null);
  const flush = () => {
    keepDraftRef.current?.();
    return state.flush();
  };
  const parentSuspended = useContext(DialogSuspendedContext);
  const { leave, promptProps: leavePrompt } = useLeaveProject(
    { ...state, flush },
    {
      staysOpenAt: (routeId) => routeId === STUDIO_ROUTE,
      onExit,
    },
  );
  useEffect(() => {
    if (path && !parentSuspended) onRelocate?.(path);
  }, [onRelocate, parentSuspended, path]);

  const { open: openProject, duplicate } = useProjectSwitch({
    state: { ...state, flush },
    read: openStudioProject,
    save: saveStudioProject,
    listKey: STUDIO_PROJECTS_QUERY_KEY,
    say,
    onOpened: (opened) => {
      editor.letGo();
      state.load(opened);
      view.setState(view.getInitialState());
      say(null);
    },
    onOpenElsewhere: onOpenProject,
  });

  useStudioKeys({ frameRef, studio, onShortcuts: () => setDialog("keys") });

  const closeDialog = () => setDialog(null);
  const empty = project.items.length === 0;
  return (
    <StudioContext value={studio}>
      <DialogShell
        block="studio"
        label={`Studio: ${project.name}`}
        onClose={() => leave(onExit)}
        escape="none"
        scrollLock="editor-open"
        enterAnimation="none"
        suspended={dialog !== null || leavePrompt !== null}
      >
        <div
          ref={frameRef}
          className={classNames("studio__frame", layout.panel && "studio__frame--side")}
        >
          <StudioTopBar
            state={state}
            onRename={(name) => editor.edit((story) => ({ ...story, name }))}
            onBack={() => leave(onExit)}
            shelfOpen={layout.shelf}
            panelOpen={layout.panel}
            onToggleShelf={layout.toggleShelf}
            onTogglePanel={layout.togglePanel}
            activity={activity?.button}
            project={{
              onOpenProject: () => setDialog("projects"),
              onDuplicate: () => void duplicate(),
              onShortcuts: () => setDialog("keys"),
              onDelete: () => setDialog("delete"),
            }}
          />

          <main className="studio__main">
            {layout.shelf && <ReferenceShelf uses={uses} />}
            {empty ? (
              <FirstPrompt
                key={project.id}
                keepDraftRef={keepDraftRef}
                canUndo={state.canUndo}
                onPaste={() => setDialog("paste")}
              />
            ) : (
              <>
                <StoryStrip
                  story={project}
                  scrollerRef={scrollerRef}
                  uses={uses}
                  canUndo={state.canUndo}
                  canRedo={state.canRedo}
                />
                <PromptList
                  story={project}
                  scrollerRef={scrollerRef}
                  onPaste={() => setDialog("paste")}
                />
              </>
            )}
          </main>

          {layout.narrow && layout.panel && (
            <button
              type="button"
              className="studio__veil"
              aria-label="Back to the prompts"
              onClick={layout.togglePanel}
            />
          )}
          {layout.panel && (
            <RenderSettings
              promptCount={prompts.length}
              sharedText={project.shared_text}
              presetsRead={presetsRead}
              onMap={() => setDialog("map")}
            />
          )}

          <footer className="status-bar studio__status" aria-label="Status">
            <EditorMessage
              hint="Drag a reference onto a prompt to plug it in, or type @ in the text."
              notice={said}
            />
            {said?.undo && (
              <Button size="xs" variant="text" onClick={editor.undo}>
                Undo
              </Button>
            )}
            <span className="status-bar__grow" aria-hidden="true" />
            {!empty && (
              <span className="studio__count">
                {countOf(prompts.length, "prompt")}
                {parts.length > 0 && `, ${countOf(parts.length, "part")}`}
              </span>
            )}
          </footer>
          <div className="studio__activity">{activity?.panel(leave)}</div>
        </div>

        <DialogSuspendedContext.Provider value={parentSuspended || leavePrompt !== null}>
          {dialog === "projects" && (
            <StudioProjectsDialog
              currentPath={path}
              onOpen={(next) => {
                closeDialog();
                void openProject(next);
              }}
              onClose={closeDialog}
            />
          )}
          {dialog === "paste" && (
            <PastePromptsDialog
              onClose={closeDialog}
              onBeforeAdd={() => keepDraftRef.current?.()}
            />
          )}
          {dialog === "map" && <WorkflowMapDialog story={project} onClose={closeDialog} />}
          {dialog === "keys" && (
            <ShortcutsDialog
              title="Shortcuts of Studio"
              groups={STUDIO_SHORTCUT_LIST}
              onClose={closeDialog}
            />
          )}
          {dialog === "delete" && path && (
            <DeleteProjectDialog
              title="Delete this Studio project?"
              name={project.name}
              keeps="The files it uses as references stay where they are."
              onClose={closeDialog}
              onDelete={async () => {
                editor.letGo();
                // Pending edits land first, so no save can write the file back after it is gone.
                await state.flush();
                await deleteStudioProject(path);
                state.discard();
                onExit();
              }}
            />
          )}
        </DialogSuspendedContext.Provider>
        {leavePrompt && <LeaveUnsavedProjectDialog {...leavePrompt} />}
      </DialogShell>
    </StudioContext>
  );
}
