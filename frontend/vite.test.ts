import { once } from "node:events";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite-plus";
import type { ViteDevServer } from "vite-plus";
import { afterEach, expect, it, vi } from "vite-plus/test";

let server: ViteDevServer | undefined;
let root: string | undefined;
let upstream: Server | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
  upstream?.closeAllConnections();
  upstream?.close();
  upstream = undefined;
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

it("transforms the completed module when a formatter truncates and rewrites it", async () => {
  root = await mkdtemp(path.join(tmpdir(), "vite-rewrite-"));
  const file = path.join(root, "sample.ts");
  await writeFile(file, 'export const label = "landscape";');
  const transformed: string[] = [];
  server = await createServer({
    configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)),
    root,
    logLevel: "silent",
    server: { port: 0, strictPort: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [
      {
        name: "observe-reload-transforms",
        async handleHotUpdate(context) {
          if (context.file !== file.replaceAll("\\", "/")) return;
          const result = await context.server.transformRequest("/sample.ts");
          transformed.push(result?.code ?? "");
        },
      },
    ],
  });
  await once(server.watcher, "ready");
  expect((await server.transformRequest("/sample.ts"))?.code).toContain("landscape");

  await writeFile(file, "");
  await delay(100);
  await writeFile(file, 'export const label = "mountain";');

  await vi.waitFor(() => expect(transformed.length).toBeGreaterThan(0));
  expect(transformed[0]).toContain("mountain");
  expect((await server.transformRequest("/sample.ts"))?.code).toContain("mountain");

  transformed.length = 0;
  await writeFile(file, "");
  await vi.waitFor(() => expect(transformed).toEqual([""]));
  expect((await server.transformRequest("/sample.ts"))?.code).toBe("");
});

it("ends a proxied event stream when the API drops it mid-response", async () => {
  // A backend reload cancels /api/events; the browser must see the drop to reconnect.
  upstream = createHttpServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write(": connected\n\n", () => setTimeout(() => response.socket?.destroy(), 50));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  vi.stubEnv("DATAFORGE_API_PORT", String((upstream.address() as AddressInfo).port));
  root = await mkdtemp(path.join(tmpdir(), "vite-proxy-"));
  server = await createServer({
    configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)),
    root,
    logLevel: "silent",
    server: { port: 0, strictPort: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();

  const response = await fetch(new URL("/api/events", server.resolvedUrls?.local[0]));
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("connected");

  const outcome = await Promise.race([
    reader.read().then(
      ({ done }) => (done ? "ended" : "data"),
      () => "ended",
    ),
    delay(3000).then(() => "still open"),
  ]);
  expect(outcome).toBe("ended");
});
