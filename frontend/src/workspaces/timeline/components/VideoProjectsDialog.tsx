import { formatTimecode } from "@/entities/edit/timecode";
import { ProjectsDialog } from "@/entities/project/ui/ProjectsDialog";
import { useAllVideoProjects } from "@/entities/project/useVideoProjectList";
import { iconClapperboard } from "@/shared/icons";

interface VideoProjectsDialogProps {
  currentPath: string | null;
  onOpen: (path: string) => void;
  onClose: () => void;
}

export function VideoProjectsDialog(props: VideoProjectsDialogProps) {
  return (
    <ProjectsDialog
      {...props}
      query={useAllVideoProjects()}
      icon={iconClapperboard}
      detail={({ duration, frame_rate, clip_count }) =>
        `${formatTimecode(duration, frame_rate)}, ${clip_count} ${clip_count === 1 ? "clip" : "clips"}`
      }
    />
  );
}
