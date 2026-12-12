import { useCallback, useEffect, useRef, useState } from "react";
import type { RecognitionInput } from "mantra-engine";
import type { Intent } from "musical-intent-protocol";
import type { Report } from "@/domains/activity";
import type { TranscriptLifecycle, TranscriptOutcome } from "@/domains/commands/processTranscript";
import type { Preferences } from "@/domains/preferences";
import { RecognitionService } from "@/domains/speech/RecognitionService";
import {
  WHISPER_MODELS,
  type RecognitionState,
  type SpeechRecognitionEngine
} from "@/domains/speech/SpeechRecognitionEngine";
import { describeRecognitionStatus, describeVoiceStatus, type VoiceStatus } from "@/domains/speech/statusLabels";
import { WakeWordDetector } from "@/domains/speech/WakeWordDetector";
import { WhisperRecognitionService } from "@/domains/speech/WhisperRecognitionService";
import { useLatest } from "./useLatest";

/** How long to wait for a command after the wake word before giving up. */
const WAKE_COMMAND_TIMEOUT_MS = 8000;

type VoicePreferences = Pick<
  Preferences,
  "wakePhrase" | "language" | "recognitionEngine" | "whisperModel" | "continuousListening" | "autoListen"
>;

type Options = {
  /** Recognition starts only once stored preferences have been applied. */
  enabled: boolean;
  preferences: VoicePreferences;
  update: (patch: Partial<Preferences>) => void;
  report: Report;
  getLastIntent: () => Intent | undefined;
  processInput: (input: RecognitionInput, lifecycle: TranscriptLifecycle) => Promise<TranscriptOutcome>;
};

/**
 * The voice pipeline: speech recognition engine, wake-word listening, capture state and the
 * status shown to the user. Recognised input is handed to `processInput`.
 */
export const useVoice = ({ enabled, preferences, update, report, getLastIntent, processInput }: Options) => {
  const { wakePhrase, language, recognitionEngine, whisperModel, continuousListening } = preferences;
  const [recognitionStatus, setRecognitionStatus] = useState<RecognitionState>("ready");
  const [recognitionInitialized, setRecognitionInitialized] = useState(false);
  const [modelProgress, setModelProgress] = useState(0);
  const [recognitionDevice, setRecognitionDevice] = useState("");
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle");
  const [isRecording, setIsRecording] = useState(false);
  const [partialTranscript, setPartialTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [typedCommand, setTypedCommand] = useState("");
  const [feedbackPaused, setFeedbackPaused] = useState(false);

  const wakeRef = useRef<WakeWordDetector | null>(null);
  const recognitionRef = useRef<SpeechRecognitionEngine | null>(null);
  const capturePendingRef = useRef(false);
  const processingSpeechRef = useRef(false);
  const feedbackPausedRef = useRef(false);
  const discardRecognitionRef = useRef(false);
  const continuousWantedRef = useRef(false);
  const recognitionStateRef = useRef<RecognitionState>("ready");
  const settlePauseRef = useRef<(() => void) | null>(null);
  const wakeEnabledRef = useLatest(wakeEnabled);
  const getLastIntentRef = useLatest(getLastIntent);
  const processInputRef = useLatest(processInput);
  const autoListenRef = useLatest(preferences.autoListen);
  const engineRef = useLatest(recognitionEngine);
  const continuousListeningRef = useLatest(continuousListening);
  const webSpeechLanguage = recognitionEngine === "web-speech" ? language : undefined;
  const wakeServiceAvailable = recognitionInitialized && recognitionStatus !== "loading" && recognitionStatus !== "error";

  const handleTranscript = useCallback(async (input: RecognitionInput) => {
    const outcome = await processInputRef.current(input, {
      onAccepted: (transcript) => {
        setFinalTranscript(transcript);
        setPartialTranscript("");
        setVoiceStatus("processing");
      },
      onResolved: setFinalTranscript
    });
    if (outcome === "error") setVoiceStatus("error");
    else if (outcome === "done") setVoiceStatus(wakeEnabledRef.current ? "wake" : "idle");
  }, [processInputRef, wakeEnabledRef]);

  const startSpeaking = (fromWake = false) => {
    if (feedbackPausedRef.current || capturePendingRef.current || processingSpeechRef.current) return;
    const recognition = recognitionRef.current;
    if (!recognition) {
      report.error("Speech recognition is not available in this browser.");
      setVoiceStatus("error");
      return;
    }
    if (!recognitionInitialized || recognitionStatus !== "ready") return;
    capturePendingRef.current = true;
    wakeRef.current?.stop();
    report.clearError();
    setPartialTranscript("");
    setVoiceStatus("recording");
    setIsRecording(true);
    void recognition.start(fromWake ? { initialSilenceTimeoutMs: WAKE_COMMAND_TIMEOUT_MS } : undefined).catch((cause: unknown) => {
      if (recognitionRef.current !== recognition) return;
      capturePendingRef.current = false;
      report.error(cause instanceof Error ? cause.message : "Could not start speech recognition");
      setVoiceStatus("error");
      setIsRecording(false);
      setWakeEnabled(false);
    });
  };
  const startSpeakingRef = useLatest(startSpeaking);

  const stopSpeaking = () => {
    continuousWantedRef.current = false;
    recognitionRef.current?.stop();
    setIsRecording(false);
  };

  const restartContinuous = () => {
    const recognition = recognitionRef.current;
    if (!continuousWantedRef.current || feedbackPausedRef.current || processingSpeechRef.current ||
        recognitionStateRef.current !== "ready" || !recognition) return;
    continuousWantedRef.current = false;
    capturePendingRef.current = true;
    setVoiceStatus("recording");
    setIsRecording(true);
    void recognition.start().catch((cause: unknown) => {
      if (recognitionRef.current !== recognition) return;
      capturePendingRef.current = false;
      report.error(cause instanceof Error ? cause.message : "Could not restart speech recognition");
      setVoiceStatus("error");
      setIsRecording(false);
      setWakeEnabled(false);
    });
  };
  const restartContinuousRef = useLatest(restartContinuous);

  const pauseForFeedback = () => {
    feedbackPausedRef.current = true;
    setFeedbackPaused(true);
    const wakeStopped = wakeRef.current?.stopAndWait() ?? WakeWordDetector.waitForPendingStartup();
    const recognition = recognitionRef.current;
    if (continuousListeningRef.current && (capturePendingRef.current || processingSpeechRef.current)) {
      continuousWantedRef.current = true;
    }
    if (!recognition || (!capturePendingRef.current &&
        recognitionStateRef.current !== "listening" && recognitionStateRef.current !== "transcribing")) {
      return wakeStopped;
    }
    discardRecognitionRef.current = true;
    const recognitionStopped = new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        recognition.off("status", onStatus);
        recognition.off("error", settle);
        if (settlePauseRef.current === settle) settlePauseRef.current = null;
      };
      const settle = () => {
        cleanup();
        resolve();
      };
      const onStatus = ({ state }: { state: RecognitionState }) => {
        if (state === "ready" || state === "error") settle();
      };
      settlePauseRef.current = settle;
      recognition.on("status", onStatus);
      recognition.on("error", settle);
      try {
        recognition.stop();
      } catch (cause) {
        cleanup();
        discardRecognitionRef.current = false;
        continuousWantedRef.current = false;
        reject(cause);
      }
    });
    return Promise.all([wakeStopped, recognitionStopped]).then(() => undefined);
  };

  const resumeAfterFeedback = () => {
    feedbackPausedRef.current = false;
    setFeedbackPaused(false);
    if (continuousWantedRef.current) {
      restartContinuousRef.current();
    } else if (wakeEnabledRef.current && !capturePendingRef.current && !processingSpeechRef.current) {
      wakeRef.current?.start();
      setVoiceStatus("preparing");
    }
  };

  // Apply stored preferences that seed transient state; declared before the recognition effect so any
  // initialisation error it reports is not overwritten.
  useEffect(() => {
    if (!enabled) return;
    setWakeEnabled(autoListenRef.current);
    setRecognitionStatus(engineRef.current === "whisper" ? "loading" : "ready");
  }, [enabled, autoListenRef, engineRef]);

  useEffect(() => {
    if (!enabled) return;
    if (!continuousListening) continuousWantedRef.current = false;
    setRecognitionInitialized(false);
    let recognition: SpeechRecognitionEngine;
    try {
      recognition = recognitionEngine === "whisper"
        ? new WhisperRecognitionService({ model: whisperModel, getLastIntent: () => getLastIntentRef.current(), continuousListening })
        : new RecognitionService({ lang: webSpeechLanguage ?? "en-US", continuousListening });
    } catch (cause) {
      report.error(cause instanceof Error ? cause.message : "Web Speech API is not available");
      setRecognitionStatus("error");
      setVoiceStatus("error");
      setWakeEnabled(false);
      return;
    }

    const onPartial = (text: string) => {
      if (!feedbackPausedRef.current && !discardRecognitionRef.current) setPartialTranscript(text);
    };
    const onFinal = (input: RecognitionInput) => {
      if (feedbackPausedRef.current || discardRecognitionRef.current || processingSpeechRef.current) return;
      capturePendingRef.current = false;
      processingSpeechRef.current = true;
      if (continuousListening) continuousWantedRef.current = true;
      setIsRecording(false);
      void handleTranscript(input).finally(() => {
        processingSpeechRef.current = false;
        if (recognitionRef.current !== recognition || feedbackPausedRef.current) return;
        if (continuousWantedRef.current) {
          restartContinuousRef.current();
        } else if (wakeEnabledRef.current) {
          wakeRef.current?.start();
          setVoiceStatus("preparing");
        } else {
          setVoiceStatus("idle");
        }
      });
    };
    const onSpeechError = (cause: Error) => {
      capturePendingRef.current = false;
      continuousWantedRef.current = false;
      report.error(cause.message);
      setVoiceStatus("error");
      setIsRecording(false);
      setWakeEnabled(false);
    };
    const onRecognitionStatus = (status: { state: RecognitionState; progress?: number; device?: string }) => {
      recognitionStateRef.current = status.state;
      if (status.state === "ready" || status.state === "error") discardRecognitionRef.current = false;
      setRecognitionStatus(status.state);
      if (status.state === "ready" && capturePendingRef.current) {
        capturePendingRef.current = false;
        setIsRecording(false);
        setPartialTranscript("");
        if (feedbackPausedRef.current || continuousWantedRef.current) {
          setVoiceStatus("idle");
        } else if (wakeEnabledRef.current && !processingSpeechRef.current) {
          wakeRef.current?.start();
          setVoiceStatus("preparing");
        } else {
          setVoiceStatus("idle");
        }
      }
      if (status.state === "ready") restartContinuousRef.current();
      if (status.progress !== undefined) setModelProgress(status.progress);
      if (status.device !== undefined) setRecognitionDevice(status.device);
    };

    recognition.on("partial", onPartial);
    recognition.on("final", onFinal);
    recognition.on("error", onSpeechError);
    recognition.on("status", onRecognitionStatus);
    recognitionRef.current = recognition;
    let cancelled = false;
    void recognition.initialize().then(() => {
      if (!cancelled) setRecognitionInitialized(true);
    }).catch((cause: unknown) => {
      if (cancelled) return;
      report.error(cause instanceof Error ? cause.message : "Could not initialize speech recognition");
      setRecognitionStatus("error");
      setVoiceStatus("error");
      setWakeEnabled(false);
    });

    return () => {
      recognition.off("partial", onPartial);
      recognition.off("final", onFinal);
      recognition.off("error", onSpeechError);
      recognition.off("status", onRecognitionStatus);
      cancelled = true;
      settlePauseRef.current?.();
      discardRecognitionRef.current = false;
      capturePendingRef.current = false;
      recognition.dispose();
      if (recognitionRef.current === recognition) recognitionRef.current = null;
    };
  }, [enabled, recognitionEngine, webSpeechLanguage, whisperModel, continuousListening,
    report, handleTranscript, getLastIntentRef, wakeEnabledRef, restartContinuousRef]);

  useEffect(() => {
    if (!wakeEnabled) {
      wakeRef.current?.stop();
      wakeRef.current = null;
      return;
    }

    if (!wakeServiceAvailable || !recognitionRef.current) return;
    const wake = new WakeWordDetector({ hotword: wakePhrase });
    const onWake = () => startSpeakingRef.current(true);
    const onWakeReady = () => {
      if (!feedbackPausedRef.current) setVoiceStatus("wake");
    };
    const onWakeError = (cause: Error) => {
      report.error(cause.message);
      setVoiceStatus("error");
      setWakeEnabled(false);
    };
    wake.on("wake", onWake);
    wake.on("ready", onWakeReady);
    wake.on("error", onWakeError);
    wakeRef.current = wake;
    if (!feedbackPausedRef.current && !capturePendingRef.current && !processingSpeechRef.current) {
      wake.start();
      setVoiceStatus("preparing");
    }

    return () => {
      wake.off("wake", onWake);
      wake.off("ready", onWakeReady);
      wake.off("error", onWakeError);
      wake.stop();
      if (wakeRef.current === wake) wakeRef.current = null;
    };
  }, [wakeEnabled, wakePhrase, wakeServiceAvailable, report, startSpeakingRef]);

  const resetCapture = () => {
    report.clearError();
    setIsRecording(false);
    setPartialTranscript("");
    setVoiceStatus(wakeEnabled ? "wake" : "idle");
  };

  const changeRecognitionEngine = (selected: string) => {
    resetCapture();
    if (selected === "web-speech" || selected === "whisper") {
      update({ recognitionEngine: selected });
      setRecognitionStatus(selected === "whisper" ? "loading" : "ready");
    }
  };

  const changeWhisperModel = (value: string) => {
    const selected = WHISPER_MODELS.find((model) => model.id === value);
    if (!selected) return;
    resetCapture();
    setRecognitionStatus("loading");
    update({ whisperModel: selected.id });
  };

  return {
    isRecording,
    voiceStatus,
    voiceStatusLabel: describeVoiceStatus(voiceStatus, wakePhrase),
    recognitionStatusLabel: describeRecognitionStatus({
      engine: recognitionEngine,
      status: recognitionStatus,
      modelLabel: WHISPER_MODELS.find((model) => model.id === whisperModel)?.label,
      progress: modelProgress,
      device: recognitionDevice
    }),
    speakDisabled: !enabled || feedbackPaused || (!isRecording && (!recognitionInitialized || recognitionStatus !== "ready" || voiceStatus === "processing")),
    wakeEnabled,
    partialTranscript,
    finalTranscript,
    typedCommand,
    setTypedCommand,
    /** Starts capture; stable so it can be handed to long-lived listeners such as MIDI. */
    startSpeaking: useCallback((fromWake = false) => startSpeakingRef.current(fromWake), [startSpeakingRef]),
    pauseForFeedback,
    resumeAfterFeedback,
    toggleSpeaking: () => (isRecording ? stopSpeaking() : startSpeaking()),
    changeRecognitionEngine,
    changeWhisperModel,
    changeWakeEnabled: (enabled: boolean) => {
      setWakeEnabled(enabled);
      if (!enabled && !capturePendingRef.current && !processingSpeechRef.current) setVoiceStatus("idle");
    },
    changeAutoListen: (enabled: boolean) => {
      update({ autoListen: enabled });
      if (enabled) setWakeEnabled(true);
    },
    submitTypedCommand: () => {
      const command = typedCommand;
      setTypedCommand("");
      void handleTranscript({ provider: "typed", segments: [{ transcript: command }] });
    }
  };
};
