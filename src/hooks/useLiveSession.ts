import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "@/domains/activity";
import { LiveSession, type SessionEngine } from "@/domains/session/LiveSession";
import type { ConnectionStatus } from "@/domains/session/types";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { DawSocket, type DawSessionState } from "@/domains/websocket";
import { loadPhoneHost, savePhoneHost } from "@/domains/device/phone";
import { useLatest } from "./useLatest";
import type { ScriptInfo } from "@/domains/compatibility/remoteScriptVersion";

type Options = {
  /** The session is only created once stored preferences have been applied. */
  enabled: boolean;
  engine: SessionEngine;
  report: Report;
  onFeedback: (event: FeedbackEvent) => void;
  /** A phone reaches the computer at the address saved from its IP prompt; other devices use localhost. */
  phone: boolean;
};

/** A pairing prompt is open from `pairing_required` until the connection succeeds or is abandoned. */
export type PairingPrompt = {
  expiresIn: number;
  /** A code has been sent and Live has not yet accepted or rejected it. */
  submitting?: boolean;
  /** Why the last attempt failed; the prompt stays open so the user can retry. */
  error?: string;
};

/** Owns the local Ableton Live connection and exposes its status, snapshot and pairing prompt. */
export const useLiveSession = ({ enabled, engine, report, onFeedback, phone }: Options) => {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  // Null on desktop (localhost); on a phone, the computer's address once one has been entered or saved.
  const [dialHost, setDialHost] = useState<string | undefined>(undefined);
  // An address the user just entered connects even before this browser is paired.
  const connectRequested = useRef(false);
  const [sessionState, setSessionState] = useState<DawSessionState | null>(null);
  const [pairing, setPairing] = useState<PairingPrompt | null>(null);
  /** `null` until a challenge arrives; afterwards the version the Remote Script reported (undefined for pre-0.4 scripts). */
  const [scriptInfo, setScriptInfo] = useState<ScriptInfo | null>(null);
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
    if (phone) setDialHost(loadPhoneHost());
  }, [phone]);

  useEffect(() => {
    if (!enabled) return;
    const socket = new DawSocket(`ws://${dialHost ?? "localhost"}`, 39031, 39038, 1_000, "", true);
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
      onFeedback: (event) => onFeedbackRef.current(event)
    });
    session.start();
    sessionRef.current = session;
    // Only a remembered pairing connects on load; a first visit waits for the user to press Connect.
    // An address the user just entered connects straight away, so the pairing prompt can appear.
    const requested = connectRequested.current;
    connectRequested.current = false;
    let active = true;
    void socket.hasRememberedDevice().then((paired) => {
      if (!active) return;
      setRememberedDevice(paired);
      if (paired || requested) void session.ensureConnected();
    });
    return () => {
      active = false;
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [enabled, engine, sessionReport, onFeedbackRef, dialHost]);

  const getSession = useCallback(() => sessionRef.current, []);
  return {
    status,
    sessionState,
    pairing,
    scriptInfo,
    rememberedDevice,
    /** The address a phone dials, or undefined on desktop. */
    dialHost,
    getSession,
    /** Saves the computer's address entered on a phone and connects to it. */
    connectToHost: useCallback((address: string) => {
      savePhoneHost(address);
      if (address === dialHost) {
        void sessionRef.current?.reconnect();
        return;
      }
      connectRequested.current = true;
      setDialHost(address);
    }, [dialHost]),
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
