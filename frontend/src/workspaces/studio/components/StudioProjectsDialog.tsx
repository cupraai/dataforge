import { studioProjectDetail } from "@/entities/project/projectSummary";
import { ProjectsDialog } from "@/entities/project/ui/ProjectsDialog";
import { useAllStudioProjects } from "@/entities/project/useStudioProjectList";
import { iconBookImage } from "@/shared/icons";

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
      detail={studioProjectDetail}
    />
  );
}
