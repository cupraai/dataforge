import "./animationEvent";
import "./nativeDialog";
import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vite-plus/test";
import { resetAllStores } from "@/shared/stores/storeRegistry";

// An App-level step re-renders the whole tree: ~300ms here, past the 1s default on CI runners.
configure({ asyncUtilTimeout: 3000 });

vi.mock("@uiw/react-codemirror", async () => {
  const { MockCodeMirror } = await import("./mockCodeMirror");
  return { default: MockCodeMirror };
});

vi.mock("@/entities/caption/editor/codeEditorTheme", () => ({
  getCodeEditorHighlightExtension: () => [],
}));

vi.mock("@codemirror/lang-markdown", () => ({
  markdown: () => [],
  markdownLanguage: {},
}));

vi.mock("@codemirror/lang-yaml", () => ({
  yaml: () => [],
}));

vi.mock("@codemirror/lang-json", () => ({
  json: () => [],
}));

vi.mock("@codemirror/view", () => ({
  EditorView: {
    lineWrapping: {},
    contentAttributes: {
      of: (attrs: Record<string, string>) => ({ __mockContentAttrs: attrs }),
    },
    editorAttributes: { of: () => [] },
    editable: { of: () => [] },
    domEventHandlers: () => [],
    updateListener: { of: () => [] },
    decorations: {
      compute: () => [],
      from: () => [],
    },
  },
  Decoration: {
    mark: () => ({ range: () => ({}) }),
    widget: () => ({ range: () => ({}) }),
    line: () => ({ range: () => ({}) }),
    set: () => ({}),
    none: {},
  },
  WidgetType: class {},
  ViewPlugin: {
    fromClass: () => [],
  },
  keymap: { of: () => [] },
}));

vi.mock("@codemirror/state", () => ({
  EditorState: {
    transactionFilter: { of: () => [] },
  },
  Prec: { highest: (extension: unknown) => extension },
  RangeSetBuilder: class {
    add() {}
    finish() {
      return {};
    }
  },
  StateEffect: {
    define: () => ({
      of: (value: unknown) => ({ value, is: () => false }),
    }),
  },
  StateField: {
    define: () => ({}),
  },
}));

// The widgets of a JSON caption need the real editor; their own tests bring it back.
vi.mock("@/entities/caption/editor/codeEditorIdeogramParts", () => ({
  captionNotePosition: () => 0,
  ideogramPartsOf: () => ({ elements: [], colors: [], palettes: [], choices: [], list: null }),
}));

vi.mock("@/entities/caption/editor/codeEditorJsonEdits", () => ({
  NEW_BOX: { top: 350, left: 350, bottom: 650, right: 650 },
}));

vi.mock("@/entities/caption/editor/codeEditorJsonWidgets", () => ({
  captionWidgets: () => [],
  reportElementAtCursor: () => [],
}));

vi.mock("@codemirror/search", () => ({
  search: () => [],
}));

function createVirtualizerMock(options: {
  count: number;
  getScrollElement?: () => Element | null;
}) {
  const items = Array.from({ length: options.count }, (_, index) => ({
    key: index,
    index,
    start: index * 340,
  }));
  return {
    getTotalSize: () => 340 * options.count,
    getVirtualItems: () => items,
    measurementsCache: items,
    measureElement: () => {},
    measure: () => {},
    scrollToOffset: (offset: number) => {
      const element = options.getScrollElement?.();
      if (element) element.scrollTop = offset;
    },
    options: { scrollMargin: 0 },
  };
}

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: createVirtualizerMock,
  useWindowVirtualizer: createVirtualizerMock,
}));

class MemoryStorage implements Storage {
  private store = new Map<string, string>();

  get length() {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

Object.defineProperty(window, "localStorage", {
  value: new MemoryStorage(),
  writable: true,
});

Object.defineProperty(window, "sessionStorage", {
  value: new MemoryStorage(),
  writable: true,
});

const clipboardMock = {
  writeText: vi.fn<typeof navigator.clipboard.writeText>().mockResolvedValue(undefined),
};

Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: clipboardMock,
});

Object.defineProperty(window, "scrollY", { value: 0, writable: true });
window.scrollTo = vi.fn<(...args: unknown[]) => void>();

// jsdom has no Element.scrollTo; with no layout, an instant scroll is just the scrollTop write.
Element.prototype.scrollTo = function scrollTo(
  this: Element,
  optionsOrX?: ScrollToOptions | number,
  y?: number,
) {
  const top = typeof optionsOrX === "number" ? y : optionsOrX?.top;
  if (top !== undefined) this.scrollTop = top;
};

// jsdom logs "Not implemented" for HTMLMediaElement.load during video prefetch, and for pause
// when a card's hover preview unmounts.
Object.defineProperty(HTMLMediaElement.prototype, "load", {
  configurable: true,
  writable: true,
  value: function load(this: HTMLMediaElement) {},
});

Object.defineProperty(HTMLMediaElement.prototype, "pause", {
  configurable: true,
  writable: true,
  value: function pause(this: HTMLMediaElement) {},
});

// jsdom logs "Not implemented" and returns null; canvas callers already bail on null.
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  writable: true,
  value: function getContext(this: HTMLCanvasElement) {
    return null;
  },
});

// Unmocked requests go to jsdom's origin, where whatever listens on this machine would answer.
// Refused like an unreachable server, then failed in afterEach: mock fetch instead.
const unmockedRequests: string[] = [];
function refuseRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  unmockedRequests.push(`${method} ${url}`);
  return Promise.reject(new TypeError("Failed to fetch: tests must not reach a real server"));
}
globalThis.fetch = refuseRequest;

// jsdom has no EventSource; tests that deliver frames remock via installFakeEventSource.
class InertEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;

  close(): void {}
}

Object.defineProperty(window, "EventSource", {
  value: InertEventSource,
  writable: true,
  configurable: true,
});

// jsdom 31 evaluates matchMedia against a fixed 1024x768 viewport, triggering narrow-layout
// breakpoints (<1200px sidebar, <1100px video editor). Default tests to a wide desktop window.
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  writable: true,
  value: (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList,
});

// jsdom has no layout; gallery masonry needs a measured width.
Object.defineProperty(HTMLDivElement.prototype, "clientWidth", {
  configurable: true,
  get() {
    return 1000;
  },
});

class ResizeObserverMock {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

Object.defineProperty(window, "ResizeObserver", {
  value: ResizeObserverMock,
  writable: true,
});

class IntersectionObserverMock implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = "0px";
  readonly scrollMargin = "0px";
  readonly thresholds: readonly number[] = [0];
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }

  observe(element: Element): void {
    this.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], this);
  }

  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

Object.defineProperty(window, "IntersectionObserver", {
  value: IntersectionObserverMock,
  writable: true,
});

// jsdom lays out no text, which CodeMirror measures whenever it scrolls to a position.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // restoreAllMocks only touches spyOn spies; module-factory and vi.fn mocks need their own reset.
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  clipboardMock.writeText = vi
    .fn<typeof navigator.clipboard.writeText>()
    .mockResolvedValue(undefined);
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetAllStores();
  // Push, not replace: only a push cancels a queued back/forward, which would land in the next test.
  window.history.pushState(null, "", "/");
  const made = unmockedRequests.splice(0);
  if (made.length > 0) {
    throw new Error(`Made a real request; mock fetch instead:\n${made.join("\n")}`);
  }
});
