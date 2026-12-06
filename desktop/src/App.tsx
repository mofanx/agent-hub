import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { X } from "lucide-react";
import { useHubStore } from "./hub/store";
import { stringsFor } from "./hub/strings";
import { HomeScreen } from "./screens/HomeScreen";
import { Sidebar } from "./components/Sidebar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ConnectionStatusBar } from "./components/ConnectionStatusBar";
import { RoomDialog } from "./screens/dialogs/RoomDialog";

import { HubConfigScreen } from "./screens/HubConfigScreen";

const lazyRetryResetters = new Set<() => void>();

function resetLazyRetries() {
  for (const reset of lazyRetryResetters) reset();
}

function lazyWithRetry(loader: () => Promise<{ default: ComponentType }>) {
  let Lazy = lazy(loader);
  lazyRetryResetters.add(() => {
    Lazy = lazy(loader);
  });
  return function LazyWithRetry() {
    return <Lazy />;
  };
}

const loadChatScreen = () => import("./screens/ChatScreen").then((m) => ({ default: m.ChatScreen }));
const loadSettingsScreen = () => import("./screens/SettingsScreen").then((m) => ({ default: m.SettingsScreen }));
const loadScheduleScreen = () => import("./screens/ScheduleScreen").then((m) => ({ default: m.ScheduleScreen }));
const ChatScreen = lazyWithRetry(loadChatScreen);
const SettingsScreen = lazyWithRetry(loadSettingsScreen);
const ScheduleScreen = lazyWithRetry(loadScheduleScreen);

function App() {
  const screen = useHubStore((s) => s.screen);
  const themeMode = useHubStore((s) => s.themeMode);
  const connectError = useHubStore((s) => s.connectError);
  const editRoomTarget = useHubStore((s) => s.editRoomTarget);
  const init = useHubStore((s) => s.init);
  const closeEditRoomDialog = useHubStore((s) => s.closeEditRoomDialog);
  const lang = useHubStore((s) => s.lang);
  const S = stringsFor(lang);
  const screenFallback = <div className="screen-loading">{S.loadingDots}</div>;

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadChatScreen().catch((err) => console.debug("chat screen background prefetch failed", err));
    }, 800);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const effective = themeMode === "dark" || (themeMode === "system" && media.matches) ? "dark" : "light";
      root.dataset.theme = effective;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [themeMode]);

  const clearError = () => useHubStore.setState({ connectError: null });
  const errorBanner = connectError && (
    <div className="error-banner">
      <span>{connectError}</span>
      <button className="icon-btn" onClick={clearError}>
        <X size={13} />
      </button>
    </div>
  );

  if (screen === "connect") {
    return (
      <div className="app">
        <ConnectionStatusBar />
        {errorBanner}
        <HubConfigScreen />
      </div>
    );
  }

  return (
    <div className="app">
      <ConnectionStatusBar />
      {errorBanner}
      <div className="shell">
        <Sidebar />
        <main className="main">
          <div key={screen} className="screen">
            {screen === "sessions" && <HomeScreen />}
            <Suspense fallback={screenFallback}>
              {(screen === "chat" || screen === "room") && <ChatScreen />}
            </Suspense>
            <Suspense fallback={screenFallback}>
              {screen === "settings" && <SettingsScreen />}
              {screen === "schedule" && <ScheduleScreen />}
            </Suspense>
          </div>
        </main>
      </div>
      {editRoomTarget && (
        <RoomDialog
          onClose={() => closeEditRoomDialog()}
          editingRoom={editRoomTarget}
        />
      )}
    </div>
  );
}

export default function AppShell() {
  const lang = useHubStore((s) => s.lang);
  const S = stringsFor(lang);
  return (
    <ErrorBoundary
      copy={{
        title: S.errorBoundaryTitle,
        description: S.errorBoundaryDescription,
        retry: S.retryAction,
        reload: S.reloadApp,
      }}
      onReset={() => {
        resetLazyRetries();
        useHubStore.setState({ connectError: null, editRoomTarget: null, screen: "sessions" });
      }}
    >
      <App />
    </ErrorBoundary>
  );
}
