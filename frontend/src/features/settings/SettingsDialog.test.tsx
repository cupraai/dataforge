import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { SettingsDialog } from "./SettingsDialog";

let backend: ReturnType<typeof installMockBackend>;

beforeEach(() => {
  backend = installMockBackend();
});

const saves = () =>
  backend
    .requestsTo("/api/settings", "PUT")
    .map(([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>);

const SERVER: SettingsPageTarget = { section: "vision", page: "server" };
const SAMPLING: SettingsPageTarget = { section: "vision", page: "sampling" };
const MEDIA: SettingsPageTarget = { section: "vision", page: "media" };
const GENERATION: SettingsPageTarget = { section: "integrations", page: "integrations" };

function openOn(initialPage?: SettingsPageTarget, onClose = vi.fn<() => void>()) {
  const user = userEvent.setup();
  const view = renderWithProviders(<SettingsDialog onClose={onClose} initialPage={initialPage} />);
  return { ...view, onClose, user };
}

/** The label row of a setting, where its source and reset stand. */
const rowOf = (control: HTMLElement) => within(control.closest<HTMLElement>(".field")!);

describe("SettingsDialog", () => {
  it("saves a text when its field is left, and shows it as saved", async () => {
    const { user } = openOn(GENERATION);
    const comfy = await screen.findByRole("textbox", { name: "ComfyUI URL" });
    expect(comfy).toHaveAccessibleDescription("Default");

    await user.clear(comfy);
    await user.type(comfy, "http://127.0.0.1:9100");
    expect(saves()).toEqual([]);
    await user.tab();

    await waitFor(() => expect(saves()).toEqual([{ comfy_base_url: "http://127.0.0.1:9100" }]));
    expect(comfy).toHaveValue("http://127.0.0.1:9100");
    expect(comfy).toHaveAccessibleDescription("Saved");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("saves on Enter, and sends nothing for a text left as it was", async () => {
    const { user } = openOn(SERVER);
    const model = await screen.findByRole("textbox", { name: "Model" });

    await user.click(model);
    await user.tab();
    await user.type(model, "-q4{Enter}");

    await waitFor(() => expect(saves()).toEqual([{ vision_model: "Qwen/Qwen4-35B-A3B-q4" }]));
  });

  it("takes back what was typed on Escape, before the next one closes the dialog", async () => {
    const { user, onClose } = openOn(SERVER);
    const model = await screen.findByRole("textbox", { name: "Model" });

    await user.type(model, "-q4{Escape}");

    expect(model).toHaveValue("Qwen/Qwen4-35B-A3B");
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(saves()).toEqual([]);
  });

  it("saves what was typed when the dialog closes on it", async () => {
    const { user, unmount } = openOn(SERVER);
    await user.type(await screen.findByRole("textbox", { name: "Model" }), "-q4");

    unmount();

    await waitFor(() => expect(saves()).toEqual([{ vision_model: "Qwen/Qwen4-35B-A3B-q4" }]));
  });

  it("keeps a refused text with the reason, and drops the reason on the next key", async () => {
    const serve = backend.fetchMock.getMockImplementation()!;
    backend.fetchMock.mockImplementation(async (input, init) =>
      String(input) === "/api/settings" && init?.method === "PUT"
        ? new Response(JSON.stringify({ detail: "Server URL must use a port from 1 to 65535." }), {
            status: 422,
          })
        : serve(input, init),
    );
    const { user } = openOn(SERVER);
    const url = await screen.findByRole("textbox", { name: "Server URL" });

    await user.clear(url);
    await user.type(url, "http://127.0.0.1:0{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Server URL must use a port from 1 to 65535.",
    );
    expect(url).toHaveValue("http://127.0.0.1:0");
    expect(url).toBeInvalid();
    await user.type(url, "1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
  });

  it("reverts a refused text value on Escape without closing the dialog, then closes on the next", async () => {
    const serve = backend.fetchMock.getMockImplementation()!;
    backend.fetchMock.mockImplementation(async (input, init) =>
      String(input) === "/api/settings" && init?.method === "PUT"
        ? new Response(JSON.stringify({ detail: "Server URL must use a port from 1 to 65535." }), {
            status: 422,
          })
        : serve(input, init),
    );
    const { user, onClose } = openOn(SERVER);
    const url = await screen.findByRole("textbox", { name: "Server URL" });

    await user.clear(url);
    await user.type(url, "http://127.0.0.1:0{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Server URL must use a port from 1 to 65535.",
    );

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(url).toHaveValue("http://127.0.0.1:8888/v1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("reverts a refused or dirty numeric field on Escape without closing the dialog", async () => {
    const { user, onClose } = openOn(SERVER);
    const tokens = await screen.findByRole("textbox", { name: "Max tokens" });

    // Uncommitted dirty draft reverts on Escape and keeps Settings open.
    await user.clear(tokens);
    await user.type(tokens, "99999{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(tokens).toHaveValue("16384");

    // Refused value submitted with Enter also reverts on Escape and keeps Settings open.
    await user.clear(tokens);
    await user.type(tokens, "-5{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Max tokens needs a whole number of at least 1.",
    );
    expect(tokens).toHaveValue("-5");

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(tokens).toHaveValue("16384");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Typing over a refusal and pressing Escape reverts all the way to the saved value.
    await user.clear(tokens);
    await user.type(tokens, "-5{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Max tokens needs a whole number of at least 1.",
    );
    await user.type(tokens, "9{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(tokens).toHaveValue("16384");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // A clean field still closes Settings on Escape.
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(saves()).toEqual([]);
  });

  it("refuses an empty text without asking the server", async () => {
    const { user } = openOn(SERVER);
    const model = await screen.findByRole("textbox", { name: "Model" });

    await user.clear(model);
    await user.tab();

    expect(await screen.findByRole("alert")).toHaveTextContent("Model needs a value.");
    expect(saves()).toEqual([]);
  });

  it("keeps a number out of range in its field with the reason, and saves nothing", async () => {
    const { user } = openOn(SERVER);
    const tokens = await screen.findByRole("textbox", { name: "Max tokens" });

    await user.clear(tokens);
    await user.type(tokens, "-5");
    await user.tab();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Max tokens needs a whole number of at least 1.",
    );
    expect(tokens).toHaveValue("-5");
    expect(tokens).toBeInvalid();
    expect(saves()).toEqual([]);

    await user.clear(tokens);
    await user.type(tokens, "4096{Enter}");
    await waitFor(() => expect(saves()).toEqual([{ vision_max_tokens: 4096 }]));
    expect(tokens).toHaveValue("4096");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("refuses text that is no whole number instead of rounding or dropping it", async () => {
    const { user } = openOn(SERVER);
    const tokens = await screen.findByRole("textbox", { name: "Max tokens" });

    for (const text of ["10.7", "many"]) {
      await user.clear(tokens);
      await user.type(tokens, `${text}{Enter}`);
      expect(await screen.findByRole("alert")).toHaveTextContent(/needs a whole number/);
      expect(tokens).toHaveValue(text);
    }
    expect(saves()).toEqual([]);
  });

  it("resets one saved value from its row, and leaves the others alone", async () => {
    await backend.fetchMock.getMockImplementation()!("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ vision_model: "model-b" }),
    });
    backend.fetchMock.mockClear();
    const { user } = openOn(SERVER);
    const model = await screen.findByRole("textbox", { name: "Model" });
    expect(model).toHaveValue("model-b");

    await user.click(rowOf(model).getByRole("button", { name: "Reset Model" }));

    expect(model).toHaveValue("Qwen/Qwen4-35B-A3B");
    expect(model).toHaveAccessibleDescription("Default");
    await waitFor(() => expect(saves()).toEqual([{ reset: ["vision_model"] }]));
  });

  it("sets sampling with sliders, saves where the drag ends and resets the whole group", async () => {
    const { user } = openOn(SAMPLING);
    const thinking = within(await screen.findByRole("region", { name: "Thinking" }));
    const temperature = thinking.getByRole("slider", { name: "Temperature" });
    const resetAll = thinking.getByRole("button", { name: "Reset Thinking" });
    expect(resetAll).toBeDisabled();
    expect(thinking.getByRole("slider", { name: "Min-p" })).toHaveAttribute(
      "aria-valuetext",
      "Off",
    );

    fireEvent.change(temperature, { target: { value: "0.5" } });
    fireEvent.change(temperature, { target: { value: "0.7" } });
    expect(temperature).toHaveAttribute("aria-valuetext", "0.70");

    await waitFor(() => expect(saves()).toEqual([{ thinking_temperature: 0.7 }]));
    await user.click(resetAll);
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toEqual({ reset: ["thinking_temperature"] });
    expect(temperature).toHaveAttribute("aria-valuetext", "1.00");
  });

  it("sets pixel budgets in megapixels and stores them in pixels", async () => {
    openOn(MEDIA);
    const budget = await screen.findByRole("slider", { name: "Pixel budget" });
    expect(budget).toHaveAttribute("aria-valuetext", "2.00 MP");
    expect(screen.getByText(/^A 15-second clip sends 32 frames\./)).toBeInTheDocument();

    fireEvent.change(budget, { target: { value: "1.5" } });

    await waitFor(() => expect(saves()).toEqual([{ image_max_pixels: 1.5 * 1024 * 1024 }]));
  });

  it("finds a setting by name and opens its page", async () => {
    const { user } = openOn();
    const search = screen.getByRole("searchbox", { name: "Find a setting" });

    await user.type(search, "cache");
    await user.click(screen.getByRole("button", { name: /^Cache limit/ }));
    expect(await screen.findByRole("textbox", { name: "Cache limit" })).toBeVisible();

    await user.clear(search);
    await user.type(search, "draft caption");
    expect(screen.queryByText("No setting matches.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Draft threshold/ }));
    expect(await screen.findByRole("textbox", { name: "Draft threshold" })).toBeVisible();

    await user.clear(search);
    await user.type(search, "nothing like this");
    expect(screen.getByText("No setting matches.")).toBeInTheDocument();
  });

  it("clears the thumbnail cache and moves thumbnails to a new epoch", async () => {
    const { user } = openOn({ section: "data", page: "storage" });
    const storedEpoch = () => Number(localStorage.getItem("thumbnail-epoch") ?? 0);
    const epoch = storedEpoch();

    expect(await screen.findByText("1,200 thumbnails")).toBeInTheDocument();
    expect(screen.getByText("48.0 MB of 2,048 MB")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear cache" }));

    expect(await screen.findByText(/Cleared 1,200 thumbnails \(48\.0 MB\)/)).toBeInTheDocument();
    expect(screen.getByText("0 thumbnails")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear cache" })).toBeDisabled();
    expect(storedEpoch()).toBe(epoch + 1);
  });

  it("asks the browser before turning desktop notifications on", async () => {
    const requestPermission = vi.fn<() => Promise<NotificationPermission>>(() =>
      Promise.resolve("granted"),
    );
    vi.stubGlobal("Notification", { permission: "default", requestPermission });
    const { user } = openOn({ section: "notifications", page: "notifications" });
    const errorsOnly = screen.getByRole("radio", { name: "Errors only" });
    expect(errorsOnly).toBeDisabled();

    await user.click(screen.getByRole("switch", { name: "Show desktop notifications" }));

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("switch", { name: "Show desktop notifications" })).toBeChecked();
    await user.click(errorsOnly);
    await waitFor(() => expect(backend.requestsTo("/api/preferences/ui", "PUT")).toHaveLength(2));
  });

  it("leaves desktop notifications off when the browser refuses them", async () => {
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: () => Promise.resolve("denied"),
    });
    const { user } = openOn({ section: "notifications", page: "notifications" });
    const enable = screen.getByRole("switch", { name: "Show desktop notifications" });

    await user.click(enable);

    expect(enable).not.toBeChecked();
    expect(screen.getByText(/blocks notifications from DataForge/)).toBeInTheDocument();
  });

  it("moves between sections and pages with the arrow keys", async () => {
    const { user } = openOn(SERVER);

    screen.getByRole("tab", { name: "Vision model" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("tab", { name: "Integrations" })).toHaveFocus();
    expect(await screen.findByRole("textbox", { name: "ComfyUI URL" })).toBeVisible();

    screen.getByRole("tab", { name: "Generation" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Training" })).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Fizgig" })).toBeVisible();
  });
});
