"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MantraEngine } from "mantra-engine";
import ActivityFeed from "@/components/activity/ActivityFeed";
import MidiInputPanel from "@/components/midi/MidiInputPanel";
import VoiceControlPanel from "@/components/voice/VoiceControlPanel";
import WorkflowBuilder from "@/components/workflows/WorkflowBuilder";
import { processTranscript } from "@/domains/commands/processTranscript";
import { WorkflowRunner } from "@/domains/workflows/WorkflowRunner";
import { parseScannedEndpoint, type Endpoint } from "@/domains/websocket/Endpoint";
import type { PhoneSetupDetails } from "@/domains/websocket/MessageTypes";
import { useAnnouncements, useFeedback } from "@/hooks/useFeedback";
import { useLiveSession } from "@/hooks/useLiveSession";
import { useMidi } from "@/hooks/useMidi";
import { usePreferences } from "@/hooks/usePreferences";
import { useReport } from "@/hooks/useReport";
import { useVoice } from "@/hooks/useVoice";
import { useWorkflows } from "@/hooks/useWorkflows";
import AppHeader from "./AppHeader";
import AppLayout from "./AppLayout";
import PhoneSetupPanel from "./PhoneSetupPanel";

/** Composes the application: each hook owns one concern and AppController only wires them together. */
export default function AppController() {
  const [engine] = useState(() => new MantraEngine());
  const [pairingCode, setPairingCode] = useState("");
  const [scannedEndpoint, setScannedEndpoint] = useState<Endpoint>();
  const [phoneSetup, setPhoneSetup] = useState<PhoneSetupDetails | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phonePairing, setPhonePairing] = useState<{ code: string } | null>(null);
  const { preferences, hydrated, update } = usePreferences();
  const { report, errorState, error, activity } = useReport();
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (!params.has("lan_host") && !params.has("lan_port")) return;
    const scanned = parseScannedEndpoint(window.location.hash);
    if (scanned) setScannedEndpoint(scanned);
    else report.error("The scanned LAN address is invalid.");
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [report]);
  useEffect(() => {
    if (!phonePairing) return;
    const timer = setTimeout(() => setPhonePairing(null), 30_000);
    return () => clearTimeout(timer);
  }, [phonePairing]);
  const workflows = useWorkflows();
  const voiceFeedbackRef = useRef<{ pause: () => Promise<void>; resume: () => void } | null>(null);
  const pauseRecognition = useCallback(() => voiceFeedbackRef.current?.pause() ?? Promise.resolve(), []);
  const resumeRecognition = useCallback(() => voiceFeedbackRef.current?.resume(), []);
  const feedback = useFeedback(preferences.feedbackLevel, preferences.feedbackDelivery, pauseRecognition, resumeRecognition);
  const live = useLiveSession({
    pairingCode,
    endpoint: preferences.endpoint,
    enabled: hydrated,
    engine,
    report,
    onFeedback: feedback.emit
  });
  useAnnouncements(feedback.emit, errorState, live.status);

  // MIDI triggers capture, and capture is started by the voice pipeline, which in turn depends on MIDI
  // output for workflows; the ref breaks that cycle.
  const startSpeakingRef = useRef<() => void>(() => undefined);
  const midi = useMidi({
    report,
    triggerNote: preferences.midiNote,
    onTriggerNoteChange: (midiNote) => update({ midiNote }),
    onTrigger: () => startSpeakingRef.current()
  });

  const [runner] = useState(() => new WorkflowRunner(() => midi.getOutput(), report));

  const voice = useVoice({
    enabled: hydrated,
    preferences,
    update,
    report,
    getLastIntent: () => live.getSession()?.lastIntent,
    processInput: (input, lifecycle) => processTranscript(input, {
      getSession: live.getSession,
      engine,
      runner,
      getWorkflows: workflows.getWorkflows,
      report
    }, lifecycle)
  });
  startSpeakingRef.current = () => voice.startSpeaking();
  voiceFeedbackRef.current = { pause: voice.pauseForFeedback, resume: voice.resumeAfterFeedback };

  return (
    <AppLayout
      header={
        <AppHeader
          key={JSON.stringify([preferences.endpoint, scannedEndpoint])}
          connectionStatus={live.status}
          sessionState={live.sessionState}
          pairingCode={pairingCode}
          endpoint={preferences.endpoint}
          scannedEndpoint={scannedEndpoint}
          onEndpointChange={(endpoint) => { setScannedEndpoint(undefined); update({ endpoint }); }}
          onPairingCodeChange={setPairingCode}
          onForgetDevice={() => {
            void live.forgetDevice()?.then(() =>
              report.activity("This browser no longer remembers the Ableton device key", "received")
            ).catch((cause: unknown) =>
              report.fail(cause instanceof Error ? cause.message : "Unable to forget this device")
            );
          }}
          onConnect={() => void live.connect()}
          onDisconnect={live.disconnect}
        />
      }
      voicePanel={
        <VoiceControlPanel
          wakePhrase={preferences.wakePhrase}
          language={preferences.language}
          recognitionEngine={preferences.recognitionEngine}
          whisperModel={preferences.whisperModel}
          recognitionStatusLabel={voice.recognitionStatusLabel}
          voiceStatus={voice.voiceStatus}
          voiceStatusLabel={voice.voiceStatusLabel}
          isRecording={voice.isRecording}
          speakDisabled={voice.speakDisabled}
          wakeEnabled={voice.wakeEnabled}
          autoListen={preferences.autoListen}
          continuousListening={preferences.continuousListening}
          feedbackLevel={preferences.feedbackLevel}
          feedbackDelivery={preferences.feedbackDelivery}
          speechOutputSupported={feedback.speechOutputSupported}
          partialTranscript={voice.partialTranscript}
          finalTranscript={voice.finalTranscript}
          typedCommand={voice.typedCommand}
          onWakePhraseChange={(wakePhrase) => update({ wakePhrase })}
          onLanguageChange={(language) => update({ language })}
          onRecognitionEngineChange={voice.changeRecognitionEngine}
          onWhisperModelChange={voice.changeWhisperModel}
          onSpeak={voice.toggleSpeaking}
          onWakeEnabledChange={voice.changeWakeEnabled}
          onAutoListenChange={voice.changeAutoListen}
          onContinuousListeningChange={(continuousListening) => update({ continuousListening })}
          onFeedbackLevelChange={(feedbackLevel) => update({ feedbackLevel })}
          onFeedbackDeliveryChange={(feedbackDelivery) => update({ feedbackDelivery })}
          onTypedCommandChange={voice.setTypedCommand}
          onTypedCommandSubmit={voice.submitTypedCommand}
        />
      }
      midiPanel={<>
        <MidiInputPanel
          midiReady={midi.ready}
          midiSupported={midi.supported}
          midiInputs={midi.inputs}
          midiOutputs={midi.outputs}
          selectedMidiInput={midi.selectedInput}
          midiNote={preferences.midiNote}
          learningMidi={midi.learning}
          onSelectInput={midi.setSelectedInput}
          onLearnKey={midi.toggleLearning}
          onEnableMidi={() => void midi.enable()}
        />
        {preferences.endpoint.mode === "local" && <PhoneSetupPanel
          connected={live.status === "connected"}
          busy={phoneBusy}
          setup={phoneSetup}
          pairingCode={phonePairing?.code ?? null}
          onSetup={() => {
            const pending = live.setupPhone();
            if (!pending) { report.fail("Connect to Ableton Live on this computer first"); return; }
            setPhoneBusy(true);
            setPhonePairing(null);
            void pending.then(setPhoneSetup).catch((cause: unknown) =>
              report.fail(cause instanceof Error ? cause.message : "Phone setup failed")
            ).finally(() => setPhoneBusy(false));
          }}
          onPair={() => {
            const pending = live.startPhonePairing();
            if (!pending) { report.fail("Connect to Ableton Live on this computer first"); return; }
            setPhoneBusy(true);
            void pending.then((code) => setPhonePairing({ code })).catch((cause: unknown) =>
              report.fail(cause instanceof Error ? cause.message : "Unable to start phone pairing")
            ).finally(() => setPhoneBusy(false));
          }}
        />}
      </>}
      error={error}
      workflowBuilder={
        <WorkflowBuilder
          workflows={workflows.workflows}
          selectedWorkflowId={workflows.selectedWorkflowId}
          midiOutputs={midi.outputs}
          onCreate={workflows.create}
          onSelect={workflows.select}
          onUpdateWorkflow={workflows.update}
          onDeleteWorkflow={workflows.remove}
          onAddAction={workflows.addAction}
          onUpdateAction={workflows.updateAction}
          onDeleteAction={workflows.deleteAction}
          onDuplicateAction={workflows.duplicateAction}
          onMoveAction={workflows.moveAction}
        />
      }
      activityFeed={<ActivityFeed activity={activity} />}
      feedbackRegion={<div ref={feedback.regionRef} className="visually-hidden" role="status" aria-live="polite" aria-atomic="true" />}
    />
  );
}
