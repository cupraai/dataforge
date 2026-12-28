import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconChevronDown, iconPlay } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";

/** How many prompts each choice would render now. */
export interface RenderCounts {
  open: number;
  failed: number;
  /** The prompt last worked on. */
  current: number;
  all: number;
}

/** Renders what is new, changed or failed; the menu beside it has the other choices. */
export function RenderButton({ counts }: { counts: RenderCounts }) {
  const { renders } = useStudio();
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
          counts.open > 0 ? "Render what is new, changed or failed" : "Nothing is left to render"
        }
        shortcut={SHORTCUTS.studioRenderOpen}
      >
        <Button
          variant="primary"
          icon={iconPlay}
          className="studio-render__main"
          disabled={counts.open === 0}
          onClick={() => renders.start("open")}
        >
          {counts.open > 0 ? `Render ${counts.open}` : "Render"}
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
            label={`New, changed and failed (${counts.open})`}
            disabled={counts.open === 0}
            trailing={<ShortcutKeys shortcut={SHORTCUTS.studioRenderOpen} />}
            onSelect={pick(() => renders.start("open"))}
          />
          <MenuItem
            label={`Failed (${counts.failed})`}
            disabled={counts.failed === 0}
            onSelect={pick(() => renders.start("failed"))}
          />
          <MenuItem
            label="This prompt"
            disabled={counts.current === 0}
            trailing={<ShortcutKeys shortcut={SHORTCUTS.studioRender} />}
            onSelect={pick(() => {
              if (current !== null) renders.start({ prompt: current });
            })}
          />
          <MenuSeparator />
          <MenuItem
            label={`All prompts (${counts.all})`}
            description="Those that are up to date get another take"
            disabled={counts.all === 0}
            onSelect={pick(() => renders.start("all"))}
          />
        </Menu>
      </div>
    </div>
  );
}
