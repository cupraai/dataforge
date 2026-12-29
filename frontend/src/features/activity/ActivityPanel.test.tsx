import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { applyJobServerEvent } from "@/entities/operation/applyJobEvent";
import { jobKeys } from "@/entities/operation/jobQueries";
import { EMPTY_LIVE_JOBS } from "@/entities/operation/jobsCache";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import type { ExternalJobsResponse } from "@/shared/types";
import { AppProviders } from "@/test/AppProviders";
import { externalJob, externalJobsListing } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { createTestQueryClient } from "@/test/queryClient";
import { ActivityPanel } from "./ActivityPanel";

function renderTrainingTab(
  external: ExternalJobsResponse,
  options: { onOpenSettingsPage?: (target: SettingsPageTarget) => void } = {},
) {
  const client = createTestQueryClient();
  client.setQueryData(jobKeys.live, EMPTY_LIVE_JOBS);
  client.setQueryData(jobKeys.external, external);
  useActivityPanelStore.getState().openActivity("training");

  const onOpenSettingsPage =
    options.onOpenSettingsPage ?? vi.fn<(target: SettingsPageTarget) => void>();

  render(
    <AppProviders client={client}>
      <ActivityPanel
        onOpenFolder={vi.fn<(path: string) => void>()}
        onOpenSettingsPage={onOpenSettingsPage}
      />
    </AppProviders>,
  );

  return {
    client,
    panel: screen.getByRole("tabpanel", { name: /^Training/ }),
    onOpenSettingsPage,
  };
}

describe("ActivityPanel Training tab", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("shows unreachable trainer status instead of 'No training is running.' when all trainers are offline", async () => {
    const user = userEvent.setup();
    const { panel, onOpenSettingsPage } = renderTrainingTab(
      externalJobsListing([], { available: [] }),
    );

    expect(within(panel).queryByText("No training is running.")).not.toBeInTheDocument();
    expect(within(panel).getByText("Could not reach any trainers.")).toBeInTheDocument();
    expect(within(panel).getByText("AI-Toolkit")).toBeInTheDocument();
    expect(within(panel).getByText("Fizgig")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Configure integrations" }));
    expect(onOpenSettingsPage).toHaveBeenCalledExactlyOnceWith({
      section: "integrations",
      page: "trainers",
    });
  });

  it("names a single unreachable trainer clearly and keeps Configure integrations accessible", async () => {
    const user = userEvent.setup();
    const { panel, onOpenSettingsPage } = renderTrainingTab({
      jobs: [],
      trainers: [{ provider: "ai_toolkit", available: false }],
      active_count: 0,
      revision: 1,
    });

    expect(within(panel).queryByText("No training is running.")).not.toBeInTheDocument();
    expect(within(panel).getByText("Could not reach AI-Toolkit.")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Configure integrations" }));
    expect(onOpenSettingsPage).toHaveBeenCalledExactlyOnceWith({
      section: "integrations",
      page: "trainers",
    });
  });

  it("keeps 'No training is running.' when all trainers are reachable and idle", () => {
    const { panel } = renderTrainingTab(
      externalJobsListing([], { available: ["ai_toolkit", "fizgig"] }),
    );

    expect(within(panel).getByText("No training is running.")).toBeInTheDocument();
    expect(within(panel).queryByText(/Could not reach/)).not.toBeInTheDocument();
    expect(
      within(panel).getByRole("button", { name: "Configure integrations" }),
    ).toBeInTheDocument();
  });

  it("shows both the idle message and the unreachable trainer note when only one trainer answers", () => {
    const { panel } = renderTrainingTab(externalJobsListing([], { available: ["ai_toolkit"] }));

    expect(within(panel).getByText("No training is running.")).toBeInTheDocument();
    expect(within(panel).getByText("Could not reach Fizgig.")).toBeInTheDocument();
  });

  it("shows a compact status note when an active run exists while another trainer is unreachable", async () => {
    const user = userEvent.setup();
    const { panel, onOpenSettingsPage } = renderTrainingTab(
      externalJobsListing([externalJob({ provider: "ai_toolkit", name: "portrait_lora" })], {
        available: ["ai_toolkit"],
      }),
    );

    expect(within(panel).getByText("portrait_lora")).toBeInTheDocument();
    const note = within(panel).getByRole("status");
    expect(note).toHaveTextContent("Could not reach Fizgig.");

    await user.click(within(note).getByRole("button", { name: "Configure integrations" }));
    expect(onOpenSettingsPage).toHaveBeenCalledExactlyOnceWith({
      section: "integrations",
      page: "trainers",
    });
  });

  it("keeps 'No training is running.' when trainer states have not loaded yet", () => {
    const { panel } = renderTrainingTab({
      jobs: [],
      trainers: [],
      active_count: 0,
      revision: 0,
    });

    expect(within(panel).getByText("No training is running.")).toBeInTheDocument();
    expect(within(panel).queryByText(/Could not reach/)).not.toBeInTheDocument();
  });

  it("switches from offline to idle live when a trainer comes back online", async () => {
    const { client, panel } = renderTrainingTab(externalJobsListing([], { available: [] }));

    expect(within(panel).getByText("Could not reach any trainers.")).toBeInTheDocument();

    act(() => {
      applyJobServerEvent(client, {
        type: "external_jobs",
        ...externalJobsListing([], { available: ["ai_toolkit", "fizgig"], revision: 2 }),
      });
    });

    expect(await within(panel).findByText("No training is running.")).toBeInTheDocument();
    expect(within(panel).queryByText(/Could not reach/)).not.toBeInTheDocument();
  });
});
