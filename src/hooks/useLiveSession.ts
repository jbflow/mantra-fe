import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "@/domains/activity";
import { LiveSession, type SessionEngine } from "@/domains/session/LiveSession";
import type { ConnectionStatus } from "@/domains/session/types";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { DawSocket, type DawSessionState } from "@/domains/websocket";
import type { Endpoint } from "@/domains/websocket/Endpoint";
import { useLatest } from "./useLatest";

type Options = {
  pairingCode: string;
  endpoint: Endpoint;
  /** The session is only created once stored preferences have been applied. */
  enabled: boolean;
  engine: SessionEngine;
  report: Report;
  onFeedback: (event: FeedbackEvent) => void;
};

/** Owns the local Ableton Live connection and exposes its status and snapshot. */
export const useLiveSession = ({
  pairingCode, endpoint, enabled, engine, report, onFeedback
}: Options) => {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [sessionState, setSessionState] = useState<DawSessionState | null>(null);
  const sessionRef = useRef<LiveSession | null>(null);
  const onFeedbackRef = useLatest(onFeedback);
  const lastSessionError = useRef<string | undefined>(undefined);
  const sessionReport = useMemo<Report>(() => ({
    ...report,
    error: (message, announced) => {
      lastSessionError.current = message;
      report.error(message, announced);
    },
    fail: (message) => {
      lastSessionError.current = message;
      report.fail(message);
    },
    clearError: (message) => {
      const target = message ?? lastSessionError.current;
      if (target !== undefined) report.clearError(target);
      if (target === lastSessionError.current) lastSessionError.current = undefined;
    }
  }), [report]);

  useEffect(() => {
    if (!enabled) return;
    if (pairingCode.length > 0 && pairingCode.length < 4) return;
    const port = endpoint.mode === "lan" ? endpoint.port : 39031;
    const socket = new DawSocket(
      endpoint.mode === "lan" ? `wss://${endpoint.host}` : "ws://localhost",
      port, endpoint.mode === "lan" ? port : 39038, 1_000, pairingCode, true
    );
    const session = new LiveSession(socket, engine, {
      report: sessionReport,
      onStatus: setStatus,
      onSession: setSessionState,
      onFeedback: (event) => onFeedbackRef.current(event)
    });
    session.start();
    sessionRef.current = session;
    void session.ensureConnected();
    return () => {
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [pairingCode, endpoint, enabled, engine, sessionReport, onFeedbackRef]);

  const getSession = useCallback(() => sessionRef.current, []);
  return {
    status,
    sessionState,
    getSession,
    connect: useCallback(() => sessionRef.current?.reconnect(), []),
    disconnect: useCallback(() => sessionRef.current?.disconnect(), []),
    forgetDevice: useCallback(() => sessionRef.current?.forgetDevice(), []),
    setupPhone: useCallback(() => sessionRef.current?.setupPhone(), []),
    startPhonePairing: useCallback(() => sessionRef.current?.startPhonePairing(), [])
  };
};
