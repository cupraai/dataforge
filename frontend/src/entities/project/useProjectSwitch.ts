import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { notice, type EditorNotice } from "@/entities/project/editorNotice";
import type {
  SaveProject,
  StoredProjectDocument,
  StoredProjectState,
} from "@/entities/project/useStoredProject";
import { formatApiError } from "@/shared/api/http";
import { folderPathsEqual } from "@/shared/lib/folderPath";
import { newId } from "@/shared/lib/newId";

interface ProjectSwitchOptions<Project, Document> {
  state: Pick<StoredProjectState<Project>, "project" | "folder" | "flush">;
  read: (path: string) => Promise<Document>;
  save: SaveProject<Project>;
  /** Every list this kind of project shows up in. */
  listKey: QueryKey;
  say: (message: EditorNotice) => void;
  /** The read project takes the open one's place. */
  onOpened: (document: Document) => void;
  /** Moves the app to the project's folder first, as if opened from its gallery. */
  onOpenElsewhere?: (path: string) => Promise<void>;
}

/** Opening another project in the same editor, and continuing in a copy. */
export function useProjectSwitch<
  Project extends { id: string; name: string; revision: number },
  Document extends StoredProjectDocument<Project>,
>({
  state,
  read,
  save,
  listKey,
  say,
  onOpened,
  onOpenElsewhere,
}: ProjectSwitchOptions<Project, Document>) {
  const queryClient = useQueryClient();

  const open = async (path: string) => {
    if (!(await state.flush())) {
      say(notice.refusal("This project could not be saved, so no other one was opened."));
      return;
    }
    try {
      const opened = await read(path);
      if (onOpenElsewhere && !folderPathsEqual(opened.folder, state.folder)) {
        await onOpenElsewhere(path);
      }
      onOpened(opened);
    } catch (caught) {
      say(notice.error(formatApiError(caught)));
    }
  };

  /** Saves a copy under a new id and name, then carries on editing the copy. */
  const duplicate = async () => {
    if (!(await state.flush())) {
      say(notice.refusal("This project could not be saved, so it was not duplicated."));
      return;
    }
    try {
      const copy: Project = {
        ...state.project,
        id: newId(),
        name: `${state.project.name} copy`.slice(0, 120),
        revision: 0,
      };
      const saved = await save(state.folder, null, null, copy);
      void queryClient.invalidateQueries({ queryKey: listKey });
      await open(saved.path);
    } catch (caught) {
      say(notice.error(formatApiError(caught)));
    }
  };

  return { open, duplicate };
}
