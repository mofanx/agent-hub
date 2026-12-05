import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useHubStore } from "../hub/store";
import { stringsFor } from "../hub/strings";

export function ConnectionStatusBar() {
  const lang = useHubStore((s) => s.lang);
  const connectionState = useHubStore((s) => s.connectionState);
  const connectError = useHubStore((s) => s.connectError);
  const deliveryReady = useHubStore((s) => s.deliveryReady);
  const currentProfile = useHubStore((s) => s.currentProfile);
  const client = useHubStore((s) => s.client);
  const connect = useHubStore((s) => s.connect);
  const reconnectRecovery = useHubStore((s) => s.reconnectRecovery);
  const [manualRetrying, setManualRetrying] = useState(false);
  const S = stringsFor(lang);

  if (connectionState === "open" && deliveryReady && !connectError && !manualRetrying) return null;

  const label =
    manualRetrying ? S.connReconnecting :
    connectionState === "connecting" ? S.connectingLabel :
    connectionState === "reconnecting" ? S.connReconnecting :
    connectionState === "offline" ? S.statusOffline :
    S.connected;

  const retryRecovery = () => {
    setManualRetrying(true);
    void reconnectRecovery().catch(() => {
      useHubStore.setState({ connectError: S.recoveryFailed });
    }).finally(() => setManualRetrying(false));
  };

  const retry = () => {
    if (connectionState === "open" && client?.isConnected) retryRecovery();
    else if (currentProfile) connect(currentProfile.address, currentProfile.token, currentProfile.name);
    else if (client?.isConnected) retryRecovery();
  };

  return (
    <div className={`connection-status ${connectionState}`} role="status">
      <span className="connection-dot" />
      <span className="connection-label">{label}</span>
      {(currentProfile || client?.isConnected) && connectionState !== "connecting" && (
        <button className="connection-retry" onClick={retry} disabled={manualRetrying}>
          <RefreshCw size={12} />
          {S.manualReconnect}
        </button>
      )}
    </div>
  );
}
