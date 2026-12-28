import { formatDuration } from "@/entities/operation/jobs";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconChevronDown, iconPlay } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";

/** What one choice would render now. */
export interface RenderPlan {
  count: number;
  /** How long that usually takes; null while a workflow of it has rendered nothing yet. */
  seconds: number | null;
}

export interface RenderPlans {
  open: RenderPlan;
  failed: RenderPlan;
  /** The prompt last worked on. */
  current: RenderPlan;
  all: RenderPlan;
}

function timeOf({ count, seconds }: RenderPlan): string | undefined {
  return count > 0 && seconds !== null ? `About ${formatDuration(seconds)}` : undefined;
}

/** Renders what is new, changed or failed; the menu beside it has the other choices. */
export function RenderButton({ plans }: { plans: RenderPlans }) {
  const { renders } = useStudio();
  const { open, failed, all } = plans;
  const menu = usePopupMenu();
  const current = useStudioView((view) => view.current);
  const pick = (action: () => void) => () => {
    menu.close();
    action();
  };
  return (
    <div className="studio-render">
      <Tooltip
        content={
          open.count > 0 ? "Render what is new, changed or failed" : "Nothing is left to render"
        }
        shortcut={SHORTCUTS.studioRenderOpen}
      >
        <Button
          variant="primary"
          icon={iconPlay}
          className="studio-render__main"
          disabled={open.count === 0}
          onClick={() => renders.start("open")}
        >
          {open.count > 0 ? `Render ${open.count}` : "Render"}
        </Button>
      </Tooltip>
      <div ref={menu.rootRef}>
        <Button
          variant="primary"
          iconOnly
          icon={iconChevronDown}
          className="studio-render__more"
          aria-label="More to render"
          {...menu.triggerProps}
        />
        <Menu menu={menu} label="Render" placement="bottom-end" className="studio-render__menu">
          <MenuItem
            label={`New, changed and failed (${open.count})`}
            description={timeOf(open)}
            disabled={open.count === 0}
            trailing={<ShortcutKeys shortcut={SHORTCUTS.studioRenderOpen} />}
            onSelect={pick(() => renders.start("open"))}
          />
          <MenuItem
            label={`Failed (${failed.count})`}
            description={timeOf(failed)}
            disabled={failed.count === 0}
            onSelect={pick(() => renders.start("failed"))}
          />
          <MenuItem
            label="This prompt"
            description={timeOf(plans.current)}
            disabled={plans.current.count === 0}
            trailing={<ShortcutKeys shortcut={SHORTCUTS.studioRender} />}
            onSelect={pick(() => {
              if (current !== null) renders.start({ prompt: current });
            })}
          />
          <MenuSeparator />
          <MenuItem
            label={`All prompts (${all.count})`}
            description={[timeOf(all), "Those that are up to date get another take"]
              .filter(Boolean)
              .join(". ")}
            disabled={all.count === 0}
            onSelect={pick(() => renders.start("all"))}
          />
        </Menu>
      </div>
    </div>
  );
}
