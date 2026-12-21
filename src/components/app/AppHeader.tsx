import type { ConnectionStatus } from "@/domains/session/types";
import type { DawSessionState } from "@/domains/websocket";
import type { RemoteScriptState } from "@/domains/compatibility/remoteScriptVersion";

type Props = {
  connectionStatus: ConnectionStatus;
  sessionState: DawSessionState | null;
  scriptState: RemoteScriptState;
  onInstallScript: () => void;
  onForgetDevice: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
};

const scriptButtonLabel: Partial<Record<RemoteScriptState, string>> = {
  unknown: "Install Remote Script",
  outdated: "Update Remote Script",
  incompatible: "Remote Script mismatch"
};

export default function AppHeader({
  connectionStatus, sessionState, scriptState, onInstallScript, onForgetDevice, onConnect, onDisconnect
}: Props) {
  return (
    <header className="topbar">
      <a className="brand-lockup" href="#main" aria-label="Mantra FE home">
        <span className="brand-mark" aria-hidden="true">M</span>
        <span className="brand-name">mantra<span>fe</span></span>
      </a>
      <div className="topbar-status">
        <span className={`status-dot status-${connectionStatus}`} aria-hidden="true" />
        <span>ABLETON</span>
        <strong>{connectionStatus}</strong>
      </div>
      {sessionState && (
        <div className="topbar-status session-status">
          <span>SESSION</span>
          <strong>
            {sessionState.tracks.length} track{sessionState.tracks.length === 1 ? "" : "s"} · {sessionState.tempo} BPM · {sessionState.is_playing ? "playing" : "stopped"}
          </strong>
        </div>
      )}
      {scriptButtonLabel[scriptState] && (
        <button className="button button-secondary" type="button" onClick={onInstallScript}>
          {scriptButtonLabel[scriptState]}
        </button>
      )}
      <div className="endpoint-control">
        <button
          className="button button-dark"
          type="button"
          onClick={onConnect}
          disabled={connectionStatus === "connecting"}
        >
          {connectionStatus === "connecting" ? "Connecting…" : connectionStatus === "connected" ? "Reconnect" : "Connect"}
        </button>
        <button className="button button-secondary" type="button" onClick={onDisconnect} disabled={connectionStatus === "disconnected"}>Disconnect</button>
        <button className="button button-secondary" type="button" onClick={onForgetDevice}>
          Forget this device
        </button>
      </div>
    </header>
  );
}
