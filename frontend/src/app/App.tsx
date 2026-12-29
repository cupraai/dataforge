import { useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Matches, RouterContextProvider } from "@tanstack/react-router";
import { AppContent } from "./AppContent";
import { createAppRouter } from "./router";
import { BackendUnavailable } from "@/app/components/BackendUnavailable";
import { useBusyFavicon } from "@/app/hooks/useBusyFavicon";
import { ActivitySync } from "@/features/activity/ActivitySync";
import { useLiveActivity } from "@/features/activity/useLiveActivity";
import { ServiceStatusSync } from "@/entities/service/ServiceStatusSync";
import { DesktopNotificationsProvider } from "@/app/providers/DesktopNotificationsProvider";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { EditorOptionsContext } from "@/entities/preferences/editorPreferences";
import { useUiSettings } from "@/entities/preferences/uiPreferences";
import { createQueryClient } from "@/shared/query/queryClient";
import { useThemeSync } from "@/entities/preferences/theme";
import { DialogNavigationProvider } from "@/shared/ui/DialogNavigationProvider";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";

function ThemeSync() {
  useThemeSync();
  return null;
}

function BusyFavicon() {
  useBusyFavicon(useLiveActivity().activeCount > 0);
  return null;
}

function EditorOptionsProvider({ children }: { children: ReactNode }) {
  const { editor } = useUiSettings();
  return <EditorOptionsContext value={editor}>{children}</EditorOptionsContext>;
}

export default function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(() => createAppRouter());

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeSync />
        <EditorOptionsProvider>
          <DesktopNotificationsProvider>
            <ServerEventsProvider>
              <NotificationsProvider>
                <ActivitySync />
                <ServiceStatusSync />
                <BusyFavicon />
                <RouterContextProvider router={router}>
                  <DialogNavigationProvider>
                    {/* Resolves each new location; the routes render nothing of their own. */}
                    <Matches />
                    <AppContent />
                    <BackendUnavailable />
                  </DialogNavigationProvider>
                </RouterContextProvider>
              </NotificationsProvider>
            </ServerEventsProvider>
          </DesktopNotificationsProvider>
        </EditorOptionsProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
