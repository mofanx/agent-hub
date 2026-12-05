import { useEffect } from "react";
import { X } from "lucide-react";
import { useHubStore } from "./hub/store";
import { stringsFor } from "./hub/strings";
import { HubConfigScreen } from "./screens/HubConfigScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { ChatScreen } from "./screens/ChatScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { ScheduleScreen } from "./screens/ScheduleScreen";
import { Sidebar } from "./components/Sidebar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ConnectionStatusBar } from "./components/ConnectionStatusBar";
import { RoomDialog } from "./screens/dialogs/RoomDialog";

function App() {
  const screen = useHubStore((s) => s.screen);
  const themeMode = useHubStore((s) => s.themeMode);
  const connectError = useHubStore((s) => s.connectError);
  const editRoomTarget = useHubStore((s) => s.editRoomTarget);
  const init = useHubStore((s) => s.init);
  const closeEditRoomDialog = useHubStore((s) => s.closeEditRoomDialog);

  useEffect(() => {
    void init();
  }, [init]);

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
            {(screen === "chat" || screen === "room") && <ChatScreen />}
            {screen === "settings" && <SettingsScreen />}
            {screen === "schedule" && <ScheduleScreen />}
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
      onReset={() => useHubStore.setState({ connectError: null, editRoomTarget: null, screen: "sessions" })}
    >
      <App />
    </ErrorBoundary>
  );
}
