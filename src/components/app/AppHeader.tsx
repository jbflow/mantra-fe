import type { ConnectionStatus } from "@/domains/session/types";
import type { DawSessionState } from "@/domains/websocket";


type Props = {
  connectionStatus: ConnectionStatus;
  sessionState: DawSessionState | null;
  pairingCode: string;
  pairingExpiresIn: number | null;
  onPairingCodeChange: (value: string) => void;
  onForgetDevice: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
};

export default function AppHeader({
  connectionStatus, sessionState, pairingCode, pairingExpiresIn, onPairingCodeChange, onForgetDevice, onConnect,
  onDisconnect
}: Props) {
  const pairingRequired = pairingExpiresIn !== null;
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
      <div className="endpoint-control">
        <label htmlFor="pairing-code">
          {pairingRequired ? "Pairing code shown in Ableton Live" : "Pairing code"}
        </label>
        <input
          id="pairing-code"
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          autoComplete="off"
          placeholder="4 digits"
          value={pairingCode}
          onChange={(event) => onPairingCodeChange(event.target.value.replace(/\D/gu, "").slice(0, 4))}
        />
        <button
          className="button button-dark"
          type="button"
          onClick={onConnect}
          disabled={connectionStatus === "connecting" && (!pairingRequired || pairingCode.length !== 4)}
        >
          {pairingRequired ? "Pair" : connectionStatus === "connecting" ? "Connecting…" : connectionStatus === "connected" ? "Reconnect" : "Connect"}
        </button>
        <button className="button button-secondary" type="button" onClick={onDisconnect} disabled={connectionStatus === "disconnected"}>Disconnect</button>
        <button className="button button-secondary" type="button" onClick={onForgetDevice}>
          Forget this device
        </button>
      </div>
    </header>
  );
}
