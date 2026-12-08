import { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { SettingsDialog } from "./SettingsDialog";

let backend: ReturnType<typeof installMockBackend>;

beforeEach(() => {
  backend = installMockBackend();
});

const settingsRequests = (method: string) => backend.requestsTo("/api/settings", method);

async function openDialog(section = "Vision model", onClose = vi.fn<() => void>()) {
  const user = userEvent.setup();
  renderWithProviders(<SettingsDialog onClose={onClose} />);
  await screen.findByRole("textbox", { name: "Server URL", hidden: true });
  await user.click(screen.getByRole("tab", { name: new RegExp(`^${section}`) }));
  return { onClose, user };
}

describe("SettingsDialog", () => {
  it("shows where each value comes from and saves nothing until edited", async () => {
    await openDialog();

    expect(screen.getByRole("textbox", { name: "Server URL" })).toHaveValue(
      "http://127.0.0.1:8888/v1",
    );
    expect(screen.getByRole("textbox", { name: "Server URL" })).toHaveAccessibleDescription(
      "Default",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("reads fresh settings when reopened without marking cached values as edits", async () => {
    const user = userEvent.setup();
    function ReopenSettings() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Reopen settings
          </button>
          {open && <SettingsDialog onClose={() => setOpen(false)} />}
        </>
      );
    }
    renderWithProviders(<ReopenSettings />);
    await screen.findByRole("textbox", { name: "Model", hidden: true });
    await user.click(screen.getByRole("button", { name: "Close" }));
    const serve = backend.fetchMock.getMockImplementation()!;
    await serve("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ vision_model: "new-model" }),
    });
    await user.click(screen.getByRole("button", { name: "Reopen settings" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Model", hidden: true })).toHaveValue("new-model"),
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(settingsRequests("PUT")).toHaveLength(0);
  });

  it("saves only the edited value and stays open", async () => {
    const { onClose, user } = await openDialog("Integrations");

    const comfy = screen.getByRole("textbox", { name: "ComfyUI URL" });
    await user.clear(comfy);
    await user.type(comfy, "http://127.0.0.1:9100");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/^Settings saved\./)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    const [[, init]] = settingsRequests("PUT");
    expect(JSON.parse(init?.body as string)).toEqual({ comfy_base_url: "http://127.0.0.1:9100" });
  });

  it("makes the saved values the new baseline", async () => {
    const { user } = await openDialog("Integrations");
    const comfy = screen.getByRole("textbox", { name: "ComfyUI URL" });
    await user.clear(comfy);
    await user.type(comfy, "http://127.0.0.1:9100");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/^Settings saved\./);

    expect(comfy).toHaveValue("http://127.0.0.1:9100");
    expect(comfy).toHaveAccessibleDescription(/^Saved/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(
      within(screen.getByRole("tab", { name: /^Integrations/ })).queryByLabelText("Unsaved"),
    ).not.toBeInTheDocument();

    await user.type(comfy, "1");
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(settingsRequests("PUT")).toHaveLength(2));
    const [, [, second]] = settingsRequests("PUT");
    expect(JSON.parse(second?.body as string)).toEqual({
      comfy_base_url: "http://127.0.0.1:91001",
    });
  });

  it("marks the section holding an unsaved change", async () => {
    const { user } = await openDialog();

    await user.type(screen.getByRole("textbox", { name: "Model" }), "-q4");

    expect(
      within(screen.getByRole("tab", { name: /Vision model/ })).getByLabelText("Unsaved"),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Model" })).toHaveAccessibleDescription("Edited");
  });

  it("refuses a malformed number without asking the server", async () => {
    const { onClose, user } = await openDialog();

    await user.type(screen.getByRole("spinbutton", { name: "Draft threshold (chars)" }), ".5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Draft threshold needs a whole number of at least 1.",
    );
    expect(screen.getByRole("spinbutton", { name: "Draft threshold (chars)" })).toBeInvalid();
    expect(settingsRequests("PUT")).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the server's reason when it refuses a value", async () => {
    const serve = backend.fetchMock.getMockImplementation()!;
    backend.fetchMock.mockImplementation(async (input, init) =>
      String(input) === "/api/settings" && init?.method === "PUT"
        ? new Response(JSON.stringify({ detail: "Server URL must use a port from 1 to 65535." }), {
            status: 422,
          })
        : serve(input, init),
    );
    const { onClose, user } = await openDialog();

    await user.type(screen.getByRole("textbox", { name: "Server URL" }), "0");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Server URL must use a port from 1 to 65535.",
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("resets a saved value back to its fallback", async () => {
    const serve = backend.fetchMock.getMockImplementation()!;
    await serve("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ vision_model: "model-b" }),
    });
    backend.fetchMock.mockClear();
    const { user } = await openDialog();

    const model = screen.getByRole("textbox", { name: "Model" });
    expect(model).toHaveValue("model-b");
    expect(model).toHaveAccessibleDescription("Saved Overrides default Qwen/Qwen4-35B-A3B");

    await user.click(screen.getByRole("button", { name: "Reset Model" }));

    expect(model).toHaveValue("Qwen/Qwen4-35B-A3B");
    expect(model).toHaveAccessibleDescription("Will reset Returns to the default on save");

    await user.click(screen.getByRole("button", { name: "Undo reset of Model" }));

    expect(model).toHaveValue("model-b");
    expect(model).toHaveAccessibleDescription("Saved Overrides default Qwen/Qwen4-35B-A3B");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Reset Model" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(settingsRequests("PUT")).toHaveLength(1));
    const [[, init]] = settingsRequests("PUT");
    expect(JSON.parse(init?.body as string)).toEqual({ reset: ["vision_model"] });
  });

  it("clears the thumbnail cache and moves thumbnails to a new epoch", async () => {
    const { user } = await openDialog("Data");
    await user.click(screen.getByRole("tab", { name: "Storage" }));
    const storedEpoch = () => Number(localStorage.getItem("thumbnail-epoch") ?? 0);
    const epoch = storedEpoch();

    const stats = await screen.findByRole("status");
    expect(await within(stats).findByText("1,200")).toBeInTheDocument();
    expect(within(stats).getByText("48.0 MB")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear cache" }));

    expect(await screen.findByText(/Cleared 1,200 thumbnails \(48\.0 MB\)/)).toBeInTheDocument();
    expect(within(stats).getByText("0")).toBeInTheDocument();
    expect(within(stats).getByText("0 B")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear cache" })).toBeDisabled();
    expect(storedEpoch()).toBe(epoch + 1);
  });

  it("leaves tagging off by default and saves turning it on as a UI preference", async () => {
    const { user } = await openDialog("Tagging");

    const enable = screen.getByRole("checkbox", { name: "Tag favorite folders" });
    expect(enable).not.toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("spinbutton", { name: "Minimum confidence" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Re-tag everything" })).not.toBeInTheDocument();

    await user.click(enable);
    expect(
      await screen.findByRole("spinbutton", { name: "Minimum confidence" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(backend.requestsTo("/api/preferences/ui", "PUT")).toHaveLength(1));
    const [[, init]] = backend.requestsTo("/api/preferences/ui", "PUT");
    expect(JSON.parse(init?.body as string)).toEqual({ tagging_enabled: true });
    expect(settingsRequests("PUT")).toHaveLength(0);
  });

  it("asks the browser before turning desktop notifications on", async () => {
    const requestPermission = vi.fn<() => Promise<NotificationPermission>>(() =>
      Promise.resolve("granted"),
    );
    vi.stubGlobal("Notification", { permission: "default", requestPermission });
    const { user } = await openDialog("Notifications");
    expect(screen.queryByLabelText("Send to the desktop")).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Show desktop notifications" }));

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("checkbox", { name: "Show desktop notifications" })).toBeChecked();
    expect(screen.getByLabelText("Send to the desktop")).toHaveValue("all");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(backend.requestsTo("/api/preferences/ui", "PUT")).toHaveLength(1));
    const [[, init]] = backend.requestsTo("/api/preferences/ui", "PUT");
    expect(JSON.parse(init?.body as string)).toEqual({
      desktop_notifications: true,
      desktop_notification_level: "all",
    });
  });

  it("narrows desktop notifications to errors", async () => {
    vi.stubGlobal("Notification", {
      permission: "granted",
      requestPermission: () => Promise.resolve("granted"),
    });
    const { user } = await openDialog("Notifications");

    await user.click(screen.getByRole("checkbox", { name: "Show desktop notifications" }));
    await user.selectOptions(screen.getByLabelText("Send to the desktop"), "Errors only");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(backend.requestsTo("/api/preferences/ui", "PUT")).toHaveLength(1));
    const [[, init]] = backend.requestsTo("/api/preferences/ui", "PUT");
    expect(JSON.parse(init?.body as string)).toEqual({
      desktop_notifications: true,
      desktop_notification_level: "errors",
    });
  });

  it("leaves desktop notifications off when the browser refuses them", async () => {
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: () => Promise.resolve("denied"),
    });
    const { user } = await openDialog("Notifications");
    const enable = screen.getByRole("checkbox", { name: "Show desktop notifications" });

    await user.click(enable);

    expect(enable).not.toBeChecked();
    expect(screen.getByText(/blocks notifications from DataForge/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("edits the vocabulary on its own page and saves it with the dialog", async () => {
    localStorage.setItem("tagging-enabled", "true");
    const { onClose, user } = await openDialog("Tagging");

    await user.click(screen.getByRole("tab", { name: "Vocabulary" }));
    const terms = await screen.findByRole("textbox", { name: "Terms" });
    await waitFor(() => expect(terms).toHaveValue("# mine\nred dress\n"));
    expect(screen.getByText(/adds 1 term to the 302 built-in terms/)).toBeInTheDocument();

    await user.type(terms, "hot air balloon");
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/^Settings saved\./)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    const [[, init]] = backend.requestsTo("/api/system/tagging/vocabulary", "PUT");
    expect(JSON.parse(init?.body as string)).toEqual({
      text: "# mine\nred dress\nhot air balloon",
    });
    expect(settingsRequests("PUT")).toHaveLength(0);
  });

  it("has no vocabulary page while tagging is off", async () => {
    await openDialog("Tagging");

    expect(screen.getByRole("checkbox", { name: "Tag favorite folders" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Vocabulary" })).not.toBeInTheDocument();
    expect(backend.requestsTo("/api/system/tagging/vocabulary", "GET")).toHaveLength(0);
  });

  it("sends every tagged file back to the tagger on request", async () => {
    localStorage.setItem("tagging-enabled", "true");
    const { user } = await openDialog("Tagging");

    const retag = await screen.findByRole("button", { name: "Re-tag everything" });
    await waitFor(() => expect(retag).toBeEnabled());
    await user.click(retag);

    expect(await screen.findByText(/12 files go back to the tagger/)).toBeInTheDocument();
    expect(backend.requestsTo("/api/system/tagging/retag", "POST")).toHaveLength(1);
  });

  it("shows why tagging is not running and saves its confidence", async () => {
    localStorage.setItem("tagging-enabled", "true");
    backend = installMockBackend({
      taggingStatus: {
        state: "unavailable",
        detail: "Install the optional tagging requirements.",
        model: "yolov8x-worldv2.pt",
        vocabulary_size: 280,
        pending: 0,
        folder: null,
      },
    });
    const { user } = await openDialog("Tagging");

    const stats = await screen.findByRole("status");
    expect(await within(stats).findByText("Not installed")).toBeInTheDocument();
    expect(within(stats).getByText("280 terms")).toBeInTheDocument();
    expect(screen.getByText("Install the optional tagging requirements.")).toBeInTheDocument();

    const confidence = screen.getByRole("spinbutton", { name: "Minimum confidence" });
    await user.clear(confidence);
    await user.type(confidence, "0.4");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(settingsRequests("PUT")).toHaveLength(1));
    const [[, init]] = settingsRequests("PUT");
    expect(JSON.parse(init?.body as string)).toEqual({ tag_min_confidence: 0.4 });
  });

  it("moves between sections with the arrow keys", async () => {
    const { user } = await openDialog();

    screen.getByRole("tab", { name: /^Vision model/ }).focus();
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{ArrowDown}");

    expect(screen.getByRole("tab", { name: /^Integrations/ })).toHaveFocus();
    expect(screen.getByRole("textbox", { name: "ComfyUI URL" })).toBeVisible();
  });

  it("moves between the vision model's pages with the arrow keys", async () => {
    const { user } = await openDialog();

    screen.getByRole("tab", { name: "Server" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("tab", { name: "Sampling" })).toHaveFocus();
    expect(screen.getAllByRole("spinbutton", { name: "Temperature" })).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Thinking" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Thinking off" })).toBeVisible();
  });

  it("shows the page holding a refused value, wherever the user is", async () => {
    const { user } = await openDialog();
    await user.click(screen.getByRole("tab", { name: "Media input" }));
    await user.clear(screen.getByRole("spinbutton", { name: "Max keyframes (per video)" }));
    await user.click(screen.getByRole("tab", { name: "Server" }));
    await user.click(screen.getByRole("tab", { name: /^Integrations/ }));

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Max keyframes needs a whole number of at least 1.",
    );
    expect(screen.getByRole("tab", { name: /^Vision model/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: /^Media input/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(settingsRequests("PUT")).toHaveLength(0);
  });
});
