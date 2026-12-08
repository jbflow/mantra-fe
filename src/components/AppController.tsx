"use client";

import { useEffect, useRef, useState } from "react";
import { MantraEngine, type ParseResult, type RecognitionInput } from "mantra-engine";
import type { Intent } from "musical-intent-protocol";
import { MidiRouter } from "@/domains/midi/MidiRouter";
import { DawSocket, type DawMessage, type DawSessionState } from "@/domains/websocket";
import { RecognitionService } from "@/domains/speech/RecognitionService";
import { WhisperRecognitionService } from "@/domains/speech/WhisperRecognitionService";
import { TtsService } from "@/domains/speech/TtsService";
import { describeResult } from "@/domains/speech/ResultSpeech";
import {
  WHISPER_MODELS,
  type RecognitionEngineId,
  type RecognitionState,
  type SpeechRecognitionEngine,
  type WhisperModelId
} from "@/domains/speech/SpeechRecognitionEngine";
import { WakeWordDetector } from "@/domains/speech/WakeWordDetector";
import {
  createWorkflow,
  createWorkflowAction,
  moveWorkflowAction,
  normalizeTrigger,
  parseWorkflows,
  WORKFLOWS_STORAGE_KEY,
  type Workflow,
  type WorkflowAction
} from "@/domains/workflows";
import WorkflowBuilder from "@/components/WorkflowBuilder";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";
type VoiceStatus = "idle" | "preparing" | "wake" | "recording" | "processing" | "error";
type WakePhrase = "bumblebee" | "computer" | "jarvis";
type ActivityItem = { id: string; label: string; time: string; kind: "sent" | "received" | "error" | "midi" };

const WAKE_PHRASES: WakePhrase[] = ["bumblebee", "computer", "jarvis"];
const PREFERENCES_STORAGE_KEY = "mantra-fe-preferences";
const WAKE_COMMAND_TIMEOUT_MS = 8000;

const getStorage = () => {
  if (typeof window === "undefined" || !window.localStorage) {
    return {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
  }
  return window.localStorage;
};

const makeActivity = (label: string, kind: ActivityItem["kind"]): ActivityItem => ({
  id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
  label,
  time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  kind
});

type PendingIntent = { intent: Intent; contextRevision: number };

const isSessionState = (value: unknown): value is DawSessionState => {
  if (!value || typeof value !== "object") return false;
  const state = value as Record<string, unknown>;
  if (!(typeof state.session_id === "string" && Array.isArray(state.entities) &&
    state.entities.every((entity: unknown) => {
      if (!entity || typeof entity !== "object") return false;
      const item = entity as Record<string, unknown>;
      return typeof item.id === "string" && typeof item.type === "string" &&
        typeof item.name === "string" && typeof item.parent_id === "string" && typeof item.index === "number";
    }) &&
    Array.isArray(state.visible_track_ids) &&
    state.visible_track_ids.every((id: unknown) => typeof id === "string") &&
    Array.isArray(state.tracks) && state.tracks.every((track: unknown) => {
      if (!track || typeof track !== "object") return false;
      const item = track as Record<string, unknown>;
      return typeof item.name === "string" && typeof item.index === "number" &&
        typeof item.mute === "boolean" && typeof item.solo === "boolean" && typeof item.arm === "boolean" &&
        (item.volume === null || typeof item.volume === "number" || typeof item.volume === "string") &&
        Array.isArray(item.devices) && item.devices.every((device: unknown) => typeof device === "string") &&
        Array.isArray(item.clips) && item.clips.every((clip: unknown) => clip === null || typeof clip === "string");
    }) &&
    Array.isArray(state.scenes) && state.scenes.every((scene: unknown) => {
      if (!scene || typeof scene !== "object") return false;
      const item = scene as Record<string, unknown>;
      return typeof item.index === "number" && typeof item.name === "string";
    }) && Array.isArray(state.return_tracks) &&
    !!state.master && typeof state.master === "object" &&
    typeof state.tempo === "number" && typeof state.time_signature === "string" &&
    typeof state.is_playing === "boolean" && typeof state.record_mode === "boolean" &&
    typeof state.loop === "boolean" &&
    (state.selected_track === null || typeof state.selected_track === "string") &&
    (state.selected_device === null || typeof state.selected_device === "string"))) return false;
  const entities = state.entities as DawSessionState["entities"];
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  if (!(state.visible_track_ids as string[]).every((id) =>
    byId.get(id)?.type === "track")) return false;
  const selected = (id: unknown, name: unknown, type: string) => {
    if (id === null && name === null) return true;
    if (typeof id !== "string" || typeof name !== "string") return false;
    const entity = byId.get(id);
    return entity?.type === type && entity.name === name;
  };
  if (!selected(state.selected_track_id, state.selected_track, "track") ||
    !selected(state.selected_device_id, state.selected_device, "device")) return false;
  for (const [id, type] of [[state.selected_scene_id, "scene"], [state.selected_clip_id, "clip"]] as const) {
    if (id !== undefined && id !== null && (typeof id !== "string" || byId.get(id)?.type !== type)) return false;
  }
  if (state.selected_clip_slot_id !== undefined && state.selected_clip_slot_id !== null &&
      (typeof state.selected_clip_slot_id !== "string" ||
       byId.get(state.selected_clip_slot_id)?.type !== "clip_slot")) return false;
  if (state.selected_device_id === null) return true;
  let parent = typeof state.selected_device_id === "string" ? byId.get(state.selected_device_id)?.parent_id : undefined;
  const visited = new Set<string>();
  while (parent && parent !== state.selected_track_id && parent !== state.session_id) {
    if (visited.has(parent)) return false;
    visited.add(parent);
    parent = byId.get(parent)?.parent_id;
  }
  return parent === state.selected_track_id && typeof parent === "string";
};

export default function AppController() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [wakePhrase, setWakePhrase] = useState<WakePhrase>("bumblebee");
  const [language, setLanguage] = useState("en-US");
  const [recognitionEngine, setRecognitionEngine] = useState<RecognitionEngineId>("web-speech");
  const [whisperModel, setWhisperModel] = useState<WhisperModelId>(WHISPER_MODELS[0].id);
  const [recognitionStatus, setRecognitionStatus] = useState<RecognitionState>("ready");
  const [recognitionInitialized, setRecognitionInitialized] = useState(false);
  const [modelProgress, setModelProgress] = useState(0);
  const [recognitionDevice, setRecognitionDevice] = useState("");
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [autoListen, setAutoListen] = useState(false);
  const [autoConnect, setAutoConnect] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle");
  const [isRecording, setIsRecording] = useState(false);
  const [partialTranscript, setPartialTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [typedCommand, setTypedCommand] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [engineUrl, setEngineUrl] = useState("ws://localhost:39031");
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("disconnected");
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [midiInputs, setMidiInputs] = useState<string[]>([]);
  const [midiOutputs, setMidiOutputs] = useState<string[]>([]);
  const [selectedMidiInput, setSelectedMidiInput] = useState("");
  const [midiReady, setMidiReady] = useState(false);
  const [midiNote, setMidiNote] = useState(60);
  const [learningMidi, setLearningMidi] = useState(false);
  const [speakResponses, setSpeakResponses] = useState(true);
  const [sessionState, setSessionState] = useState<DawSessionState | null>(null);
  const webSpeechLanguage = recognitionEngine === "web-speech" ? language : undefined;
  const wakeServiceAvailable = recognitionInitialized && recognitionStatus !== "loading" && recognitionStatus !== "error";

  const dawSocketRef = useRef<DawSocket | null>(null);
  const engineRef = useRef<MantraEngine | null>(null);
  if (!engineRef.current) engineRef.current = new MantraEngine();
  const lastIntentRef = useRef<Intent | undefined>(undefined);
  const snapshotFailedRef = useRef(false);
  const sessionStateRef = useRef<DawSessionState | null>(null);
  const connectPromiseRef = useRef<Promise<boolean> | null>(null);
  const wakeRef = useRef<WakeWordDetector | null>(null);
  const wakeEnabledRef = useRef(wakeEnabled);
  const recognitionRef = useRef<SpeechRecognitionEngine | null>(null);
  const capturePendingRef = useRef(false);
  const processingSpeechRef = useRef(false);
  const midiRouterRef = useRef<MidiRouter | null>(null);
  const learningMidiRef = useRef(false);
  const midiNoteRef = useRef(60);
  const startSpeakingRef = useRef<(fromWake?: boolean) => void>(() => undefined);
  const processTranscriptRef = useRef<(input: RecognitionInput) => Promise<void>>(async () => undefined);
  const ttsRef = useRef<TtsService | null>(null);
  const speakResponsesRef = useRef(speakResponses);
  const intentByIdRef = useRef<Map<string, PendingIntent>>(new Map());
  const pendingBatchRef = useRef<PendingIntent[][]>([]);
  wakeEnabledRef.current = wakeEnabled;
  speakResponsesRef.current = speakResponses;

  const addActivity = (label: string, kind: ActivityItem["kind"]) => {
    setActivity((items) => [makeActivity(label, kind), ...items].slice(0, 8));
  };

  const invalidateSession = () => {
    sessionStateRef.current = null;
    engineRef.current?.syncLiveState(null);
    snapshotFailedRef.current = false;
    lastIntentRef.current = undefined;
    pendingBatchRef.current = [];
    intentByIdRef.current.clear();
    setSessionState(null);
  };

  useEffect(() => {
    const storage = getStorage();
    const storedWorkflows = parseWorkflows(storage.getItem(WORKFLOWS_STORAGE_KEY));
    setWorkflows(storedWorkflows);
    setSelectedWorkflowId(storedWorkflows[0]?.id ?? null);

    try {
      const preferences = JSON.parse(storage.getItem(PREFERENCES_STORAGE_KEY) ?? "null") as {
        wakePhrase?: WakePhrase;
        language?: string;
        recognitionEngine?: string;
        whisperModel?: string;
        engineUrl?: string;
        midiNote?: number;
        speakResponses?: boolean;
        autoConnect?: boolean;
        autoListen?: boolean;
      } | null;
      if (preferences?.wakePhrase && WAKE_PHRASES.includes(preferences.wakePhrase)) {
        setWakePhrase(preferences.wakePhrase);
      }
      if (preferences?.language) setLanguage(preferences.language);
      if (preferences?.recognitionEngine === "web-speech" || preferences?.recognitionEngine === "whisper") {
        setRecognitionEngine(preferences.recognitionEngine);
        setRecognitionStatus(preferences.recognitionEngine === "whisper" ? "loading" : "ready");
      }
      const savedWhisperModel = WHISPER_MODELS.find((model) => model.id === preferences?.whisperModel);
      if (savedWhisperModel) setWhisperModel(savedWhisperModel.id);
      if (preferences?.engineUrl) setEngineUrl(preferences.engineUrl);
      if (typeof preferences?.midiNote === "number") setMidiNote(preferences.midiNote);
      if (typeof preferences?.speakResponses === "boolean") setSpeakResponses(preferences.speakResponses);
      if (typeof preferences?.autoConnect === "boolean") setAutoConnect(preferences.autoConnect);
      if (typeof preferences?.autoListen === "boolean") {
        setAutoListen(preferences.autoListen);
        setWakeEnabled(preferences.autoListen);
      }
    } catch {
      storage.removeItem(PREFERENCES_STORAGE_KEY);
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const storage = getStorage();
    storage.setItem(WORKFLOWS_STORAGE_KEY, JSON.stringify(workflows));
    storage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      wakePhrase,
      language,
      recognitionEngine,
      whisperModel,
      engineUrl,
      midiNote,
      speakResponses,
      autoConnect,
      autoListen
    }));
  }, [autoConnect, autoListen, engineUrl, hydrated, language, midiNote, recognitionEngine, speakResponses, wakePhrase, whisperModel, workflows]);

  useEffect(() => {
    try {
      const tts = new TtsService();
      ttsRef.current = tts;
      return () => {
        tts.cancel();
        if (ttsRef.current === tts) ttsRef.current = null;
      };
    } catch {
      ttsRef.current = null;
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    invalidateSession();
    let endpoint: URL;
    try {
      endpoint = new URL(engineUrl);
      if (endpoint.protocol !== "ws:" && endpoint.protocol !== "wss:") {
        throw new Error("Use a ws:// or wss:// URL.");
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Invalid WebSocket endpoint";
      setConnectionStatus("error");
      setError(message);
      return;
    }

    const port = endpoint.port ? Number(endpoint.port) : 39031;
    const baseUrl = `${endpoint.protocol}//${endpoint.hostname}`;
    const socket = new DawSocket(baseUrl, port, port === 39031 ? 39038 : port);
    const onConnected = () => {
      setConnectionStatus("connecting");
      setError(null);
      addActivity("Ableton connection opened", "received");
    };
    const onDisconnected = ({ code }: { code: number }) => {
      invalidateSession();
      setConnectionStatus("connecting");
      addActivity(`Ableton connection closed (${code}); reconnecting`, "received");
    };
    const onSocketError = (cause: Error) => {
      invalidateSession();
      snapshotFailedRef.current = true;
      setConnectionStatus("error");
      setError(cause.message);
      addActivity(cause.message, "error");
    };
    const onMessage = (message: DawMessage) => {
      if (message.type === "ack") {
        addActivity(`Accepted ${message.ids.length} action${message.ids.length === 1 ? "" : "s"}`, "received");
        const batch = pendingBatchRef.current.shift() ?? [];
        message.ids.forEach((id, index) => {
          const entry = batch[index];
          if (entry) intentByIdRef.current.set(id, entry);
        });
      } else if (message.type === "result") {
        const entry = intentByIdRef.current.get(message.id);
        const intent = entry?.intent;
        if (entry) {
          engineRef.current?.recordExecution(entry.intent, message.status, message.details, entry.contextRevision);
        }
        const details = message.details === undefined
          ? ""
          : `: ${typeof message.details === "string" ? message.details : JSON.stringify(message.details)}`;
        const label = `Ableton result ${message.status}: ${message.id}${details}`;
        if (message.status === "error") setError(label);
        addActivity(label, message.status === "ok" ? "received" : "error");
        if (speakResponsesRef.current) {
          ttsRef.current?.speak(describeResult(intent, message.status, message.details));
        }
        intentByIdRef.current.delete(message.id);
      } else if (message.type === "error") {
        const rejected = pendingBatchRef.current.shift() ?? [];
        engineRef.current?.cancelPendingExecutions(rejected.map(({ intent }) => intent));
        const label = `${message.code}: ${message.message}`;
        setError(label);
        addActivity(label, "error");
      } else if (message.type === "state") {
        const state = isSessionState(message.state) ? message.state : null;
        engineRef.current?.syncLiveState(state);
        if (!state) lastIntentRef.current = undefined;
        snapshotFailedRef.current = !state;
        if (!state) {
          setConnectionStatus("error");
          setError("Unable to synchronize Ableton session state.");
        } else {
          setConnectionStatus("connected");
          setError((current) => current === "Unable to synchronize Ableton session state." ? null : current);
        }
        sessionStateRef.current = state;
        setSessionState(state);
      }
    };

    socket.on("connected", onConnected);
    socket.on("disconnected", onDisconnected);
    socket.on("error", onSocketError);
    socket.on("message", onMessage);
    dawSocketRef.current = socket;
    setConnectionStatus("disconnected");
    return () => {
      socket.off("connected", onConnected);
      socket.off("disconnected", onDisconnected);
      socket.off("error", onSocketError);
      socket.off("message", onMessage);
      socket.disconnect();
      if (dawSocketRef.current === socket) dawSocketRef.current = null;
      connectPromiseRef.current = null;
    };
  }, [engineUrl, hydrated]);

  const ensureDawConnected = async (): Promise<boolean> => {
    const socket = dawSocketRef.current;
    if (!socket) return false;
    if (socket.isOpen()) {
      setConnectionStatus(sessionStateRef.current ? "connected" : "connecting");
      return true;
    }
    if (connectPromiseRef.current) return connectPromiseRef.current;

    setConnectionStatus("connecting");
    setError(null);
    const pending = socket.connect()
      .then(() => {
        if (dawSocketRef.current !== socket || connectPromiseRef.current !== pending) return false;
        setConnectionStatus(sessionStateRef.current ? "connected" : "connecting");
        setError(null);
        return true;
      })
      .catch((cause: unknown) => {
        if (dawSocketRef.current !== socket || connectPromiseRef.current !== pending) return false;
        const message = cause instanceof Error ? cause.message : "Unable to connect to Ableton";
        setConnectionStatus("error");
        setError(message);
        addActivity(message, "error");
        return false;
      })
      .finally(() => {
        if (connectPromiseRef.current === pending) connectPromiseRef.current = null;
      });
    connectPromiseRef.current = pending;
    return pending;
  };

  useEffect(() => {
    if (hydrated && autoConnect) void ensureDawConnected();
    // The socket is recreated only when the endpoint changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, autoConnect, engineUrl]);

  const runTextAction = (socket: DawSocket, text: string, parsed?: ParseResult) => {
    if (!text.trim()) return false;
    if (!socket.isOpen() || !sessionStateRef.current) {
      const message = !socket.isOpen()
        ? "Ableton Live is disconnected. Connect and retry the command."
        : snapshotFailedRef.current
        ? "Unable to synchronize Ableton session state."
        : "Waiting for a fresh Ableton session snapshot. Please retry the command.";
      setError(message);
      addActivity(message, "error");
      return false;
    }
    try {
      const engine = engineRef.current;
      if (!engine) throw new Error("Mantra Engine is unavailable.");
      const result = parsed ?? engine.parseText(text);
      if (result.clarifications?.length) {
        const message = result.clarifications.join(" ");
        setError(message);
        addActivity(message, "error");
        return false;
      }
      if (result.errors?.length) {
        const missingTrackRole = result.errors.some((issue) =>
          /^Unrecognized intent: "(?:create|add|new)\s+(?:(?:a|an)\s+)?(?:(?:midi|audio)\s+)?track"$/i.test(issue)
        );
        const message = `${result.errors.join("; ")}${missingTrackRole ? ". Which track role? For example: create MIDI bass track." : ""}`;
        setError(message);
        addActivity(message, "error");
        return false;
      }
      if (result.intents.length === 0) {
        const message = "No actionable command recognized.";
        setError(message);
        addActivity(message, "error");
        return false;
      }
      const contextRevision = engine.beginExecution(result.intents);
      try {
        socket.send({ type: "intent", payload: result.intents, source: "ui" });
      } catch (cause) {
        engine.cancelPendingExecutions(result.intents);
        throw cause;
      }
      lastIntentRef.current = result.intents[result.intents.length - 1];
      pendingBatchRef.current.push(result.intents.map((intent) => ({
        intent,
        contextRevision,
      })));
      addActivity(`Sent ${result.intents.length} MIP intent${result.intents.length === 1 ? "" : "s"}`, "sent");
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to send command";
      setError(message);
      addActivity(message, "error");
      return false;
    }
  };

  const runWorkflow = async (socket: DawSocket, workflow: Workflow) => {
    addActivity(`Workflow fired: ${workflow.trigger}`, "sent");
    for (const action of workflow.actions) {
      if (action.type === "text") {
        runTextAction(socket, action.text);
        continue;
      }
      if (!action.port.trim()) {
        setError("Choose an output port for each MIDI action.");
        addActivity("MIDI action has no output port", "error");
        continue;
      }
      const message = "MIDI workflow actions are not supported yet.";
      setError(message);
      addActivity(message, "error");
    }
  };

  const handleTranscript = async (input: RecognitionInput) => {
    let transcript = input.segments.map((segment) => segment.transcript.trim()).filter(Boolean).join(" ");
    if (!transcript) return;
    setError(null);
    setFinalTranscript(transcript);
    setPartialTranscript("");
    setVoiceStatus("processing");
    const connected = await ensureDawConnected();
    const socket = dawSocketRef.current;
    if (!connected || !socket) {
      const message = "Ableton Live is disconnected. Connect and retry the command.";
      setError(message);
      addActivity(message, "error");
      if (speakResponsesRef.current) ttsRef.current?.speak(message);
      setVoiceStatus("error");
      return;
    }

    let result: ReturnType<MantraEngine["parseRecognition"]> | undefined;
    try {
      if (input.provider !== "typed") {
        if (!engineRef.current) throw new Error("Mantra Engine is unavailable.");
        result = engineRef.current.parseRecognition(input);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to interpret speech";
      setError(message);
      addActivity(message, "error");
      setVoiceStatus("error");
      return;
    }
    if (result) {
      transcript = result.transcript;
      setFinalTranscript(transcript);
    }
    const normalized = normalizeTrigger(transcript);
    const workflow = workflows.find((item) => item.enabled && normalizeTrigger(item.trigger) === normalized);
    if (workflow) {
      await runWorkflow(socket, workflow);
    } else {
      runTextAction(socket, transcript, result);
    }
    setVoiceStatus(wakeEnabledRef.current ? "wake" : "idle");
  };
  processTranscriptRef.current = handleTranscript;

  const startSpeaking = (fromWake = false) => {
    if (capturePendingRef.current || processingSpeechRef.current) return;
    const recognition = recognitionRef.current;
    if (!recognition) {
      setError("Speech recognition is not available in this browser.");
      setVoiceStatus("error");
      return;
    }
    if (!recognitionInitialized || recognitionStatus !== "ready") return;
    capturePendingRef.current = true;
    wakeRef.current?.stop();
    setError(null);
    setPartialTranscript("");
    setVoiceStatus("recording");
    setIsRecording(true);
    void recognition.start(fromWake ? { initialSilenceTimeoutMs: WAKE_COMMAND_TIMEOUT_MS } : undefined).catch((cause: unknown) => {
      if (recognitionRef.current !== recognition) return;
      capturePendingRef.current = false;
      const message = cause instanceof Error ? cause.message : "Could not start speech recognition";
      setError(message);
      setVoiceStatus("error");
      setIsRecording(false);
      setWakeEnabled(false);
    });
  };
  startSpeakingRef.current = startSpeaking;

  const stopSpeaking = () => {
    recognitionRef.current?.stop();
    setIsRecording(false);
  };

  useEffect(() => {
    if (!hydrated) return;
    setRecognitionInitialized(false);
    let recognition: SpeechRecognitionEngine;
    try {
      recognition = recognitionEngine === "whisper"
        ? new WhisperRecognitionService({ model: whisperModel, getLastIntent: () => lastIntentRef.current })
        : new RecognitionService({ lang: webSpeechLanguage ?? "en-US" });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Web Speech API is not available";
      setError(message);
      setRecognitionStatus("error");
      setVoiceStatus("error");
      setWakeEnabled(false);
      return;
    }

    const onPartial = (text: string) => setPartialTranscript(text);
    const onFinal = (input: RecognitionInput) => {
      if (processingSpeechRef.current) return;
      capturePendingRef.current = false;
      processingSpeechRef.current = true;
      setIsRecording(false);
      void processTranscriptRef.current(input).finally(() => {
        processingSpeechRef.current = false;
        if (wakeEnabledRef.current) {
          wakeRef.current?.start();
          setVoiceStatus("preparing");
        } else {
          setVoiceStatus("idle");
        }
      });
    };
    const onSpeechError = (cause: Error) => {
      capturePendingRef.current = false;
      setError(cause.message);
      setVoiceStatus("error");
      setIsRecording(false);
      setWakeEnabled(false);
    };
    const onRecognitionStatus = (status: { state: RecognitionState; progress?: number; device?: string }) => {
      setRecognitionStatus(status.state);
      if (status.state === "ready" && capturePendingRef.current) {
        capturePendingRef.current = false;
        setIsRecording(false);
        setPartialTranscript("");
        if (wakeEnabledRef.current && !processingSpeechRef.current) {
          wakeRef.current?.start();
          setVoiceStatus("preparing");
        } else {
          setVoiceStatus("idle");
        }
      }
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
      const message = cause instanceof Error ? cause.message : "Could not initialize speech recognition";
      setError(message);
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
      capturePendingRef.current = false;
      recognition.dispose();
      if (recognitionRef.current === recognition) recognitionRef.current = null;
    };
  }, [hydrated, recognitionEngine, webSpeechLanguage, whisperModel]);

  useEffect(() => {
    if (!wakeEnabled) {
      wakeRef.current?.stop();
      wakeRef.current = null;
      return;
    }

    if (!wakeServiceAvailable || !recognitionRef.current) return;
    const wake = new WakeWordDetector({ hotword: wakePhrase });
    const onWake = () => startSpeakingRef.current(true);
    const onWakeReady = () => setVoiceStatus("wake");
    const onWakeError = (cause: Error) => {
      setError(cause.message);
      setVoiceStatus("error");
      setWakeEnabled(false);
    };
    wake.on("wake", onWake);
    wake.on("ready", onWakeReady);
    wake.on("error", onWakeError);
    wakeRef.current = wake;
    if (!capturePendingRef.current && !processingSpeechRef.current) {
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
  }, [wakeEnabled, wakePhrase, wakeServiceAvailable]);

  useEffect(() => () => {
    midiRouterRef.current?.detachInput();
  }, []);

  const enableMidi = async () => {
    setError(null);
    try {
      const router = new MidiRouter();
      router.on("message", ({ data, port }) => {
        const status = (data[0] ?? 0) & 0xf0;
        const note = data[1] ?? -1;
        const velocity = data[2] ?? 0;
        if (learningMidiRef.current && status === 0x90 && velocity > 0) {
          learningMidiRef.current = false;
          midiNoteRef.current = note;
          setMidiNote(note);
          setLearningMidi(false);
          addActivity(`Press-to-speak mapped to MIDI note ${note} from ${port}`, "midi");
          return;
        }
        if (status === 0x90 && velocity > 0 && note === midiNoteRef.current) {
          startSpeakingRef.current();
        }
      });
      await router.init({ sysex: false });
      const ports = router.listPorts();
      midiRouterRef.current = router;
      setMidiInputs(ports.inputs);
      setMidiOutputs(ports.outputs);
      setMidiReady(true);
      if (!selectedMidiInput && ports.inputs.length > 0) setSelectedMidiInput(ports.inputs[0]);
      addActivity(`WebMIDI ready: ${ports.inputs.length} input${ports.inputs.length === 1 ? "" : "s"}, ${ports.outputs.length} output${ports.outputs.length === 1 ? "" : "s"}`, "midi");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "WebMIDI access was denied";
      setError(message);
      addActivity(message, "error");
    }
  };

  useEffect(() => {
    if (!selectedMidiInput || !midiRouterRef.current) return;
    try {
      midiRouterRef.current.connectInput(selectedMidiInput);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not connect MIDI input";
      setError(message);
    }
  }, [midiReady, selectedMidiInput]);

  const createNewWorkflow = () => {
    const workflow = createWorkflow();
    setWorkflows((current) => [...current, workflow]);
    setSelectedWorkflowId(workflow.id);
  };

  const updateWorkflow = (id: string, patch: Partial<Pick<Workflow, "trigger" | "enabled">>) => {
    setWorkflows((current) => current.map((workflow) => workflow.id === id ? { ...workflow, ...patch } : workflow));
  };

  const updateWorkflowAction = (
    workflowId: string,
    actionId: string,
    update: (action: WorkflowAction) => WorkflowAction
  ) => {
    setWorkflows((current) => current.map((workflow) => workflow.id !== workflowId ? workflow : {
      ...workflow,
      actions: workflow.actions.map((action) => action.id === actionId ? update(action) : action)
    }));
  };

  const deleteWorkflow = (id: string) => {
    const next = workflows.filter((workflow) => workflow.id !== id);
    setWorkflows(next);
    setSelectedWorkflowId(next[0]?.id ?? null);
  };

  const addWorkflowAction = (workflowId: string, type: WorkflowAction["type"]) => {
    const action = createWorkflowAction(type);
    setWorkflows((current) => current.map((workflow) => workflow.id === workflowId
      ? { ...workflow, actions: [...workflow.actions, action] }
      : workflow));
  };

  const deleteWorkflowAction = (workflowId: string, actionId: string) => {
    setWorkflows((current) => current.map((workflow) => workflow.id === workflowId
      ? { ...workflow, actions: workflow.actions.filter((action) => action.id !== actionId) }
      : workflow));
  };

  const duplicateWorkflowAction = (workflowId: string, actionId: string) => {
    setWorkflows((current) => current.map((workflow) => {
      if (workflow.id !== workflowId) return workflow;
      const index = workflow.actions.findIndex((action) => action.id === actionId);
      if (index < 0) return workflow;
      const copy = { ...workflow.actions[index], id: crypto.randomUUID() } as WorkflowAction;
      const actions = [...workflow.actions];
      actions.splice(index + 1, 0, copy);
      return { ...workflow, actions };
    }));
  };

  const moveAction = (workflowId: string, index: number, offset: -1 | 1) => {
    setWorkflows((current) => current.map((workflow) => workflow.id === workflowId
      ? { ...workflow, actions: moveWorkflowAction(workflow.actions, index, offset) }
      : workflow));
  };

  const handleManualConnect = async () => {
    const socket = dawSocketRef.current;
    if (socket?.isOpen()) {
      socket.disconnect();
      invalidateSession();
      connectPromiseRef.current = null;
      setConnectionStatus("disconnected");
    }
    await ensureDawConnected();
  };

  const handleManualDisconnect = () => {
    connectPromiseRef.current = null;
    dawSocketRef.current?.disconnect();
    invalidateSession();
    setConnectionStatus("disconnected");
    setError(null);
  };

  const voiceStatusLabel = voiceStatus === "wake"
    ? `Wake word: ${wakePhrase}`
    : voiceStatus === "preparing"
      ? "Preparing wake-word listening"
    : voiceStatus === "recording"
      ? "Listening for a command"
      : voiceStatus === "processing"
        ? "Sending command"
        : voiceStatus === "error"
          ? "Voice input needs attention"
          : "Press to speak";
  const recognitionStatusLabel = recognitionEngine === "whisper"
    ? recognitionStatus === "loading"
      ? `Loading ${WHISPER_MODELS.find((model) => model.id === whisperModel)?.label ?? "Whisper"} model (${modelProgress}%)`
      : recognitionStatus === "ready"
        ? `Local Whisper ready${recognitionDevice ? ` (${recognitionDevice})` : ""}`
        : recognitionStatus === "listening"
          ? "Listening with local Whisper"
          : recognitionStatus === "transcribing"
            ? "Transcribing locally…"
            : "Local Whisper needs attention"
    : recognitionStatus === "ready"
      ? "Browser speech recognition ready"
      : recognitionStatus === "listening"
        ? "Listening with browser speech recognition"
        : recognitionStatus === "transcribing"
          ? "Finishing browser speech recognition"
          : recognitionStatus === "error"
            ? "Browser speech recognition needs attention"
            : "Preparing browser speech recognition";

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand-lockup" href="#main" aria-label="Mantra FE home">
          <span className="brand-mark" aria-hidden="true">M</span>
          <span className="brand-name">mantra<span>fe</span></span>
        </a>
        <div className="topbar-status" aria-live="polite">
          <span className={`status-dot status-${connectionStatus}`} aria-hidden="true" />
          <span>ABLETON</span>
          <strong>{connectionStatus}</strong>
        </div>
        {sessionState && (
          <div className="topbar-status session-status" aria-live="polite">
            <span>SESSION</span>
            <strong>
              {sessionState.tracks.length} track{sessionState.tracks.length === 1 ? "" : "s"} · {sessionState.tempo} BPM · {sessionState.is_playing ? "playing" : "stopped"}
            </strong>
          </div>
        )}
        <div className="endpoint-control">
          <label htmlFor="engine-url">Ableton WebSocket</label>
          <input id="engine-url" value={engineUrl} onChange={(event) => setEngineUrl(event.target.value)} />
          <button className="button button-dark" type="button" onClick={handleManualConnect} disabled={connectionStatus === "connecting"}>
            {connectionStatus === "connecting" ? "Connecting…" : connectionStatus === "connected" ? "Reconnect" : "Connect"}
          </button>
          <button className="button button-secondary" type="button" onClick={handleManualDisconnect} disabled={connectionStatus === "disconnected"}>Disconnect</button>
          <label className="toggle-label">
            <input type="checkbox" checked={autoConnect} onChange={(event) => setAutoConnect(event.target.checked)} />
            <span>Auto-connect to Ableton Live on startup</span>
          </label>
        </div>
      </header>

      <main className="app-main" id="main">
        <aside className="control-rail" aria-label="Voice and device controls">
          <section className="control-section voice-section" aria-labelledby="voice-heading">
            <div className="section-title-row">
              <div>
                <p className="eyebrow">01 / INPUT</p>
                <h2 id="voice-heading">Voice control</h2>
              </div>
              <span className={`voice-indicator voice-${voiceStatus}`} aria-hidden="true" />
            </div>

            <label className="field-label" htmlFor="wake-phrase">Wake word</label>
            <select id="wake-phrase" value={wakePhrase} onChange={(event) => setWakePhrase(event.target.value as WakePhrase)}>
              <option value="bumblebee">Bumblebee</option>
              <option value="computer">Computer</option>
              <option value="jarvis">Jarvis</option>
            </select>
            <label className="field-label" htmlFor="speech-language">Speech language</label>
            <select id="speech-language" value={language} onChange={(event) => setLanguage(event.target.value)}>
              <option value="en-US">English (US)</option>
              <option value="en-GB">English (UK)</option>
              <option value="en-CA">English (Canada)</option>
              <option value="en-AU">English (Australia)</option>
            </select>
            <label className="field-label" htmlFor="speech-engine">Speech recognition engine</label>
            <select
              id="speech-engine"
              value={recognitionEngine}
              onChange={(event) => {
                setError(null);
                setIsRecording(false);
                setPartialTranscript("");
                setVoiceStatus(wakeEnabled ? "wake" : "idle");
                const selectedEngine = event.target.value;
                if (selectedEngine === "web-speech" || selectedEngine === "whisper") {
                  setRecognitionEngine(selectedEngine);
                  setRecognitionStatus(selectedEngine === "whisper" ? "loading" : "ready");
                }
              }}
            >
              <option value="web-speech">Browser (Web Speech API)</option>
              <option value="whisper">Local Whisper (on this device)</option>
            </select>
            {recognitionEngine === "whisper" && (
              <>
                <label className="field-label" htmlFor="whisper-model">Whisper model</label>
                <select
                  id="whisper-model"
                  value={whisperModel}
                  onChange={(event) => {
                    const selectedModel = WHISPER_MODELS.find((model) => model.id === event.target.value);
                    if (selectedModel) {
                      setError(null);
                      setIsRecording(false);
                      setPartialTranscript("");
                      setVoiceStatus(wakeEnabled ? "wake" : "idle");
                      setRecognitionStatus("loading");
                      setWhisperModel(selectedModel.id);
                    }
                  }}
                >
                  {WHISPER_MODELS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                </select>
              </>
            )}
            <p className="quiet-copy" role="status">{recognitionStatusLabel}</p>

            <button
              className={`speak-button ${isRecording ? "speak-button-active" : ""}`}
              type="button"
              aria-label={isRecording ? "Stop speaking" : "Press to speak"}
              aria-pressed={isRecording}
              onClick={isRecording ? stopSpeaking : () => startSpeaking()}
              disabled={!hydrated || (!isRecording && (!recognitionInitialized || recognitionStatus !== "ready" || voiceStatus === "processing"))}
            >
              <span className="speak-button-core" aria-hidden="true">{isRecording ? "■" : "●"}</span>
              <span>{isRecording ? "Stop capture" : "Press to speak"}</span>
            </button>
            <p className="voice-status" role="status">{voiceStatusLabel}</p>
            <label className="toggle-label wake-toggle">
              <input type="checkbox" checked={wakeEnabled} onChange={(event) => {
                setWakeEnabled(event.target.checked);
                if (!event.target.checked && !capturePendingRef.current && !processingSpeechRef.current) setVoiceStatus("idle");
              }} />
              <span>Listen for wake word</span>
            </label>
            <label className="toggle-label">
              <input type="checkbox" checked={autoListen} onChange={(event) => {
                setAutoListen(event.target.checked);
                if (event.target.checked) setWakeEnabled(true);
              }} />
              <span>Automatically enable wake-word listening on startup</span>
            </label>
            <label className="toggle-label speak-toggle">
              <input
                type="checkbox"
                checked={speakResponses}
                onChange={(event) => setSpeakResponses(event.target.checked)}
              />
              <span>Speak command results</span>
            </label>
            <div className="transcript-box" aria-live="polite" aria-atomic="false">
              <span className="eyebrow">TRANSCRIPT</span>
              <p>{partialTranscript || finalTranscript || "Spoken commands appear here."}</p>
            </div>
            <form
              className="typed-command-form"
              onSubmit={(event) => {
                event.preventDefault();
                const command = typedCommand;
                setTypedCommand("");
                void handleTranscript({ provider: "typed", segments: [{ transcript: command }] });
              }}
            >
              <label className="field-label" htmlFor="typed-command">Type a command</label>
              <div className="typed-command-row">
                <input
                  id="typed-command"
                  value={typedCommand}
                  onChange={(event) => setTypedCommand(event.target.value)}
                  placeholder="play, or a workflow trigger"
                />
                <button className="button button-dark" type="submit" disabled={!typedCommand.trim()}>Run</button>
              </div>
            </form>
          </section>

          <section className="control-section device-section" aria-labelledby="device-heading">
            <div className="section-title-row">
              <div>
                <p className="eyebrow">02 / DEVICES</p>
                <h2 id="device-heading">MIDI input</h2>
              </div>
              <span className={`connection-label ${midiReady ? "is-connected" : ""}`}>{midiReady ? "READY" : "OFF"}</span>
            </div>
            {midiInputs.length > 0 ? (
              <label className="field-label" htmlFor="midi-input">Input port
                <select id="midi-input" value={selectedMidiInput} onChange={(event) => setSelectedMidiInput(event.target.value)}>
                  {midiInputs.map((port) => <option key={port} value={port}>{port}</option>)}
                </select>
              </label>
            ) : <p className="quiet-copy">Connect a MIDI input to map a hardware button.</p>}
            <div className="midi-map-row">
              <div><span className="field-label">Speak key</span><strong className="mapped-note">MIDI note {midiNote}</strong></div>
              <button
                className={`button ${learningMidi ? "button-learn-active" : "button-secondary"}`}
                type="button"
                aria-pressed={learningMidi}
                onClick={() => {
                  learningMidiRef.current = !learningMidi;
                  setLearningMidi(learningMidiRef.current);
                }}
              >{learningMidi ? "Press a key…" : "Learn key"}</button>
            </div>
            <button className="button button-full button-secondary" type="button" onClick={() => void enableMidi()}>
              {midiReady ? "Refresh MIDI devices" : "Enable WebMIDI"}
            </button>
            {midiOutputs.length > 0 && <p className="quiet-copy">{midiOutputs.length} MIDI output{midiOutputs.length === 1 ? "" : "s"} available to workflows.</p>}
          </section>

          {error && <div className="error-banner" role="alert">{error}</div>}
        </aside>

        <section className="main-column">
          <WorkflowBuilder
            workflows={workflows}
            selectedWorkflowId={selectedWorkflowId}
            midiOutputs={midiOutputs}
            onCreate={createNewWorkflow}
            onSelect={setSelectedWorkflowId}
            onUpdateWorkflow={updateWorkflow}
            onDeleteWorkflow={deleteWorkflow}
            onAddAction={addWorkflowAction}
            onUpdateAction={updateWorkflowAction}
            onDeleteAction={deleteWorkflowAction}
            onDuplicateAction={duplicateWorkflowAction}
            onMoveAction={moveAction}
          />

          <section className="activity-panel" aria-labelledby="activity-heading">
            <div className="panel-heading activity-heading">
              <div><p className="eyebrow">03 / LIVE FEED</p><h2 id="activity-heading">Activity</h2></div>
              <span className="activity-count">{activity.length} events</span>
            </div>
            {activity.length === 0 ? (
              <p className="quiet-copy">Engine acknowledgements and workflow dispatches will appear here.</p>
            ) : (
              <ol className="activity-list" aria-live="polite">
                {activity.map((item) => (
                  <li className="activity-item" key={item.id}>
                    <span className={`activity-mark activity-${item.kind}`} aria-hidden="true" />
                    <span>{item.label}</span>
                    <time>{item.time}</time>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </section>
      </main>
      <footer className="app-footer"><span>MANTRA FE</span><span>VOICE → MIP → WORKFLOW</span></footer>
    </div>
  );
}
