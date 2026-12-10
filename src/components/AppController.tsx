"use client";

import { useEffect, useRef, useState } from "react";
import { MantraEngine, type ParseResult, type RecognitionInput } from "mantra-engine";
import { makeEnvelope, type Intent } from "musical-intent-protocol";
import { MidiRouter } from "@/domains/midi/MidiRouter";
import { DawSocket, type DawMessage, type DawSessionState } from "@/domains/websocket";
import { RecognitionService } from "@/domains/speech/RecognitionService";
import { WhisperRecognitionService } from "@/domains/speech/WhisperRecognitionService";
import { TtsService } from "@/domains/speech/TtsService";
import { FeedbackService, type FeedbackDelivery, type FeedbackLevel } from "@/domains/speech/FeedbackService";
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
import AppHeader, { type ConnectionStatus } from "@/components/AppHeader";
import AppLayout from "@/components/AppLayout";
import VoiceControlPanel, { type VoiceStatus, type WakePhrase } from "@/components/VoiceControlPanel";
import MidiInputPanel from "@/components/MidiInputPanel";
import ActivityFeed, { type ActivityItem } from "@/components/ActivityFeed";

const WAKE_PHRASES: WakePhrase[] = ["bumblebee", "computer", "jarvis"];
const PREFERENCES_STORAGE_KEY = "mantra-fe-preferences";
const WAKE_COMMAND_TIMEOUT_MS = 8000;
const WORKFLOW_EXECUTION_TIMEOUT_MS = 15000;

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

type WorkflowStep = {
  waitingForState?: boolean;
  id?: string;
  sessionId?: string;
  result?: { status: "ok" | "error"; details?: unknown };
  resolve: () => void;
  reject: (error: Error) => void;
};
type PendingIntent = {
  intent: Intent;
  contextRevision: number;
  batch: { remaining: number };
  workflowStep?: WorkflowStep;
};

const isSessionState = (value: unknown): value is DawSessionState => {
  if (!value || typeof value !== "object") return false;
  const state = value as Record<string, unknown>;
  if (!(typeof state.session_id === "string" && state.session_id.length > 0 && Array.isArray(state.entities) &&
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
  const [continuousListening, setContinuousListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle");
  const [isRecording, setIsRecording] = useState(false);
  const [partialTranscript, setPartialTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [typedCommand, setTypedCommand] = useState("");
  const [errorState, setErrorState] = useState<{ message: string | null; announced: boolean }>({ message: null, announced: false });
  const error = errorState.message;
  const setError = (value: string | null | ((current: string | null) => string | null), announced = false) => {
    setErrorState((current) => {
      const message = typeof value === "function" ? value(current.message) : value;
      if (typeof value === "function" && message === current.message) return current;
      return { message, announced };
    });
  };
  const [engineUrl, setEngineUrl] = useState("ws://localhost:39031");
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("disconnected");
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [midiInputs, setMidiInputs] = useState<string[]>([]);
  const [midiOutputs, setMidiOutputs] = useState<string[]>([]);
  const [selectedMidiInput, setSelectedMidiInput] = useState("");
  const [midiReady, setMidiReady] = useState(false);
  const [midiNote, setMidiNote] = useState(60);
  const [learningMidi, setLearningMidi] = useState(false);
  const [feedbackLevel, setFeedbackLevel] = useState<FeedbackLevel>("minimal");
  const [feedbackDelivery, setFeedbackDelivery] = useState<FeedbackDelivery>("web-speech");
  const [speechOutputSupported, setSpeechOutputSupported] = useState(true);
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
  const feedbackRef = useRef<FeedbackService | null>(null);
  const feedbackRegionRef = useRef<HTMLDivElement | null>(null);
  const lastConnectionRef = useRef<ConnectionStatus>("disconnected");
  const intentByIdRef = useRef<Map<string, PendingIntent>>(new Map());
  const pendingBatchRef = useRef<PendingIntent[][]>([]);
  const pendingSnapshotRef = useRef(0);
  const workflowRunningRef = useRef(false);
  const workflowStepRef = useRef<WorkflowStep | null>(null);
  wakeEnabledRef.current = wakeEnabled;

  const addActivity = (label: string, kind: ActivityItem["kind"]) => {
    setActivity((items) => [makeActivity(label, kind), ...items].slice(0, 8));
  };

  const invalidateSession = () => {
    workflowStepRef.current?.reject(new Error("Ableton connection lost during workflow execution."));
    workflowStepRef.current = null;
    sessionStateRef.current = null;
    engineRef.current?.syncLiveState(null);
    snapshotFailedRef.current = false;
    lastIntentRef.current = undefined;
    pendingBatchRef.current = [];
    pendingSnapshotRef.current = 0;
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
        feedbackLevel?: string;
        feedbackDelivery?: string;
        autoConnect?: boolean;
        autoListen?: boolean;
        continuousListening?: boolean;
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
      if (preferences?.feedbackLevel === "none" || preferences?.feedbackLevel === "minimal" || preferences?.feedbackLevel === "detailed") {
        setFeedbackLevel(preferences.feedbackLevel);
      }
      if (preferences?.feedbackDelivery === "off" || preferences?.feedbackDelivery === "aria" || preferences?.feedbackDelivery === "web-speech") {
        setFeedbackDelivery(preferences.feedbackDelivery);
      } else if (preferences?.speakResponses === false) {
        setFeedbackDelivery("off");
      }
      if (typeof preferences?.autoConnect === "boolean") setAutoConnect(preferences.autoConnect);
      if (typeof preferences?.autoListen === "boolean") {
        setAutoListen(preferences.autoListen);
        setWakeEnabled(preferences.autoListen);
      }
      if (typeof preferences?.continuousListening === "boolean") {
        setContinuousListening(preferences.continuousListening);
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
      feedbackLevel,
      feedbackDelivery,
      autoConnect,
      autoListen,
      continuousListening,
    }));
  }, [autoConnect, autoListen, continuousListening, engineUrl, feedbackDelivery, feedbackLevel, hydrated, language, midiNote, recognitionEngine, wakePhrase, whisperModel, workflows]);

  useEffect(() => {
    const region = feedbackRegionRef.current;
    if (!region) return;
    const tts = new TtsService();
    setSpeechOutputSupported(tts.supported);
    const onError = (cause: Error) => console.error("Speech feedback failed:", cause);
    tts.on("error", onError);
    const feedback = new FeedbackService(tts, region);
    feedbackRef.current = feedback;
    return () => {
      feedback.clear();
      tts.off("error", onError);
      if (feedbackRef.current === feedback) feedbackRef.current = null;
    };
  }, []);

  useEffect(() => {
    feedbackRef.current?.configure(feedbackLevel, feedbackDelivery);
  }, [feedbackLevel, feedbackDelivery]);

  useEffect(() => {
    if (errorState.message && !errorState.announced) {
      feedbackRef.current?.emit({ type: "error", message: errorState.message });
    }
  }, [errorState]);

  useEffect(() => {
    const previous = lastConnectionRef.current;
    lastConnectionRef.current = connectionStatus;
    if (connectionStatus === previous) return;
    if (connectionStatus === "connected") {
      feedbackRef.current?.emit({ type: "connection", status: "connected" });
    } else if (connectionStatus === "connecting" && previous === "connected") {
      feedbackRef.current?.emit({ type: "connection", status: "reconnecting" });
    } else if (connectionStatus === "disconnected" && previous !== "disconnected") {
      feedbackRef.current?.emit({ type: "connection", status: "disconnected" });
    }
  }, [connectionStatus]);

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
      if (workflowStepRef.current) socket.disconnect();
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
        const step = batch[0]?.workflowStep;
        if (step && (message.status !== "accepted" || message.ids.length !== 1 || message.ids[0] !== step.id)) {
          step.reject(new Error("Invalid workflow acknowledgement; execution state is unknown."));
          workflowStepRef.current = null;
          socket.disconnect();
          invalidateSession();
          setConnectionStatus("disconnected");
          return;
        }
        message.ids.forEach((id, index) => {
          const entry = batch[index];
          if (entry) {
            intentByIdRef.current.set(id, entry);
          }
        });
      } else if (message.type === "result") {
        const entry = intentByIdRef.current.get(message.id);
        const intent = entry?.intent;
        if (entry?.workflowStep && message.status !== "ok" && message.status !== "error") {
          entry.workflowStep.reject(new Error("Invalid workflow result; execution state is unknown."));
          workflowStepRef.current = null;
          socket.disconnect();
          invalidateSession();
          setConnectionStatus("disconnected");
          return;
        }
        if (entry) {
          engineRef.current?.recordExecution(entry.intent, message.status, message.details, entry.contextRevision);
          if (--entry.batch.remaining === 0) pendingSnapshotRef.current++;
          if (entry.workflowStep) {
            entry.workflowStep.result = { status: message.status, details: message.details };
            if (message.status === "ok") lastIntentRef.current = entry.intent;
          }
        }
        const details = message.details === undefined
          ? ""
          : `: ${typeof message.details === "string" ? message.details : JSON.stringify(message.details)}`;
        const label = `Ableton result ${message.status}: ${message.id}${details}`;
        if (message.status === "error") {
          setError(label, true);
        }
        addActivity(label, message.status === "ok" ? "received" : "error");
        feedbackRef.current?.emit({ type: "result", intent, status: message.status, details: message.details });
        intentByIdRef.current.delete(message.id);
      } else if (message.type === "error") {
        const rejected = pendingBatchRef.current.shift() ?? [];
        engineRef.current?.cancelPendingExecutions(rejected.map(({ intent }) => intent));
        const label = `${message.code}: ${message.message}`;
        const step = rejected[0]?.workflowStep ?? workflowStepRef.current;
        if (step) {
          step.reject(new Error(label));
          workflowStepRef.current = null;
          if (!rejected.length) {
            socket.disconnect();
            invalidateSession();
            setConnectionStatus("disconnected");
          }
        }
        setError(label);
        addActivity(label, "error");
      } else if (message.type === "state") {
        const state = isSessionState(message.state) ? message.state : null;
        const step = workflowStepRef.current;
        if (state && step?.sessionId && state.session_id !== step.sessionId) {
          step.reject(new Error("Ableton session changed during workflow execution."));
          workflowStepRef.current = null;
          socket.disconnect();
          invalidateSession();
          setConnectionStatus("disconnected");
          return;
        }
        engineRef.current?.syncLiveState(state);
        if (state && pendingSnapshotRef.current > 0) pendingSnapshotRef.current--;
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
        if (step?.waitingForState || step?.result || (step && !state)) {
          workflowStepRef.current = null;
          if (!state) {
            step.reject(new Error("Unable to synchronize Ableton session state; execution state is unknown."));
            socket.disconnect();
            invalidateSession();
            setConnectionStatus("error");
          }
          else if (step.result?.status === "error") {
            const details = step.result.details;
            step.reject(new Error(`Ableton action failed${details === undefined ? "" : `: ${typeof details === "string" ? details : JSON.stringify(details)}`}`));
          } else step.resolve();
        }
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
      invalidateSession();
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

  const parseTextAction = (socket: DawSocket, text: string, parsed?: ParseResult): ParseResult | null => {
    if (!text.trim()) {
      const message = "Workflow text action is empty.";
      setError(message);
      addActivity(message, "error");
      return null;
    }
    if (!socket.isOpen() || !sessionStateRef.current) {
      const message = !socket.isOpen()
        ? "Ableton Live is disconnected. Connect and retry the command."
        : snapshotFailedRef.current
        ? "Unable to synchronize Ableton session state."
        : "Waiting for a fresh Ableton session snapshot. Please retry the command.";
      setError(message);
      addActivity(message, "error");
      return null;
    }
    try {
      const engine = engineRef.current;
      if (!engine) throw new Error("Mantra Engine is unavailable.");
      const result = parsed ?? engine.parseText(text);
      if (result.clarifications?.length) {
        const message = result.clarifications.join(" ");
        setError(message);
        addActivity(message, "error");
        return null;
      }
      if (result.errors?.length) {
        const missingTrackRole = result.errors.some((issue) =>
          /^Unrecognized intent: "(?:create|add|new)\s+(?:(?:a|an)\s+)?(?:(?:midi|audio)\s+)?track"$/i.test(issue)
        );
        const message = `${result.errors.join("; ")}${missingTrackRole ? ". Which track role? For example: create MIDI bass track." : ""}`;
        setError(message);
        addActivity(message, "error");
        return null;
      }
      if (result.intents.length === 0) {
        const message = "No actionable command recognized.";
        setError(message);
        addActivity(message, "error");
        return null;
      }
      return result;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to interpret command";
      setError(message);
      addActivity(message, "error");
      return null;
    }
  };

  const sendIntents = (socket: DawSocket, intents: Intent[], workflowStep?: WorkflowStep) => {
    try {
      const engine = engineRef.current;
      if (!engine) throw new Error("Mantra Engine is unavailable.");
      const contextRevision = engine.beginExecution(intents);
      try {
        if (workflowStep) {
          const intent = intents[0];
          const envelope = makeEnvelope({ domain: intent.domain, intent: intent.intent, source: "ui" });
          workflowStep.id = envelope.id;
          socket.send({ type: "intent", payload: [envelope], source: "ui" });
        } else {
          socket.send({ type: "intent", payload: intents, source: "ui" });
        }
      } catch (cause) {
        engine.cancelPendingExecutions(intents);
        throw cause;
      }
      if (!workflowStep) lastIntentRef.current = intents[intents.length - 1];
      const batch = { remaining: intents.length };
      pendingBatchRef.current.push(intents.map((intent) => ({
        intent,
        contextRevision,
        batch,
        workflowStep,
      })));
      addActivity(`Sent ${intents.length} MIP intent${intents.length === 1 ? "" : "s"}`, "sent");
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to send command";
      setError(message);
      addActivity(message, "error");
      workflowStep?.reject(new Error(message));
      return false;
    }
  };

  const runTextAction = (socket: DawSocket, text: string, parsed?: ParseResult) => {
    const result = parseTextAction(socket, text, parsed);
    return result ? sendIntents(socket, result.intents) : false;
  };

  const runWorkflowIntent = (socket: DawSocket, intent: Intent) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      step.reject(new Error("Workflow execution timed out; Ableton may have executed the action."));
      workflowStepRef.current = null;
      socket.disconnect();
      invalidateSession();
      setConnectionStatus("disconnected");
    }, WORKFLOW_EXECUTION_TIMEOUT_MS);
    const step: WorkflowStep = {
      sessionId: sessionStateRef.current?.session_id,
      resolve: () => { clearTimeout(timer); resolve(); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    };
    workflowStepRef.current = step;
    if (!sendIntents(socket, [intent], step)) {
      workflowStepRef.current = null;
    }
  });

  const waitForWorkflowState = (socket: DawSocket) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      step.reject(new Error("Timed out waiting for the Ableton session snapshot."));
      workflowStepRef.current = null;
      socket.disconnect();
      invalidateSession();
      setConnectionStatus("disconnected");
    }, WORKFLOW_EXECUTION_TIMEOUT_MS);
    const step: WorkflowStep = {
      waitingForState: true,
      resolve: () => { clearTimeout(timer); resolve(); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    };
    workflowStepRef.current = step;
  });

  const runWorkflow = async (socket: DawSocket, workflow: Workflow) => {
    if (workflowRunningRef.current) {
      const message = "A workflow is still running. Retry when it completes.";
      setError(message);
      addActivity(message, "error");
      return;
    }
    if (pendingBatchRef.current.length || intentByIdRef.current.size || pendingSnapshotRef.current) {
      const message = "Another Ableton action is still running. Retry the workflow after it completes.";
      setError(message);
      addActivity(message, "error");
      return;
    }
    workflowRunningRef.current = true;
    addActivity(`Workflow fired: ${workflow.trigger}`, "sent");
    try {
      for (const action of workflow.actions) {
        if (action.type !== "midi") continue;
        if (!action.port.trim()) throw new Error("Choose an output port for each MIDI action.");
        const router = midiRouterRef.current;
        if (!router) throw new Error("Enable MIDI before running MIDI workflow actions.");
        router.connectOutput(action.port);
        if (!Number.isInteger(action.channel) || action.channel < 1 || action.channel > 16 ||
            !Number.isInteger(action.data) || action.data < 0 || action.data > 127 ||
            !Number.isInteger(action.value) || action.value < 0 || action.value > 127) {
          throw new Error("MIDI channel must be 1–16 and data and value must be 0–127.");
        }
      }
      if (workflow.actions.some((action) => action.type === "text") && !sessionStateRef.current) {
        if (snapshotFailedRef.current) throw new Error("Unable to synchronize Ableton session state.");
        await waitForWorkflowState(socket);
        if (!socket.isOpen() || !sessionStateRef.current) {
          throw new Error("Ableton connection lost during workflow execution.");
        }
      }
      for (const action of workflow.actions) {
        if (action.type === "text") {
          const result = parseTextAction(socket, action.text);
          if (!result) {
            setError((current) => `Workflow "${workflow.trigger}" stopped: ${current ?? "Text action could not be interpreted."} Earlier actions may have completed.`);
            addActivity(`Workflow stopped: ${workflow.trigger}`, "error");
            return;
          }
          for (const intent of result.intents) {
            await runWorkflowIntent(socket, intent);
            if (!socket.isOpen() || !sessionStateRef.current) {
              throw new Error("Ableton connection lost during workflow execution.");
            }
          }
          continue;
        }
        const router = midiRouterRef.current;
        if (!router) throw new Error("Enable MIDI before running MIDI workflow actions.");
        const statuses = { note_on: 0x90, note_off: 0x80, control_change: 0xb0, program_change: 0xc0 };
        const status = statuses[action.message] + action.channel - 1;
        router.connectOutput(action.port);
        router.send(action.message === "program_change"
          ? [status, action.data] : [status, action.data, action.value]);
        addActivity(`Sent MIDI to ${action.port}`, "midi");
      }
      addActivity(`Workflow completed: ${workflow.trigger}`, "received");
    } catch (cause) {
      const message = `Workflow "${workflow.trigger}" stopped: ${cause instanceof Error ? cause.message : "Unknown error"}. Earlier actions may have completed.`;
      setError(message);
      addActivity(message, "error");
    } finally {
      workflowRunningRef.current = false;
    }
  };

  const handleTranscript = async (input: RecognitionInput) => {
    let transcript = input.segments.map((segment) => segment.transcript.trim()).filter(Boolean).join(" ");
    if (!transcript) return;
    if (workflowRunningRef.current) {
      const message = "A workflow is still running. Retry when it completes.";
      setError(message);
      addActivity(message, "error");
      return;
    }
    setError(null);
    setFinalTranscript(transcript);
    setPartialTranscript("");
    setVoiceStatus("processing");
    const directWorkflow = workflows.find((item) =>
      item.enabled && normalizeTrigger(item.trigger) === normalizeTrigger(transcript));
    const midiOnly = directWorkflow && directWorkflow.actions.length > 0 &&
      directWorkflow.actions.every((action) => action.type === "midi");
    const connected = midiOnly ? true : await ensureDawConnected();
    const socket = dawSocketRef.current;
    if (!connected || !socket) {
      const message = "Ableton Live is disconnected. Connect and retry the command.";
      setError(message);
      addActivity(message, "error");
      setVoiceStatus("error");
      return;
    }
    if (workflowRunningRef.current) {
      const message = "A workflow is still running. Retry when it completes.";
      setError(message);
      addActivity(message, "error");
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
    const workflow = directWorkflow ?? workflows.find((item) => item.enabled && normalizeTrigger(item.trigger) === normalized);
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
        ? new WhisperRecognitionService({ model: whisperModel, getLastIntent: () => lastIntentRef.current, continuousListening })
        : new RecognitionService({ lang: webSpeechLanguage ?? "en-US", continuousListening });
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
        if (continuousListening && recognitionRef.current) {
          void recognitionRef.current.start().catch(() => {});
          setVoiceStatus("recording");
          setIsRecording(true);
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
  }, [hydrated, recognitionEngine, webSpeechLanguage, whisperModel, continuousListening]);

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

  const handleRecognitionEngineChange = (selectedEngine: string) => {
    setError(null);
    setIsRecording(false);
    setPartialTranscript("");
    setVoiceStatus(wakeEnabled ? "wake" : "idle");
    if (selectedEngine === "web-speech" || selectedEngine === "whisper") {
      setRecognitionEngine(selectedEngine);
      setRecognitionStatus(selectedEngine === "whisper" ? "loading" : "ready");
    }
  };

  const handleWhisperModelChange = (value: string) => {
    const selectedModel = WHISPER_MODELS.find((model) => model.id === value);
    if (selectedModel) {
      setError(null);
      setIsRecording(false);
      setPartialTranscript("");
      setVoiceStatus(wakeEnabled ? "wake" : "idle");
      setRecognitionStatus("loading");
      setWhisperModel(selectedModel.id);
    }
  };

  const handleWakeEnabledChange = (enabled: boolean) => {
    setWakeEnabled(enabled);
    if (!enabled && !capturePendingRef.current && !processingSpeechRef.current) setVoiceStatus("idle");
  };

  const handleAutoListenChange = (enabled: boolean) => {
    setAutoListen(enabled);
    if (enabled) setWakeEnabled(true);
  };

  const handleTypedCommandSubmit = () => {
    const command = typedCommand;
    setTypedCommand("");
    void handleTranscript({ provider: "typed", segments: [{ transcript: command }] });
  };

  const handleLearnMidi = () => {
    learningMidiRef.current = !learningMidi;
    setLearningMidi(learningMidiRef.current);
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
    <AppLayout
      header={
        <AppHeader
          connectionStatus={connectionStatus}
          sessionState={sessionState}
          engineUrl={engineUrl}
          autoConnect={autoConnect}
          onEngineUrlChange={setEngineUrl}
          onConnect={handleManualConnect}
          onDisconnect={handleManualDisconnect}
          onAutoConnectChange={setAutoConnect}
        />
      }
      voicePanel={
        <VoiceControlPanel
          wakePhrase={wakePhrase}
          language={language}
          recognitionEngine={recognitionEngine}
          whisperModel={whisperModel}
          recognitionStatusLabel={recognitionStatusLabel}
          voiceStatus={voiceStatus}
          voiceStatusLabel={voiceStatusLabel}
          isRecording={isRecording}
          speakDisabled={!hydrated || (!isRecording && (!recognitionInitialized || recognitionStatus !== "ready" || voiceStatus === "processing"))}
          wakeEnabled={wakeEnabled}
          autoListen={autoListen}
          continuousListening={continuousListening}
          feedbackLevel={feedbackLevel}
          feedbackDelivery={feedbackDelivery}
          speechOutputSupported={speechOutputSupported}
          partialTranscript={partialTranscript}
          finalTranscript={finalTranscript}
          typedCommand={typedCommand}
          onWakePhraseChange={setWakePhrase}
          onLanguageChange={setLanguage}
          onRecognitionEngineChange={handleRecognitionEngineChange}
          onWhisperModelChange={handleWhisperModelChange}
          onSpeak={isRecording ? stopSpeaking : () => startSpeaking()}
          onWakeEnabledChange={handleWakeEnabledChange}
          onAutoListenChange={handleAutoListenChange}
          onContinuousListeningChange={setContinuousListening}
          onFeedbackLevelChange={setFeedbackLevel}
          onFeedbackDeliveryChange={setFeedbackDelivery}
          onTypedCommandChange={setTypedCommand}
          onTypedCommandSubmit={handleTypedCommandSubmit}
        />
      }
      midiPanel={
        <MidiInputPanel
          midiReady={midiReady}
          midiInputs={midiInputs}
          midiOutputs={midiOutputs}
          selectedMidiInput={selectedMidiInput}
          midiNote={midiNote}
          learningMidi={learningMidi}
          onSelectInput={setSelectedMidiInput}
          onLearnKey={handleLearnMidi}
          onEnableMidi={() => void enableMidi()}
        />
      }
      error={error}
      workflowBuilder={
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
      }
      activityFeed={<ActivityFeed activity={activity} />}
      feedbackRegion={<div ref={feedbackRegionRef} className="visually-hidden" role="status" aria-live="polite" aria-atomic="true" />}
    />
  );
}
