import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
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
import { useStudioTakes } from "@/entities/project/studioTakes";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import { ShortcutsDialog } from "@/features/shortcuts/ShortcutsDialog";
import { STUDIO_SHORTCUT_LIST } from "@/features/shortcuts/shortcutList";
import { useTabList } from "@/shared/hooks/useTabList";
import { classNames } from "@/shared/lib/classNames";
import { folderLeafName } from "@/shared/lib/folderPath";
import type { StudioProjectDocument, StudioTake } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { StudioContext, type StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { renderableIn, useRenders, type RenderScope } from "@/workspaces/studio/hooks/useRenders";
import { useStoryEdits } from "@/workspaces/studio/hooks/useStoryEdits";
import { useMakeVideoProject } from "@/workspaces/studio/hooks/useMakeVideoProject";
import { useStudioFiles } from "@/workspaces/studio/hooks/useStudioFiles";
import { useStudioKeys } from "@/workspaces/studio/hooks/useStudioKeys";
import { useStudioLayout } from "@/workspaces/studio/hooks/useStudioLayout";
import { useStudioWorkflows } from "@/workspaces/studio/hooks/useStudioWorkflows";
import { fileStem } from "@/workspaces/studio/lib/recipe";
import { referenceUses } from "@/workspaces/studio/lib/slots";
import { createStateReader, usualSeconds } from "@/workspaces/studio/lib/standing";
import {
  countOf,
  partsOf,
  promptLabel,
  promptsOf,
  type Prompt,
  type Story,
} from "@/workspaces/studio/lib/story";
import { showTab } from "@/workspaces/studio/lib/storyActions";
import { createStudioView, type StudioTab } from "@/workspaces/studio/lib/studioView";
import { promptsPerWorkflow } from "@/workspaces/studio/lib/workflows";
import { DeleteTakeDialog } from "./DeleteTakeDialog";
import { FirstPrompt } from "./FirstPrompt";
import { FocusView, NoPrompts } from "./FocusView";
import { PastePromptsDialog } from "./PastePromptsDialog";
import { PromptList } from "./PromptList";
import { PromptPanel } from "./PromptPanel";
import { ReferenceShelf } from "./ReferenceShelf";
import type { RenderPlan } from "./RenderButton";
import { RenderProgress } from "./RenderProgress";
import { RenderSettings } from "./RenderSettings";
import { SidePanel } from "./SidePanel";
import { StoryPlayer, type Shot } from "./StoryPlayer";
import { StoryStrip } from "./StoryStrip";
import { StoryView } from "./StoryView";
import { StudioProjectsDialog } from "./StudioProjectsDialog";
import { StudioTopBar } from "./StudioTopBar";
import type { StudioWorkspaceProps } from "./StudioWorkspace";
import { WorkflowMapDialog } from "./WorkflowMapDialog";

type StudioSessionProps = Omit<StudioWorkspaceProps, "path"> & {
  document: StudioProjectDocument;
};

/** The dialog that is open over Studio; one at a time, each leads back here. */
type OpenDialog = "projects" | "paste" | "map" | "keys" | "delete" | "play";

const STUDIO_TABS: readonly StudioTab[] = ["prompts", "focus", "story"];

const HINTS: Record<StudioTab, string> = {
  prompts: "Drag a reference onto a prompt to plug it in, or type @ in the text.",
  focus: "Alt+Up and Alt+Down go to the previous and next prompt. Escape goes back to the list.",
  story: "Drag a picture to move it in the story. Double-click opens it.",
};

/** One story being written: its references on top, its prompts, and what they all share. */
export function StudioSession({
  document,
  items,
  activity,
  onExit,
  onRelocate,
  onOpenProject,
  onOpenVideoProject,
  onShowFolder,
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

  const { references, output } = project;
  const prompts = promptsOf(project);
  const parts = partsOf(project);

  const { data: found } = useStudioTakes(path);
  const listed = found !== undefined;
  const files = useStudioFiles(items, found, references);
  const [readStates] = useState(createStateReader);
  const states = useMemo(
    () => readStates({ story: project, workflows, files, found }),
    [files, found, project, readStates, workflows],
  );
  const takes = found?.takes;
  const estimates = useMemo(
    () =>
      new Map(
        [...workflows].map(([id, { workflow }]): [string, number | null] => {
          const usual = usualSeconds(takes ?? [], workflow.preset);
          return [id, usual === null ? null : usual * output.takes];
        }),
      ),
    [output.takes, takes, workflows],
  );

  // Everything that saves the project first takes along what is written on its empty page.
  const keepDraftRef = useRef<(() => void) | null>(null);
  const flush = () => {
    keepDraftRef.current?.();
    return state.flush();
  };
  const renders = useRenders({ story: project, path, workflows, states, flush, say });
  const planOf = (scope: RenderScope): RenderPlan => {
    const ids = new Set(found ? renderableIn(project, scope, workflows, states) : []);
    const seconds = prompts.reduce((sum: number | null, prompt) => {
      if (!ids.has(prompt.id)) return sum;
      const usual = estimates.get(prompt.workflow_id) ?? null;
      return sum === null || usual === null ? null : sum + usual;
    }, 0);
    return { count: ids.size, seconds };
  };

  const studio = useMemo<StudioContextValue>(
    () => ({ folder, files, references, workflows, editor, renders, view, say }),
    [editor, files, folder, references, renders, say, view, workflows],
  );

  // Kept as text, so that typing in a prompt leaves the shelf and the strip alone.
  const usesText = JSON.stringify([
    ...referenceUses(project, (workflowId) => workflows.get(workflowId)?.groups ?? []),
  ]);
  const uses = useMemo(
    () => new Map(JSON.parse(usesText) as [string, readonly number[]][]),
    [usesText],
  );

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

  const videoProject = useMakeVideoProject({
    path,
    flush,
    say,
    onOpen: (made) => leave(() => onOpenVideoProject(made)),
  });

  useStudioKeys({ frameRef, studio, onShortcuts: () => setDialog("keys") });

  const closeDialog = () => setDialog(null);
  const [deleted, setDeleted] = useState<StudioTake | null>(null);
  const tab = useStore(view, (shown) => shown.tab);
  const tabs = useTabList(STUDIO_TABS, tab, (next) => {
    // What is written on the empty page is the first prompt then.
    keepDraftRef.current?.();
    showTab(studio, next);
  });
  const takesOf = ({ id }: Prompt) => states.get(id)?.takes ?? [];
  const promptWith = (id: string) => prompts.find((prompt) => prompt.id === id);
  // The current prompt says what the next file is called, else the first one.
  const current = useStore(view, (shown) => shown.current);
  const nextPrompt = promptWith(current ?? "") ?? prompts.at(0);
  const empty = project.items.length === 0;
  const focused = tab === "focus" ? nextPrompt : undefined;
  const focus = focused && {
    prompt: focused,
    number: prompts.indexOf(focused) + 1,
    workflow: workflows.get(focused.workflow_id)!,
    state: states.get(focused.id)!,
    listed,
    estimate: estimates.get(focused.workflow_id) ?? null,
  };
  const shots = prompts.flatMap((prompt, index): Shot[] => {
    const take = states.get(prompt.id)?.take;
    if (!take) return [];
    return [{ promptId: prompt.id, label: `${index + 1}. ${promptLabel(prompt)}`, take }];
  });
  // Follows the prompt that is worked on, unless another workflow was picked since.
  const picked = useStore(view, (shown) => shown.workflow);
  const shownWorkflow =
    workflows.get(picked ?? nextPrompt?.workflow_id ?? "") ?? [...workflows.values()][0];
  const settings = (
    <RenderSettings
      open={shownWorkflow}
      counts={promptsPerWorkflow(project)}
      onShow={(workflow) => view.setState({ workflow })}
      sharedText={project.shared_text}
      output={output}
      nextFile={
        found && nextPrompt && nextFile(found.folder, project, nextPrompt, takesOf(nextPrompt))
      }
      presetsRead={presetsRead}
      onMap={() => setDialog("map")}
    />
  );
  return (
    <StudioContext value={studio}>
      <DialogShell
        block="studio"
        label={`Studio: ${project.name}`}
        onClose={() => leave(onExit)}
        escape="none"
        scrollLock="editor-open"
        enterAnimation="none"
        suspended={dialog !== null || deleted !== null || leavePrompt !== null}
      >
        <div
          ref={frameRef}
          className={classNames("studio__frame", layout.panel && "studio__frame--side")}
        >
          <StudioTopBar
            state={state}
            tabs={tabs}
            promptCount={prompts.length}
            onRename={(name) => editor.edit((story) => ({ ...story, name }))}
            onBack={() => leave(onExit)}
            shelfOpen={layout.shelf}
            panelOpen={layout.panel}
            onToggleShelf={layout.toggleShelf}
            onTogglePanel={layout.togglePanel}
            plans={{
              open: planOf("open"),
              failed: planOf("failed"),
              current: current === null ? { count: 0, seconds: null } : planOf({ prompt: current }),
              all: planOf("all"),
            }}
            activity={activity?.button}
            project={{
              onOpenProject: () => setDialog("projects"),
              onDuplicate: () => void duplicate(),
              onMakeVideo: shots.length > 0 && !videoProject.busy ? videoProject.make : null,
              onShowFiles: found?.takes.length
                ? () => leave(() => onShowFolder(found.folder))
                : null,
              onShortcuts: () => setDialog("keys"),
              onDelete: () => setDialog("delete"),
            }}
          />

          <main className="studio__main">
            {layout.shelf && <ReferenceShelf uses={uses} />}
            <div className="project-view" {...tabs.panelProps(tab)}>
              {empty ? (
                <FirstPrompt
                  key={project.id}
                  keepDraftRef={keepDraftRef}
                  canUndo={state.canUndo}
                  onPaste={() => setDialog("paste")}
                />
              ) : (
                <StoryStrip
                  story={project}
                  states={states}
                  scrollerRef={scrollerRef}
                  uses={uses}
                  canUndo={state.canUndo}
                  canRedo={state.canRedo}
                  canPlay={shots.length > 0}
                  onPlay={() => setDialog("play")}
                  onMakeVideo={videoProject.make}
                  makingVideo={videoProject.busy}
                />
              )}
              {!empty && tab === "prompts" && (
                <PromptList
                  story={project}
                  states={states}
                  listed={listed}
                  estimates={estimates}
                  scrollerRef={scrollerRef}
                  onPaste={() => setDialog("paste")}
                />
              )}
              {!empty && tab === "story" && (
                <StoryView
                  story={project}
                  states={states}
                  listed={listed}
                  estimates={estimates}
                  scrollerRef={scrollerRef}
                />
              )}
              {!empty && tab === "focus" && !focus && <NoPrompts />}
              {focus && (
                <FocusView
                  key={focus.prompt.id}
                  {...focus}
                  onWrite={() => {
                    if (!layout.panel) layout.togglePanel();
                    view.setState({ panel: "prompt", wanted: { id: focus.prompt.id, type: true } });
                  }}
                  onDeleteTake={setDeleted}
                />
              )}
            </div>
          </main>

          {layout.narrow && layout.panel && (
            <button
              type="button"
              className="studio__veil"
              aria-label="Close the panel"
              onClick={layout.togglePanel}
            />
          )}
          {layout.panel && (
            <SidePanel
              promptCount={prompts.length}
              prompt={focus && <PromptPanel key={focus.prompt.id} story={project} {...focus} />}
              settings={settings}
            />
          )}

          <footer className="status-bar studio__status" aria-label="Status">
            <EditorMessage hint={HINTS[tab]} notice={said} />
            {said?.undo && (
              <Button size="xs" variant="text" onClick={editor.undo}>
                Undo
              </Button>
            )}
            <span className="status-bar__grow" aria-hidden="true" />
            {found && found.renders.length > 0 && (
              <RenderProgress
                line={found.renders}
                nameOf={(id) => {
                  const prompt = promptWith(id);
                  return prompt ? promptLabel(prompt) : "a deleted prompt";
                }}
                estimateOf={(id) => estimates.get(promptWith(id)?.workflow_id ?? "") ?? null}
              />
            )}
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
          {deleted && (
            <DeleteTakeDialog
              projectPath={path}
              take={deleted}
              uses={uses}
              onClose={() => setDeleted(null)}
            />
          )}
          {dialog === "play" && <StoryPlayer shots={shots} onClose={closeDialog} />}
          {dialog === "map" && (
            <WorkflowMapDialog story={project} open={shownWorkflow} onClose={closeDialog} />
          )}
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
              keeps="Its references and the files it has rendered stay where they are."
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

/** Where a prompt's next take goes, below the folder of the project. */
function nextFile(
  folder: string,
  story: Story,
  prompt: Prompt,
  takes: readonly StudioTake[],
): string {
  const newest = takes.at(-1);
  // Its format is up to the workflow, so only a take there is can tell it.
  const suffix = newest ? (/\.[^.]+$/.exec(newest.item.file.name)?.[0] ?? "") : "";
  const number = (newest?.number ?? 0) + 1;
  return `${folderLeafName(folder)}/${fileStem(story, prompt)}_take${number}${suffix}`;
}
