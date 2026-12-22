import { useEffect, useRef, useState } from "react";
import type { ConnectionStatus } from "@/domains/session/types";
import type { DawSessionState } from "@/domains/websocket";
import ThemeToggle from "./ThemeToggle";

type Props = {
  connectionStatus: ConnectionStatus;
  /** Off unless the user has chosen ARIA feedback, so connection changes stay silent when feedback is disabled. */
  announceConnection: boolean;
  sessionState: DawSessionState | null;
  onForgetDevice: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onShowTour: () => void;
};

const CONNECTION_ANNOUNCEMENTS: Record<ConnectionStatus, string> = {
  disconnected: "Disconnected from Ableton",
  connecting: "Connecting to Ableton",
  connected: "Connected to Ableton",
  error: "Ableton connection failed"
};

export default function AppHeader({
  connectionStatus, announceConnection, sessionState, onForgetDevice, onConnect, onDisconnect, onShowTour
}: Props) {
  const [announcement, setAnnouncement] = useState("");
  const previousStatus = useRef(connectionStatus);

  useEffect(() => {
    const changed = previousStatus.current !== connectionStatus;
    previousStatus.current = connectionStatus;
    if (!announceConnection) setAnnouncement("");
    else if (changed) setAnnouncement(CONNECTION_ANNOUNCEMENTS[connectionStatus]);
  }, [connectionStatus, announceConnection]);

  return (
    <header className="topbar">
      <h1>
        <a className="brand-lockup" href="#main" aria-label="Music Mantra home">
          <span className="brand-mark" aria-hidden="true">M</span>
          <span className="brand-name">Music Mantra</span>
        </a>
      </h1>
      <div className="topbar-status">
        <span className={`status-dot status-${connectionStatus}`} aria-hidden="true" />
        <span>ABLETON</span>
        <strong>{connectionStatus}</strong>
      </div>
      <div className="visually-hidden" role="status" aria-live="polite">{announcement}</div>
      {sessionState && (
        <div className="topbar-status session-status">
          <span>SESSION</span>
          <strong>
            {sessionState.tracks.length} track{sessionState.tracks.length === 1 ? "" : "s"} · {sessionState.tempo} BPM · {sessionState.is_playing ? "playing" : "stopped"}
          </strong>
        </div>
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
        <button className="button button-secondary" type="button" onClick={onForgetDevice}>Forget</button>
        <button className="button button-secondary" type="button" aria-label="Show the tour" title="Show the tour" onClick={onShowTour}>?</button>
        <ThemeToggle />
      </div>
    </header>
  );
}
