import type { ReactNode } from "react";
import { useTabList } from "@/shared/hooks/useTabList";
import { TabList } from "@/shared/ui/TabList";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { countOf } from "@/workspaces/studio/lib/story";
import type { FocusPanel } from "@/workspaces/studio/lib/studioView";

const PANEL_TABS: readonly FocusPanel[] = ["prompt", "settings"];

const PANEL_TAB_LABELS: Record<FocusPanel, string> = {
  prompt: "Prompt",
  settings: "Render settings",
};

interface SidePanelProps {
  promptCount: number;
  /** The prompt in Focus; the other views only have the settings here. */
  prompt: ReactNode;
  settings: ReactNode;
}

export function SidePanel({ promptCount, prompt, settings }: SidePanelProps) {
  const { view } = useStudio();
  const chosen = useStudioView(({ panel }) => panel);
  const tabs = useTabList(PANEL_TABS, chosen, (panel) => view.setState({ panel }));
  if (!prompt) {
    return (
      <aside className="studio__side" aria-label="Render settings">
        <header className="studio__side-head">
          <h2>Render settings</h2>
          <span>
            {promptCount === 0
              ? "No prompts yet"
              : promptCount === 1
                ? "1 prompt"
                : `All ${countOf(promptCount, "prompt")}`}
          </span>
        </header>
        {settings}
      </aside>
    );
  }
  return (
    <aside className="studio__side" aria-label={PANEL_TAB_LABELS[chosen]}>
      <TabList
        tabs={tabs}
        item={(id) => ({ label: PANEL_TAB_LABELS[id] })}
        label="Panel"
        className="studio__side-tabs"
      />
      <div className="studio__side-body" {...tabs.panelProps(chosen)}>
        {chosen === "prompt" ? prompt : settings}
      </div>
    </aside>
  );
}
