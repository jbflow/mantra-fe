import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "@/domains/activity";
import { LiveSession, type LanBootstrapInfo, type SessionEngine } from "@/domains/session/LiveSession";
import type { ConnectionStatus } from "@/domains/session/types";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { DawSocket, liveEndpointFor, type DawSessionState } from "@/domains/websocket";
import { IndexedDbDeviceCredentialStore } from "@/domains/websocket/DeviceCredentials";
import { getStorage } from "@/domains/shared/storage";
import { useLatest } from "./useLatest";
import type { ScriptInfo } from "@/domains/compatibility/remoteScriptVersion";

type Options = {
  /** The session is only created once stored preferences have been applied. */
  enabled: boolean;
  engine: SessionEngine;
  report: Report;
  onFeedback: (event: FeedbackEvent) => void;
};

// Address saved by the removed phone IP form; cleared so it does not linger in storage.
const LEGACY_PHONE_HOST_KEY = "mantra.phoneHost";

/** A pairing prompt is open from `pairing_required` until the connection succeeds or is abandoned. */
export type PairingPrompt = {
  expiresIn: number;
  /** A code has been sent and Live has not yet accepted or rejected it. */
  submitting?: boolean;
  /** Why the last attempt failed; the prompt stays open so the user can retry. */
  error?: string;
};

/** Owns the local Ableton Live connection and exposes its status, snapshot and pairing prompt. */
export const useLiveSession = ({ enabled, engine, report, onFeedback }: Options) => {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [sessionState, setSessionState] = useState<DawSessionState | null>(null);
  const [pairing, setPairing] = useState<PairingPrompt | null>(null);
  /** `null` until a challenge arrives; afterwards the version the Remote Script reported (undefined for pre-0.4 scripts). */
  const [scriptInfo, setScriptInfo] = useState<ScriptInfo | null>(null);
  /** Phone setup page announced by Live for the current connection; cleared when it ends. */
  const [lanBootstrap, setLanBootstrap] = useState<LanBootstrapInfo | null>(null);
  // Null until the pairing check finishes; false means no connection is made on load.
  const [rememberedDevice, setRememberedDevice] = useState<boolean | null>(null);
  const sessionRef = useRef<LiveSession | null>(null);
  const onFeedbackRef = useLatest(onFeedback);
  const lastSessionError = useRef<string | undefined>(undefined);
  const sessionReport = useMemo<Report>(() => ({
    ...report,
    error: (message, announced) => {
      lastSessionError.current = message;
      setPairing((current) => current && { ...current, error: message, submitting: false });
      report.error(message, announced);
    },
    fail: (message) => {
      lastSessionError.current = message;
      setPairing((current) => current && { ...current, error: message, submitting: false });
      report.fail(message);
    },
    clearError: (message) => {
      const target = message ?? lastSessionError.current;
      if (target !== undefined) report.clearError(target);
      if (target === lastSessionError.current) lastSessionError.current = undefined;
    }
  }), [report]);

  useEffect(() => {
    getStorage().removeItem(LEGACY_PHONE_HOST_KEY);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const endpoint = liveEndpointFor(window.location.hostname);
    const socket = new DawSocket(
      endpoint.baseUrl,
      endpoint.startPort,
      endpoint.endPort,
      1_000,
      "",
      true,
      new IndexedDbDeviceCredentialStore(),
      endpoint.fallbackBaseUrl
    );
    const session = new LiveSession(socket, engine, {
      report: sessionReport,
      onStatus: (nextStatus) => {
        setStatus(nextStatus);
        // An error keeps the prompt open so its message can be shown and retried from there.
        if (nextStatus === "connected" || nextStatus === "disconnected") setPairing(null);
      },
      onSession: setSessionState,
      onPairingRequired: (expiresIn) => setPairing({ expiresIn }),
      onScriptInfo: setScriptInfo,
      onLanBootstrap: setLanBootstrap,
      onFeedback: (event) => onFeedbackRef.current(event)
    });
    session.start();
    sessionRef.current = session;
    // Only a remembered pairing connects on load; a first visit waits for the user to press Connect.
    let active = true;
    void socket.hasRememberedDevice().then((paired) => {
      if (!active) return;
      setRememberedDevice(paired);
      if (paired) void session.ensureConnected();
    });
    return () => {
      active = false;
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [enabled, engine, sessionReport, onFeedbackRef]);

  const getSession = useCallback(() => sessionRef.current, []);
  return {
    status,
    sessionState,
    pairing,
    scriptInfo,
    lanBootstrap,
    rememberedDevice,
    getSession,
    connect: useCallback(() => sessionRef.current?.reconnect(), []),
    /** Sends the code shown in Ableton Live and clears the error from the previous attempt. */
    submitPairingCode: useCallback((code: string) => {
      setPairing((current) => current && { ...current, error: undefined, submitting: true });
      return sessionRef.current?.ensureConnected(code);
    }, []),
    disconnect: useCallback(() => sessionRef.current?.disconnect(), []),
    forgetDevice: useCallback(() => sessionRef.current?.forgetDevice(), [])
  };
};
