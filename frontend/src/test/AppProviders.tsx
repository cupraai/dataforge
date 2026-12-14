import { StrictMode, useState, type ReactNode } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { createTestQueryClient } from "./queryClient";
import { RouterHarness } from "./RouterHarness";
import { createTestRouter } from "./router";

/**
 * StrictMode at the root: nested under a non-strict root it would not double-invoke effects.
 * `client` lets a test seed the cache first.
 */
export function AppProviders({
  children,
  client: given,
}: {
  children: ReactNode;
  client?: QueryClient;
}) {
  const [client] = useState(() => given ?? createTestQueryClient());
  const [router] = useState(() => createTestRouter());

  return (
    <StrictMode>
      <QueryClientProvider client={client}>
        <ServerEventsProvider>
          <NotificationsProvider>
            <RouterHarness router={router}>{children}</RouterHarness>
          </NotificationsProvider>
        </ServerEventsProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
