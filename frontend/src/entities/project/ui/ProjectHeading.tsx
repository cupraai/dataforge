import { useRef, useState, type ReactNode } from "react";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconArrowLeft, iconChevronRight } from "@/shared/icons";
import { folderLeafName } from "@/shared/lib/folderPath";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

interface ProjectHeadingProps {
  folder: string;
  name: string;
  onRename: (name: string) => void;
  onBack: () => void;
  /** The project's menu and save status, after its name. */
  children: ReactNode;
}

/** Where an open project goes back to, and its name. */
export function ProjectHeading({ folder, name, onRename, onBack, children }: ProjectHeadingProps) {
  return (
    <div className="project-heading">
      <IconButton icon={iconArrowLeft} label="Back to gallery" variant="ghost" onClick={onBack} />
      <button type="button" className="project-heading__folder" onClick={onBack}>
        {folderLeafName(folder)}
      </button>
      <Icon icon={iconChevronRight} className="project-heading__sep" />
      <ProjectName name={name} onRename={onRename} />
      {children}
    </div>
  );
}

/** Renamed in place; the edit lands as one undo step when the field is left. */
function ProjectName({ name: saved, onRename }: Pick<ProjectHeadingProps, "name" | "onRename">) {
  const [name, setName] = useState(saved);
  const cancelledRef = useRef(false);
  if (useChanged(saved)) {
    setName(saved);
  }
  return (
    <Tooltip content="Rename the project">
      <input
        className="project-heading__name"
        value={name}
        aria-label="Project name"
        maxLength={120}
        size={Math.min(28, Math.max(6, name.length))}
        spellCheck={false}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => {
          if (cancelledRef.current) {
            cancelledRef.current = false;
            return;
          }
          const trimmed = name.trim();
          if (trimmed && trimmed !== saved) onRename(trimmed);
          else setName(saved);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            cancelledRef.current = true;
            setName(saved);
            event.currentTarget.blur();
          }
        }}
      />
    </Tooltip>
  );
}
