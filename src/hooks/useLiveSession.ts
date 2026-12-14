import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "@/domains/activity";
import { LiveSession, type SessionEngine } from "@/domains/session/LiveSession";
import type { ConnectionStatus } from "@/domains/session/types";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { DawSocket, type DawSessionState } from "@/domains/websocket";
import { useLatest } from "./useLatest";

type Options = {
  pairingCode: string;
  /** The session is only created once stored preferences have been applied. */
  enabled: boolean;
  engine: SessionEngine;
  report: Report;
  onFeedback: (event: FeedbackEvent) => void;
};

/** Owns the local Ableton Live connection and exposes its status and snapshot. */
export const useLiveSession = ({
  pairingCode, enabled, engine, report, onFeedback
}: Options) => {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [sessionState, setSessionState] = useState<DawSessionState | null>(null);
  const [pairingExpiresIn, setPairingExpiresIn] = useState<number | null>(null);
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
    const socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "", true);
    const session = new LiveSession(socket, engine, {
      report: sessionReport,
      onStatus: (nextStatus) => {
        setStatus(nextStatus);
        if (nextStatus === "connected" || nextStatus === "disconnected" || nextStatus === "error") {
          setPairingExpiresIn(null);
        }
      },
      onSession: setSessionState,
      onPairingRequired: setPairingExpiresIn,
      onFeedback: (event) => onFeedbackRef.current(event)
    });
    session.start();
    sessionRef.current = session;
    void session.ensureConnected();
    return () => {
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [enabled, engine, sessionReport, onFeedbackRef]);

  useEffect(() => {
    if (/^\d{4}$/u.test(pairingCode)) {
      void sessionRef.current?.ensureConnected(pairingCode);
    }
  }, [pairingCode]);

  const getSession = useCallback(() => sessionRef.current, []);
  return {
    status,
    sessionState,
    pairingExpiresIn,
    getSession,
    connect: useCallback((pairingCode?: string) => sessionRef.current?.reconnect(pairingCode), []),
    disconnect: useCallback(() => sessionRef.current?.disconnect(), []),
    forgetDevice: useCallback(() => sessionRef.current?.forgetDevice(), [])
  };
};
