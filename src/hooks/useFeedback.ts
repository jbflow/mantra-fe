import { useCallback, useEffect, useRef, useState } from "react";
import { FeedbackService, type FeedbackDelivery, type FeedbackEvent, type FeedbackLevel } from "@/domains/speech/FeedbackService";
import { TtsService } from "@/domains/speech/TtsService";
import type { ConnectionStatus } from "@/domains/session/types";
import type { ErrorState } from "./useReport";

/** Owns the spoken/ARIA feedback service. Attach `regionRef` to the live region that receives announcements. */
export const useFeedback = (
  level: FeedbackLevel,
  delivery: FeedbackDelivery,
  pauseRecognition: () => Promise<void>,
  resumeRecognition: () => void
) => {
  const regionRef = useRef<HTMLDivElement | null>(null);
  const serviceRef = useRef<FeedbackService | null>(null);
  const [speechOutputSupported, setSpeechOutputSupported] = useState(true);

  useEffect(() => {
    const region = regionRef.current;
    if (!region) return;
    const tts = new TtsService(pauseRecognition);
    setSpeechOutputSupported(tts.supported);
    const onError = (cause: Error) => console.error("Speech feedback failed:", cause);
    tts.on("error", onError);
    tts.on("end", resumeRecognition);
    const feedback = new FeedbackService(tts, region);
    serviceRef.current = feedback;
    return () => {
      feedback.clear();
      tts.off("error", onError);
      tts.off("end", resumeRecognition);
      if (serviceRef.current === feedback) serviceRef.current = null;
    };
  }, [pauseRecognition, resumeRecognition]);

  useEffect(() => {
    serviceRef.current?.configure(level, delivery);
  }, [level, delivery]);

  const emit = useCallback((event: FeedbackEvent) => serviceRef.current?.emit(event), []);
  return { regionRef, emit, speechOutputSupported };
};

/** Announces new errors and connection transitions through the feedback service. */
export const useAnnouncements = (
  emit: (event: FeedbackEvent) => void,
  errorState: ErrorState,
  connectionStatus: ConnectionStatus
) => {
  const previousConnection = useRef<ConnectionStatus>("disconnected");

  useEffect(() => {
    if (errorState.message && !errorState.announced) emit({ type: "error", message: errorState.message });
    // Only a new error object should be announced, not a change of `emit`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorState]);

  useEffect(() => {
    const previous = previousConnection.current;
    previousConnection.current = connectionStatus;
    if (connectionStatus === previous) return;
    if (connectionStatus === "connected") {
      emit({ type: "connection", status: "connected" });
    } else if (connectionStatus === "connecting" && previous === "connected") {
      emit({ type: "connection", status: "reconnecting" });
    } else if (connectionStatus === "disconnected" && previous !== "disconnected") {
      emit({ type: "connection", status: "disconnected" });
    } else if (connectionStatus === "error") {
      emit({ type: "connection", status: "failed" });
    }
    // Transitions are driven by the status alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionStatus]);
};
