"use client";

import { useEffect, useRef, useState } from "react";
import { parseTextToIntents } from "mantra-engine";
import type { Intent, TargetRef } from "musical-intent-protocol";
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
type VoiceStatus = "idle" | "wake" | "recording" | "processing" | "error";
type WakePhrase = "bumblebee" | "computer" | "jarvis";
type ActivityItem = { id: string; label: string; time: string; kind: "sent" | "received" | "error" | "midi" };

const WAKE_PHRASES: WakePhrase[] = ["bumblebee", "computer", "jarvis"];
const PREFERENCES_STORAGE_KEY = "mantra-fe-preferences";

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

type TargetBinding = { session: string; track: string; device?: string };
type PendingCreation = { intent: Intent; session: string; existingIds: Set<string>; name?: string };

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

const intentTarget = (intent: Intent): TargetRef | undefined =>
  "target" in intent.intent ? intent.intent.target : undefined;

const validBinding = (binding: TargetBinding, state: DawSessionState): boolean => {
  if (state.session_id !== binding.session || !state.entities) return false;
  const track = state.entities.find((entity) => entity.type === "track" && entity.id === binding.track);
  if (!track || state.entities.filter((entity) => entity.type === "track" &&
    entity.name.trim().toLowerCase() === track.name.trim().toLowerCase()).length !== 1) return false;
  if (track.kind !== "return" && track.kind !== "master" && !state.visible_track_ids.includes(track.id)) return false;
  if (!binding.device) return true;
  const device = state.entities.find((entity) => entity.type === "device" && entity.id === binding.device);
  if (!device) return false;
  let parent = device.parent_id;
  const visited = new Set<string>();
  while (parent !== track.id && parent !== state.session_id) {
    if (visited.has(parent)) return false;
    visited.add(parent);
    const ancestor = state.entities.find((entity) => entity.id === parent);
    if (!ancestor) return false;
    parent = ancestor.parent_id;
  }
  return parent === track.id && state.entities.filter((entity) => entity.type === "device" &&
    entity.parent_id === device.parent_id && entity.name === device.name).length === 1;
};

const bindTarget = (intent: Intent, state: DawSessionState): TargetBinding | null => {
  const target = intentTarget(intent);
  if (!target || !state.session_id || !state.entities) return null;
  const tracks = state.entities.filter((entity) => entity.type === "track");
  const visible = state.visible_track_ids.flatMap((id) => {
    const track = tracks.find((entity) => entity.id === id);
    return track ? [track] : [];
  });
  const pool = [...visible, ...tracks.filter((entity) => entity.kind === "return")];
  const master = tracks.find((entity) => entity.kind === "master");
  const findMatches = (query: string, candidates: typeof tracks, partial = false) => {
    const raw = query.trim().toLowerCase();
    const variants = [raw, raw.replace(/_/g, " ")];
    return candidates.filter((entity) => variants.some((value) => partial
      ? entity.name.trim().toLowerCase().includes(value)
      : entity.name.trim().toLowerCase() === value));
  };
  const name = target.track_name;
  const exact = name ? findMatches(name, [...pool, ...(master ? [master] : [])]) : [];
  if (exact.length > 1) return null;
  let track: (typeof tracks)[number] | undefined = exact[0];
  if (!track && name && /^\d+$/.test(name.trim())) track = pool[Number(name) - 1];
  if (!track && name && !/^\d+$/.test(name.trim())) {
    const partial = findMatches(name, pool, true);
    if (partial.length > 1) return null;
    track = partial[0];
  }
  if (!track) {
    const role = target.role ?? target.role_category ?? target.role_detail;
    if (role === "master") track = master;
    else if (role) {
      const exactRole = findMatches(role, pool);
      if (exactRole.length > 1) return null;
      const partialRole = exactRole.length ? exactRole : findMatches(role, pool, true);
      if (partialRole.length > 1) return null;
      track = partialRole[0];
    }
  }
  if (!track) return null;
  const deviceName = "device_name" in target && typeof target.device_name === "string"
    ? target.device_name
    : intent.domain === "structure" && "device_name" in intent.intent ? intent.intent.device_name : undefined;
  const devices = deviceName
    ? state.entities.filter((entity) => entity.type === "device" && entity.name === deviceName && entity.parent_id === track.id)
    : [];
  if (deviceName && devices.length !== 1) return null;
  const binding = { session: state.session_id, track: track.id, device: devices[0]?.id };
  return validBinding(binding, state) ? binding : null;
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
  const [modelProgress, setModelProgress] = useState(0);
  const [recognitionDevice, setRecognitionDevice] = useState("");
  const [wakeEnabled, setWakeEnabled] = useState(false);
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

  const dawSocketRef = useRef<DawSocket | null>(null);
  const lastIntentRef = useRef<Intent | undefined>(undefined);
  const targetBindingRef = useRef<TargetBinding | null>(null);
  const pendingCreationRef = useRef<PendingCreation | null>(null);
  const invalidTargetRef = useRef(false);
  const invalidDeviceRef = useRef(false);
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
  const startSpeakingRef = useRef<() => void>(() => undefined);
  const processTranscriptRef = useRef<(text: string) => Promise<void>>(async () => undefined);
  const ttsRef = useRef<TtsService | null>(null);
  const speakResponsesRef = useRef(speakResponses);
  const intentByIdRef = useRef<Map<string, Intent>>(new Map());
  const pendingBatchRef = useRef<Intent[]>([]);
  wakeEnabledRef.current = wakeEnabled;
  speakResponsesRef.current = speakResponses;

  const addActivity = (label: string, kind: ActivityItem["kind"]) => {
    setActivity((items) => [makeActivity(label, kind), ...items].slice(0, 8));
  };

  const invalidateSession = () => {
    sessionStateRef.current = null;
    snapshotFailedRef.current = false;
    if (targetBindingRef.current || (lastIntentRef.current && intentTarget(lastIntentRef.current))) {
      invalidTargetRef.current = true;
    }
    if (targetBindingRef.current?.device) invalidDeviceRef.current = true;
    lastIntentRef.current = undefined;
    targetBindingRef.current = null;
    pendingCreationRef.current = null;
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
      speakResponses
    }));
  }, [engineUrl, hydrated, language, midiNote, recognitionEngine, speakResponses, wakePhrase, whisperModel, workflows]);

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
        message.ids.forEach((id, index) => {
          const intent = pendingBatchRef.current[index];
          if (intent) intentByIdRef.current.set(id, intent);
        });
        pendingBatchRef.current = [];
      } else if (message.type === "result") {
        const intent = intentByIdRef.current.get(message.id);
        const pending = pendingCreationRef.current;
        if (pending && intent === pending.intent) {
          const details = message.details;
          if (message.status === "ok" && details && typeof details === "object" &&
            "track_name" in details && typeof details.track_name === "string") {
            pending.name = details.track_name;
          } else {
            pendingCreationRef.current = null;
          }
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
        const label = `${message.code}: ${message.message}`;
        setError(label);
        addActivity(label, "error");
      } else if (message.type === "state") {
        const binding = targetBindingRef.current;
        const state = isSessionState(message.state) ? message.state : null;
        if (!state) {
          if (binding || (lastIntentRef.current && intentTarget(lastIntentRef.current))) {
            invalidTargetRef.current = true;
          }
          lastIntentRef.current = undefined;
          if (binding?.device) invalidDeviceRef.current = true;
          targetBindingRef.current = null;
          pendingCreationRef.current = null;
        } else if (binding && !validBinding(binding, state)) {
          const track = { session: binding.session, track: binding.track };
          if (binding.device && validBinding(track, state)) {
            invalidDeviceRef.current = true;
            targetBindingRef.current = track;
          } else {
            invalidTargetRef.current = true;
            if (binding.device) invalidDeviceRef.current = true;
            lastIntentRef.current = undefined;
            targetBindingRef.current = null;
          }
        }
        const pending = pendingCreationRef.current;
        if (state && pending?.name) {
          const created = state.session_id === pending.session
            ? state.entities?.filter((entity) => entity.type === "track" && entity.name === pending.name &&
              !pending.existingIds.has(entity.id))
            : [];
          if (created?.length === 1) {
            const candidate = { session: pending.session, track: created[0].id };
            if (validBinding(candidate, state)) {
              targetBindingRef.current = candidate;
              invalidTargetRef.current = false;
              lastIntentRef.current = pending.intent;
            }
          }
          pendingCreationRef.current = null;
        }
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
  }, [engineUrl]);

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
        if (dawSocketRef.current !== socket) return false;
        setConnectionStatus(sessionStateRef.current ? "connected" : "connecting");
        setError(null);
        return true;
      })
      .catch((cause: unknown) => {
        if (dawSocketRef.current !== socket) return false;
        const message = cause instanceof Error ? cause.message : "Unable to connect to Ableton";
        setConnectionStatus("error");
        setError(message);
        addActivity(message, "error");
        return false;
      })
      .finally(() => {
        if (dawSocketRef.current === socket) connectPromiseRef.current = null;
      });
    connectPromiseRef.current = pending;
    return pending;
  };

  const runTextAction = (socket: DawSocket, text: string) => {
    if (!text.trim()) return false;
    if (!socket.isOpen() || !sessionStateRef.current) {
      const message = snapshotFailedRef.current
        ? "Unable to synchronize Ableton session state."
        : "Waiting for a fresh Ableton session snapshot. Please retry the command.";
      setError(message);
      addActivity(message, "error");
      return false;
    }
    try {
      const binding = targetBindingRef.current;
      const boundTrack = binding && sessionStateRef.current.entities?.find((entity) => entity.id === binding.track);
      const boundDevice = binding?.device && sessionStateRef.current.entities?.find((entity) => entity.id === binding.device);
      const previousIntent: Intent | undefined = invalidTargetRef.current ? undefined : boundTrack
        ? { domain: "structure", intent: { action: "mute", target: { track_name: boundTrack.name } } }
        : lastIntentRef.current;
      const result = parseTextToIntents(text, {
        tracks: invalidTargetRef.current || invalidDeviceRef.current
          ? sessionStateRef.current.tracks.map((track) => ({ ...track, devices: [] }))
          : sessionStateRef.current.tracks,
        scenes: sessionStateRef.current?.scenes,
        selectedTrack: invalidTargetRef.current ? null : boundDevice && boundTrack ? boundTrack.name : sessionStateRef.current.selected_track,
        selectedDevice: invalidTargetRef.current || invalidDeviceRef.current
          ? null : boundDevice ? boundDevice.name : sessionStateRef.current.selected_device,
        previousIntent
      });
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
      socket.send({ type: "intent", payload: result.intents, source: "ui" });
      pendingCreationRef.current = null;
      lastIntentRef.current = result.intents[result.intents.length - 1];
      if (lastIntentRef.current.domain === "structure" &&
        ["create_track", "duplicate_track", "remove_track"].includes(lastIntentRef.current.intent.action)) {
        if (lastIntentRef.current.intent.action === "create_track" && sessionStateRef.current.session_id) {
          pendingCreationRef.current = {
            intent: lastIntentRef.current,
            session: sessionStateRef.current.session_id,
            existingIds: new Set(sessionStateRef.current.entities?.map((entity) => entity.id))
          };
        }
        targetBindingRef.current = null;
        lastIntentRef.current = undefined;
        invalidTargetRef.current = true;
      } else if (intentTarget(lastIntentRef.current)) {
        targetBindingRef.current = bindTarget(lastIntentRef.current, sessionStateRef.current);
        invalidTargetRef.current = !targetBindingRef.current;
        if (targetBindingRef.current?.device) invalidDeviceRef.current = false;
      }
      pendingBatchRef.current = result.intents;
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

  const handleTranscript = async (text: string) => {
    const transcript = text.trim();
    if (!transcript) return;
    setError(null);
    setFinalTranscript(transcript);
    setPartialTranscript("");
    setVoiceStatus("processing");
    const connected = await ensureDawConnected();
    const socket = dawSocketRef.current;
    if (!connected || !socket) {
      setVoiceStatus("error");
      return;
    }

    const normalized = normalizeTrigger(transcript);
    const workflow = workflows.find((item) => item.enabled && normalizeTrigger(item.trigger) === normalized);
    if (workflow) {
      await runWorkflow(socket, workflow);
    } else {
      runTextAction(socket, transcript);
    }
    setVoiceStatus(wakeEnabled ? "wake" : "idle");
  };
  processTranscriptRef.current = handleTranscript;

  const startSpeaking = () => {
    if (capturePendingRef.current || processingSpeechRef.current) return;
    const recognition = recognitionRef.current;
    if (!recognition) {
      setError("Speech recognition is not available in this browser.");
      setVoiceStatus("error");
      return;
    }
    if (recognitionStatus !== "ready") return;
    capturePendingRef.current = true;
    wakeRef.current?.stop();
    setError(null);
    setVoiceStatus("recording");
    setIsRecording(true);
    void recognition.start().catch((cause: unknown) => {
      capturePendingRef.current = false;
      const message = cause instanceof Error ? cause.message : "Could not start speech recognition";
      setError(message);
      setVoiceStatus("error");
      setIsRecording(false);
    });
  };
  startSpeakingRef.current = startSpeaking;

  const stopSpeaking = () => {
    recognitionRef.current?.stop();
    setIsRecording(false);
  };

  useEffect(() => {
    if (!hydrated) return;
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
      return;
    }

    const onPartial = (text: string) => setPartialTranscript(text);
    const onFinal = (text: string) => {
      if (processingSpeechRef.current) return;
      capturePendingRef.current = false;
      processingSpeechRef.current = true;
      setIsRecording(false);
      void processTranscriptRef.current(text).finally(() => {
        processingSpeechRef.current = false;
        if (wakeEnabledRef.current) {
          wakeRef.current?.start();
          setVoiceStatus("wake");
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
    };
    const onRecognitionStatus = (status: { state: RecognitionState; progress?: number; device?: string }) => {
      setRecognitionStatus(status.state);
      if (status.state === "ready" && capturePendingRef.current) {
        capturePendingRef.current = false;
        setIsRecording(false);
        if (wakeEnabledRef.current) {
          wakeRef.current?.start();
          setVoiceStatus("wake");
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
    void recognition.initialize().catch((cause: unknown) => {
      if (cancelled) return;
      const message = cause instanceof Error ? cause.message : "Could not initialize speech recognition";
      setError(message);
      setRecognitionStatus("error");
      setVoiceStatus("error");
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

    const wake = new WakeWordDetector({ hotword: wakePhrase });
    const onWake = () => startSpeakingRef.current();
    const onWakeError = (cause: Error) => setError(cause.message);
    wake.on("wake", onWake);
    wake.on("error", onWakeError);
    wakeRef.current = wake;
    if (!capturePendingRef.current && !processingSpeechRef.current) {
      wake.start();
      setVoiceStatus("wake");
    }

    return () => {
      wake.off("wake", onWake);
      wake.off("error", onWakeError);
      wake.stop();
      if (wakeRef.current === wake) wakeRef.current = null;
    };
  }, [wakeEnabled, wakePhrase]);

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

  const voiceStatusLabel = voiceStatus === "wake"
    ? `Wake word: ${wakePhrase}`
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
              onClick={isRecording ? stopSpeaking : startSpeaking}
              disabled={!hydrated || (!isRecording && (recognitionStatus !== "ready" || voiceStatus === "processing"))}
            >
              <span className="speak-button-core" aria-hidden="true">{isRecording ? "■" : "●"}</span>
              <span>{isRecording ? "Stop capture" : "Press to speak"}</span>
            </button>
            <p className="voice-status" role="status">{voiceStatusLabel}</p>
            <label className="toggle-label wake-toggle">
              <input type="checkbox" checked={wakeEnabled} onChange={(event) => setWakeEnabled(event.target.checked)} />
              <span>Listen for wake word</span>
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
                void handleTranscript(command);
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
