import { iconArrowLeft, iconLoader2, iconTriangleAlert, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { Icon } from "@/shared/ui/Icon";

interface ProjectOpeningProps {
  /** The editor's own block, whose window this is until the project is there. */
  block: string;
  /** Names the editor. */
  label: string;
  icon: AppIcon;
  /** Why there is nothing to edit; null while the project is still being read. */
  error: string | null;
  /** Skips the fade-in over the gallery (e.g. direct URL refresh or Suspense handoff). */
  instant?: boolean;
  onExit: () => void;
}

/** An editor's window before its project is open. */
export function ProjectOpening({
  block,
  label,
  icon,
  error,
  instant = false,
  onExit,
}: ProjectOpeningProps) {
  return (
    <DialogShell
      block={block}
      label={label}
      onClose={onExit}
      escape="none"
      scrollLock="editor-open"
      enterAnimation="none"
    >
      <div className={classNames("project-opening", instant && "project-opening--instant")}>
        <div className="project-opening__card">
          <span
            className={classNames("project-opening__mark", error && "project-opening__mark--error")}
            aria-hidden="true"
          >
            <Icon icon={error ? iconTriangleAlert : icon} />
          </span>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <Button icon={iconArrowLeft} onClick={onExit} variant="primary" size="sm">
                Back to gallery
              </Button>
            </>
          ) : (
            <p role="status">
              <Icon icon={iconLoader2} spin /> Opening the project...
            </p>
          )}
        </div>
      </div>
    </DialogShell>
  );
}
