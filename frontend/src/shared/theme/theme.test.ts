import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import indexHtml from "../../../index.html?raw";
import { parseThemePreference, THEME_CACHE_KEY } from "@/shared/preferences/uiPreferences";
import { renderHookWithQueryClient } from "@/test/queryClient";
import { resolveTheme, setThemePreference, useThemePreference, useThemeSync } from "./theme";

function stubSystemScheme(light: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: light,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", () => media);
  return {
    change(nextLight: boolean) {
      media.matches = nextLight;
      for (const listener of listeners) listener();
    },
  };
}

function respond(theme: string) {
  const body = {
    show_automation_specs: false,
    theme,
    jobs_drawer_filters: { job_types: [], status: "all", folder: "all" },
    gallery_cards: {
      small_caption_lines: 2,
      large_caption_lines: 4,
      megapixels: true,
      large_aspect_ratio: true,
      list_caption_preview: false,
    },
    editor: {
      line_wrap: true,
      line_numbers: true,
      caption_spellcheck: true,
      caption_spellcheck_language: "en-US",
      caption_suggestions: true,
    },
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** The server's copy of the UI settings, answered when the test says so. */
function holdServerTheme() {
  let answer: (theme: string) => void = () => {};
  const fetchMock = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return respond(JSON.parse(init.body as string).theme);
      return new Promise<Response>((resolve) => {
        answer = (theme) => resolve(respond(theme));
      });
    });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, answer: (theme: string) => answer(theme) };
}

afterEach(() => {
  delete (document as Partial<Document>).startViewTransition;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("theme", () => {
  it("resolves System from the OS scheme", () => {
    stubSystemScheme(true);
    expect(resolveTheme("system")).toBe("light");

    stubSystemScheme(false);
    expect(resolveTheme("system")).toBe("dark");
    expect(resolveTheme("light")).toBe("light");
  });

  it("adopts the server's choice on start and follows the OS while on System", async () => {
    const system = stubSystemScheme(false);
    const server = holdServerTheme();

    const { result } = renderHookWithQueryClient(() => {
      useThemeSync();
      return useThemePreference();
    });
    await act(async () => server.answer("system"));

    await waitFor(() => expect(result.current).toBe("system"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    act(() => system.change(true));
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("takes a choice made in another tab", () => {
    stubSystemScheme(false);
    holdServerTheme();
    const { result } = renderHookWithQueryClient(() => {
      useThemeSync();
      return useThemePreference();
    });

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "ui-theme", newValue: "light" }));
    });

    expect(result.current).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("a choice made here is applied, cached, persisted, and outranks a late server answer", async () => {
    stubSystemScheme(false);
    const server = holdServerTheme();
    const { result } = renderHookWithQueryClient(() => {
      useThemeSync();
      return useThemePreference();
    });

    act(() => setThemePreference("dark"));
    await act(async () => server.answer("light"));

    expect(result.current).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("ui-theme")).toBe("dark");
    await waitFor(() =>
      expect(server.fetchMock).toHaveBeenCalledWith(
        "/api/preferences/ui",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ theme: "dark" }) }),
      ),
    );
  });

  it("crossfades a switch with transitions held, and swaps at once under reduced motion", async () => {
    stubSystemScheme(false);
    holdServerTheme();
    renderHookWithQueryClient(() => useThemeSync());
    let finish: () => void = () => {};
    const startViewTransition = vi.fn<(swap: () => void) => ViewTransition>((swap) => {
      swap();
      return {
        finished: new Promise<undefined>((resolve) => (finish = () => resolve(undefined))),
      } as ViewTransition;
    });
    document.startViewTransition = startViewTransition;
    const root = document.documentElement;

    act(() => setThemePreference("light"));
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(root.dataset.theme).toBe("light");
    expect(root).toHaveClass("theme-switching");
    await act(async () => finish());
    expect(root).not.toHaveClass("theme-switching");

    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    act(() => setThemePreference("dark"));
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(root.dataset.theme).toBe("dark");
  });

  it("handles a skipped view transition whose ready and finished promises reject", async () => {
    stubSystemScheme(false);
    holdServerTheme();
    renderHookWithQueryClient(() => useThemeSync());
    const readyRejection = Promise.reject(new DOMException("Transition was skipped", "AbortError"));
    const finishedRejection = Promise.reject(
      new DOMException("Transition was skipped", "AbortError"),
    );
    document.startViewTransition = vi.fn<(swap: () => void) => ViewTransition>((swap) => {
      swap();
      return {
        ready: readyRejection,
        updateCallbackDone: Promise.resolve(undefined),
        finished: finishedRejection,
      } as unknown as ViewTransition;
    });
    const root = document.documentElement;

    act(() => setThemePreference("light"));
    await act(async () => {
      await Promise.allSettled([readyRejection, finishedRejection]);
    });

    expect(root.dataset.theme).toBe("light");
    expect(root).not.toHaveClass("theme-switching");
  });
});

/** Runs the inline script index.html runs before first paint. */
function runPrePaintScript() {
  const source = /<script>([\s\S]*?)<\/script>/.exec(indexHtml)?.[1];
  if (source === undefined) throw new Error("index.html has no inline pre-paint script");
  // oxlint-disable-next-line typescript/no-implied-eval -- the page's own script, as shipped
  new Function(source)();
}

describe("the pre-paint script in index.html", () => {
  it.each(["light", "dark", "system", null, "sepia"])(
    "picks the theme the app resolves for a stored %s",
    (stored) => {
      for (const light of [true, false]) {
        stubSystemScheme(light);
        if (stored === null) localStorage.removeItem(THEME_CACHE_KEY);
        else localStorage.setItem(THEME_CACHE_KEY, stored);
        delete document.documentElement.dataset.theme;

        runPrePaintScript();

        expect(document.documentElement.dataset.theme).toBe(
          resolveTheme(parseThemePreference(stored)),
        );
      }
    },
  );
});
