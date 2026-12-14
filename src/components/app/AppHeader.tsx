import { useState, type FormEvent } from "react";
import type { ConnectionStatus } from "@/domains/session/types";
import type { DawSessionState } from "@/domains/websocket";
import { parseEndpoint, type Endpoint } from "@/domains/websocket/Endpoint";


type Props = {
  connectionStatus: ConnectionStatus;
  sessionState: DawSessionState | null;
  pairingCode: string;
  endpoint: Endpoint;
  scannedEndpoint?: Endpoint;
  onEndpointChange: (endpoint: Endpoint) => void;
  onPairingCodeChange: (value: string) => void;
  onForgetDevice: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
};

export default function AppHeader({
  connectionStatus, sessionState, pairingCode, endpoint, scannedEndpoint, onEndpointChange, onPairingCodeChange, onForgetDevice, onConnect,
  onDisconnect
}: Props) {
  const initialEndpoint = scannedEndpoint ?? endpoint;
  const [mode, setMode] = useState(initialEndpoint.mode);
  const [host, setHost] = useState(initialEndpoint.mode === "lan" ? initialEndpoint.host : "");
  const [port, setPort] = useState(initialEndpoint.mode === "lan" ? String(initialEndpoint.port) : "39039");
  const [endpointError, setEndpointError] = useState("");
  const saveEndpoint = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseEndpoint(mode === "local" ? { mode } : { mode, host: host.trim(), port: Number(port) });
    if (!parsed) {
      setEndpointError("Enter a private LAN IPv4 address or .local hostname and a port from 1 to 65535.");
      return;
    }
    setEndpointError("");
    onEndpointChange(parsed);
  };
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
        <label htmlFor="pairing-code">Pairing code</label>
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
        <button className="button button-dark" type="button" onClick={onConnect} disabled={connectionStatus === "connecting"}>
          {connectionStatus === "connecting" ? "Connecting…" : connectionStatus === "connected" ? "Reconnect" : "Connect"}
        </button>
        <button className="button button-secondary" type="button" onClick={onDisconnect} disabled={connectionStatus === "disconnected"}>Disconnect</button>
        <button className="button button-secondary" type="button" onClick={onForgetDevice}>
          Forget this device
        </button>
        <form className="endpoint-form" onSubmit={saveEndpoint}>
          {scannedEndpoint && <span>Review the scanned LAN address, then select Apply.</span>}
          <label htmlFor="endpoint-mode">Connection</label>
          <select id="endpoint-mode" value={mode} onChange={(event) => setMode(event.target.value === "lan" ? "lan" : "local")}>
            <option value="local">This computer</option>
            <option value="lan">LAN (WSS)</option>
          </select>
          {mode === "lan" && <>
            <label htmlFor="endpoint-host">LAN host</label>
            <input id="endpoint-host" value={host} onChange={(event) => setHost(event.target.value)} placeholder="192.168.1.20" />
            <label htmlFor="endpoint-port">Port</label>
            <input id="endpoint-port" inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value)} />
          </>}
          <button className="button button-secondary" type="submit">Apply</button>
          {endpointError && <span role="alert">{endpointError}</span>}
        </form>
      </div>
    </header>
  );
}
