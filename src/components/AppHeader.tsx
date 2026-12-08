import type { DawSessionState } from "@/domains/websocket";

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

type Props = {
  connectionStatus: ConnectionStatus;
  sessionState: DawSessionState | null;
  engineUrl: string;
  autoConnect: boolean;
  onEngineUrlChange: (value: string) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onAutoConnectChange: (value: boolean) => void;
};

export default function AppHeader({
  connectionStatus, sessionState, engineUrl, autoConnect,
  onEngineUrlChange, onConnect, onDisconnect, onAutoConnectChange
}: Props) {
  return (
    <header className="topbar">
      <a className="brand-lockup" href="#main" aria-label="Mantra FE home">
        <span className="brand-mark" aria-hidden="true">M</span>
        <span className="brand-name">mantra<span>fe</span></span>
      </a>
      <div className="topbar-status" aria-live="polite">
        <span className={`status-dot status-${connectionStatus}`} aria-hidden="true" />
        <span>ABLETON</span>
        <strong>{connectionStatus}</strong>
      </div>
      {sessionState && (
        <div className="topbar-status session-status" aria-live="polite">
          <span>SESSION</span>
          <strong>
            {sessionState.tracks.length} track{sessionState.tracks.length === 1 ? "" : "s"} · {sessionState.tempo} BPM · {sessionState.is_playing ? "playing" : "stopped"}
          </strong>
        </div>
      )}
      <div className="endpoint-control">
        <label htmlFor="engine-url">Ableton WebSocket</label>
        <input id="engine-url" value={engineUrl} onChange={(event) => onEngineUrlChange(event.target.value)} />
        <button className="button button-dark" type="button" onClick={onConnect} disabled={connectionStatus === "connecting"}>
          {connectionStatus === "connecting" ? "Connecting…" : connectionStatus === "connected" ? "Reconnect" : "Connect"}
        </button>
        <button className="button button-secondary" type="button" onClick={onDisconnect} disabled={connectionStatus === "disconnected"}>Disconnect</button>
        <label className="toggle-label">
          <input type="checkbox" checked={autoConnect} onChange={(event) => onAutoConnectChange(event.target.checked)} />
          <span>Auto-connect to Ableton Live on startup</span>
        </label>
      </div>
    </header>
  );
}
