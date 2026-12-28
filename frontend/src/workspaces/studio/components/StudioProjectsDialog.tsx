import { ProjectsDialog } from "@/entities/project/ui/ProjectsDialog";
import { useAllStudioProjects } from "@/entities/project/useStudioProjectList";
import { iconBookImage } from "@/shared/icons";
import { countOf } from "@/workspaces/studio/lib/story";

interface StudioProjectsDialogProps {
  currentPath: string | null;
  onOpen: (path: string) => void;
  onClose: () => void;
}

export function StudioProjectsDialog(props: StudioProjectsDialogProps) {
  return (
    <ProjectsDialog
      {...props}
      query={useAllStudioProjects()}
      icon={iconBookImage}
      detail={({ prompt_count }) => countOf(prompt_count, "prompt")}
    />
  );
}
