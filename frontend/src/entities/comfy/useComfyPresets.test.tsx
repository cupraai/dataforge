import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useQuery } from "@tanstack/react-query";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { fetchComfyPresets } from "@/entities/service/comfyPresets";
import {
  useComfyPresetsAvailable,
  useLiveComfyPresets,
  type ComfyPresetKind,
} from "@/entities/comfy/useComfyPresets";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import type { ComfyPresetSummary } from "@/shared/types";
import { installFakeEventSource, type FakeStream } from "@/test/fakeEventSource";
import { installMockBackend } from "@/test/mockBackend";
import { queryWrapper } from "@/test/queryClient";

vi.mock("@/entities/service/comfyPresets", () => ({
  fetchComfyPresets: vi.fn<typeof fetchComfyPresets>(),
}));

const fetchPresets = vi.mocked(fetchComfyPresets);

function listPresets(names: string[], generates: boolean) {
  const presets: ComfyPresetSummary[] = names.map((name) => ({
    name,
    modified_at: null,
    accepts_prompt: true,
    accepts_seed: true,
    inputs: [],
    references: [],
    generates,
    accepts_loras: true,
    source_kind: null,
    accepts_generation_seed: true,
  }));
  fetchPresets.mockResolvedValue({ presets, available: true, base_url: "http://127.0.0.1:9000" });
}

function PresetHarness({ kind }: { kind: ComfyPresetKind }) {
  useLiveComfyPresets();
  const { data } = useQuery(comfyPresetsQueryOptions());
  const available = useComfyPresetsAvailable();
  return (
    <div>
      <span data-testid="available">{String(available[kind])}</span>
      <ul>
        {data?.presets.map((preset) => (
          <li key={preset.name}>{preset.name}</li>
        ))}
      </ul>
    </div>
  );
}

describe.each<{ kind: ComfyPresetKind; generates: boolean }>([
  { kind: "run", generates: false },
  { kind: "showcase", generates: true },
])("live presets for $kind", ({ kind, generates }) => {
  let stream: FakeStream;

  beforeEach(() => {
    installMockBackend();
    stream = installFakeEventSource();
    fetchPresets.mockReset();
    listPresets(["middle", "zebra"], generates);
    render(
      <ServerEventsProvider>
        <PresetHarness kind={kind} />
      </ServerEventsProvider>,
      { wrapper: queryWrapper().wrapper },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The folder changes on disk, and the server says so. */
  function change(names: string[]) {
    listPresets(names, generates);
    act(() => stream.push({ type: "comfy_presets" }));
  }

  it("adds and removes presets in response to comfy_presets server events", async () => {
    expect(await screen.findByText("middle")).toBeInTheDocument();
    expect(screen.getByText("zebra")).toBeInTheDocument();
    expect(screen.getByTestId("available")).toHaveTextContent("true");

    change(["aardvark", "middle", "zebra"]);
    expect(await screen.findByText("aardvark")).toBeInTheDocument();
    expect(screen.getByText("middle")).toBeInTheDocument();

    change(["middle"]);
    await vi.waitFor(() => expect(screen.queryByText("zebra")).not.toBeInTheDocument());
    expect(screen.getByText("middle")).toBeInTheDocument();

    change([]);
    await vi.waitFor(() => expect(screen.queryByText("middle")).not.toBeInTheDocument());
    expect(screen.getByTestId("available")).toHaveTextContent("false");

    change(["fresh"]);
    expect(await screen.findByText("fresh")).toBeInTheDocument();
    expect(screen.getByTestId("available")).toHaveTextContent("true");
  });
});
