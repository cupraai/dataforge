import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { TopBar, REFRESH_INDICATOR_DELAY_MS } from "@/app/components/TopBar";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { homeFolder } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { queryWrapper } from "@/test/queryClient";

const noop = () => {};

const automation: AutomationActions = {
  job: null,
  queuedJobs: [],
  workflows: {
    workflows: [],
    startingWorkflow: null,
    onRunWorkflow: noop,
    onEditWorkflows: noop,
  },
  startContext: {
    hasFolder: true,
    starting: false,
    itemCount: 3,
    availability: {
      syspromptApplies: false,
      hasCaptionBackup: false,
      comfyRunPresetsAvailable: false,
      comfyShowcasePresetsAvailable: false,
    },
  },
  onEditSysprompt: noop,
  onRequestStart: noop,
  cancellingJob: false,
  onCancelJob: noop,
  onShowJobs: noop,
  issueCount: 0,
  duplicateGroupCount: 0,
  qualityCount: 0,
  candidateCount: 0,
};

function renderTopBar(refreshing: boolean) {
  const { wrapper: Queries } = queryWrapper();
  const props = {
    folder: homeFolder,
    refreshing,
    sidebarOpen: true,
    onShowSidebar: noop,
    activeTab: "files" as const,
    onSelectTab: noop,
    fileCount: homeFolder.items.length,
    reviewCount: 0,
    onNavigate: noop,
    onOpenQuickActions: noop,
    automation,
  };
  const view = render(
    <Queries>
      <NotificationsProvider>
        <TopBar {...props} />
      </NotificationsProvider>
    </Queries>,
  );
  return {
    ...view,
    setRefreshing: (next: boolean) =>
      view.rerender(
        <Queries>
          <NotificationsProvider>
            <TopBar {...props} refreshing={next} />
          </NotificationsProvider>
        </Queries>,
      ),
  };
}

describe("TopBar refresh indicator", () => {
  beforeEach(() => {
    installMockBackend();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not flash the refresh indicator for a brief reload shorter than the delay", () => {
    const { setRefreshing } = renderTopBar(false);

    setRefreshing(true);
    act(() => {
      vi.advanceTimersByTime(REFRESH_INDICATOR_DELAY_MS - 1);
    });
    expect(screen.queryByRole("status", { name: "Refreshing folder" })).toBeNull();

    setRefreshing(false);
    act(() => {
      vi.advanceTimersByTime(REFRESH_INDICATOR_DELAY_MS);
    });
    expect(screen.queryByRole("status", { name: "Refreshing folder" })).toBeNull();
  });

  it("shows the refresh indicator once a reload passes the delay and hides it immediately after", () => {
    const { setRefreshing } = renderTopBar(true);

    expect(screen.queryByRole("status", { name: "Refreshing folder" })).toBeNull();

    act(() => {
      vi.advanceTimersByTime(REFRESH_INDICATOR_DELAY_MS);
    });
    expect(screen.getByRole("status", { name: "Refreshing folder" })).toBeInTheDocument();

    setRefreshing(false);
    expect(screen.queryByRole("status", { name: "Refreshing folder" })).toBeNull();
  });
});
