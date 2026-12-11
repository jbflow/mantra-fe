import { useCallback, useEffect, useRef, useState } from "react";
import type { Report } from "@/domains/activity";
import { LiveSession, type SessionEngine } from "@/domains/session/LiveSession";
import { parseEngineEndpoint } from "@/domains/session/endpoint";
import type { ConnectionStatus } from "@/domains/session/types";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { DawSocket, type DawSessionState } from "@/domains/websocket";
import { useLatest } from "./useLatest";

type Options = {
  engineUrl: string;
  /** The session is only created once stored preferences have been applied. */
  enabled: boolean;
  autoConnect: boolean;
  engine: SessionEngine;
  report: Report;
  onFeedback: (event: FeedbackEvent) => void;
};

/** Owns the connection to Ableton Live for the current endpoint and exposes its status and snapshot. */
export const useLiveSession = ({ engineUrl, enabled, autoConnect, engine, report, onFeedback }: Options) => {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [sessionState, setSessionState] = useState<DawSessionState | null>(null);
  const sessionRef = useRef<LiveSession | null>(null);
  const onFeedbackRef = useLatest(onFeedback);

  useEffect(() => {
    if (!enabled) return;
    let endpoint: ReturnType<typeof parseEngineEndpoint>;
    try {
      endpoint = parseEngineEndpoint(engineUrl);
    } catch (cause) {
      engine.syncLiveState(null);
      setSessionState(null);
      setStatus("error");
      report.error(cause instanceof Error ? cause.message : "Invalid WebSocket endpoint");
      return;
    }
    const socket = new DawSocket(endpoint.baseUrl, endpoint.startPort, endpoint.endPort);
    const session = new LiveSession(socket, engine, {
      report,
      onStatus: setStatus,
      onSession: setSessionState,
      onFeedback: (event) => onFeedbackRef.current(event)
    });
    session.start();
    sessionRef.current = session;
    return () => {
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [engineUrl, enabled, engine, report, onFeedbackRef]);

  useEffect(() => {
    if (enabled && autoConnect) void sessionRef.current?.ensureConnected();
    // The session is recreated only when the endpoint changes.
  }, [enabled, autoConnect, engineUrl]);

  const getSession = useCallback(() => sessionRef.current, []);
  return {
    status,
    sessionState,
    getSession,
    connect: useCallback(() => sessionRef.current?.reconnect(), []),
    disconnect: useCallback(() => sessionRef.current?.disconnect(), [])
  };
};
