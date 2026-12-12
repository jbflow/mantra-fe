import { useCallback, useEffect, useMemo, useRef } from "react";
import { WakeWordDetector } from "@/domains/speech/WakeWordDetector";
import { useLatest } from "./useLatest";

type Options = {
  /** The user's wake-listening preference; stops and tears down the detector while false. */
  listeningEnabled: boolean;
  hotword: string;
  /** Whether the underlying recognition engine is ready to accept a capture it would wake into. */
  available: boolean;
  /** Read fresh whenever availability changes; recognition's own readiness lags a render behind. */
  hasRecognition: () => boolean;
  /** Read when deciding whether to start automatically; lets the caller suppress listening during spoken feedback. */
  isPaused: () => boolean;
  /** Read alongside `isPaused`; lets the caller suppress listening while a capture is already pending or in progress. */
  canCapture: () => boolean;
  onWake: () => void;
  onReady: () => void;
  /** Fired only when this hook starts listening on its own, so the caller can reflect that in its status. */
  onAutoStart: () => void;
  onError: (cause: Error) => void;
};

/**
 * Owns the wake-word detector's lifecycle. Listening is constructed and torn down reactively from
 * `listeningEnabled`, `hotword` and availability; starting afterwards (resuming after a capture or
 * spoken feedback ends) is imperative, since that depends on state changes this hook does not own.
 */
export const useWakeWord = ({
  listeningEnabled, hotword, available, hasRecognition, isPaused, canCapture, onWake, onReady, onAutoStart, onError
}: Options) => {
  const detectorRef = useRef<WakeWordDetector | null>(null);
  const hasRecognitionRef = useLatest(hasRecognition);
  const isPausedRef = useLatest(isPaused);
  const canCaptureRef = useLatest(canCapture);
  const onWakeRef = useLatest(onWake);
  const onReadyRef = useLatest(onReady);
  const onAutoStartRef = useLatest(onAutoStart);
  const onErrorRef = useLatest(onError);

  useEffect(() => {
    if (!listeningEnabled) {
      detectorRef.current?.stop();
      detectorRef.current = null;
      return;
    }
    if (!available || !hasRecognitionRef.current()) return;

    const wake = new WakeWordDetector({ hotword });
    const handleWake = () => onWakeRef.current();
    const handleReady = () => {
      if (!isPausedRef.current()) onReadyRef.current();
    };
    const handleError = (cause: Error) => onErrorRef.current(cause);
    wake.on("wake", handleWake);
    wake.on("ready", handleReady);
    wake.on("error", handleError);
    detectorRef.current = wake;
    if (!isPausedRef.current() && canCaptureRef.current()) {
      wake.start();
      onAutoStartRef.current();
    }

    return () => {
      wake.off("wake", handleWake);
      wake.off("ready", handleReady);
      wake.off("error", handleError);
      wake.stop();
      if (detectorRef.current === wake) detectorRef.current = null;
    };
  }, [listeningEnabled, hotword, available, hasRecognitionRef, isPausedRef, canCaptureRef, onWakeRef, onReadyRef, onAutoStartRef, onErrorRef]);

  const start = useCallback(() => detectorRef.current?.start(), []);
  const stop = useCallback(() => detectorRef.current?.stop(), []);
  const stopAndWait = useCallback(
    () => detectorRef.current?.stopAndWait() ?? WakeWordDetector.waitForPendingStartup(),
    []
  );
  // Memoised so callers can safely list the returned handle in their own effect dependencies.
  return useMemo(() => ({ start, stop, stopAndWait }), [start, stop, stopAndWait]);
};
