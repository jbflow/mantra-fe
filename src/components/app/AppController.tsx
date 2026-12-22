"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MantraEngine } from "mantra-engine";
import ActivityFeed from "@/components/activity/ActivityFeed";
import MidiInputPanel from "@/components/midi/MidiInputPanel";
import VoiceControlPanel from "@/components/voice/VoiceControlPanel";
import WorkflowBuilder from "@/components/workflows/WorkflowBuilder";
import { processTranscript } from "@/domains/commands/processTranscript";
import { WorkflowRunner } from "@/domains/workflows/WorkflowRunner";
import { useAnnouncements, useFeedback } from "@/hooks/useFeedback";
import { useLiveSession } from "@/hooks/useLiveSession";
import { useMidi } from "@/hooks/useMidi";
import { usePreferences } from "@/hooks/usePreferences";
import { useReport } from "@/hooks/useReport";
import { useVoice } from "@/hooks/useVoice";
import { useWorkflows } from "@/hooks/useWorkflows";
import AppHeader from "./AppHeader";
import AppLayout from "./AppLayout";
import BrowserNotice from "./BrowserNotice";
import FirstVisitTour from "./FirstVisitTour";
import PhoneInstallNotice from "./PhoneInstallNotice";
import PairingDialog from "./PairingDialog";
import RemoteScriptDialog from "./RemoteScriptDialog";
import { evaluateRemoteScript, isNewerThanRange, type RemoteScriptState } from "@/domains/compatibility/remoteScriptVersion";
import { isPhone, readPhoneSignals } from "@/domains/device/phone";
import { getStorage } from "@/domains/shared/storage";
import { markTourSeen, shouldShowTour } from "@/domains/tour/tourState";

/** Set once a compatible Remote Script has connected in this browser, so the first-visit install popup stops. */
const REMOTE_SCRIPT_VERIFIED_KEY = "mantra.remoteScriptVerified";

/** Composes the application: each hook owns one concern and AppController only wires them together. */
export default function AppController() {
  const [engine] = useState(() => new MantraEngine());
  const { preferences, hydrated, update } = usePreferences();
  const { report, errorState, error, activity } = useReport();
  const workflows = useWorkflows();
  const voiceFeedbackRef = useRef<{ pause: () => Promise<void>; resume: () => void } | null>(null);
  const pauseRecognition = useCallback(() => voiceFeedbackRef.current?.pause() ?? Promise.resolve(), []);
  const resumeRecognition = useCallback(() => voiceFeedbackRef.current?.resume(), []);
  const feedback = useFeedback(preferences.feedbackLevel, preferences.feedbackDelivery, pauseRecognition, resumeRecognition);
  const [phone, setPhone] = useState(false);
  const live = useLiveSession({
    enabled: hydrated,
    engine,
    report,
    onFeedback: feedback.emit,
    phone
  });
  const evaluatedScriptState = evaluateRemoteScript(live.scriptInfo);
  // An older, unreadable or other-protocol script is offered the pinned install, so it is treated as `outdated`.
  // A script newer than the range would need a downgrade, which the installer refuses, so it stays `incompatible`.
  const scriptState: RemoteScriptState = evaluatedScriptState === "incompatible" && !isNewerThanRange(live.scriptInfo)
    ? "outdated"
    : evaluatedScriptState;
  const [scriptDialogOpen, setScriptDialogOpen] = useState(false);
  useEffect(() => {
    setPhone(isPhone(readPhoneSignals()));
  }, []);
  const [tourDue, setTourDue] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  // Set once the first connection attempt has ended, or an install prompt has been decided.
  const [installSettled, setInstallSettled] = useState(false);
  // A phone's install notice cannot be dismissed, so it does not hold the tour back.
  const installDialogBlocking = scriptDialogOpen && !phone;
  useEffect(() => {
    setTourDue(shouldShowTour());
  }, []);
  const closeTour = useCallback(() => {
    markTourSeen();
    setTourDue(false);
    setTourOpen(false);
  }, []);
  useEffect(() => {
    if (tourDue && installSettled && !installDialogBlocking) setTourOpen(true);
  }, [tourDue, installSettled, installDialogBlocking]);
  useAnnouncements(feedback.emit, errorState);

  // The install popup opens in two cases only:
  // - first visit, when the first connection attempt fails and no script has reported in;
  // - the frontend needs a newer script than the one Live is running (`outdated`, which includes older or unreadable scripts).
  // A script newer than the range is not prompted for, because the fix is updating Mantra rather than the script.
  // The first-visit flag is only set once a compatible script connects, so the first-visit prompt returns until it works.
  const firstVisitPromptShown = useRef(false);
  const connectionAttempted = useRef(false);
  useEffect(() => {
    // The session starts as `disconnected` before auto-connect begins, so only a status after an attempt counts.
    if (live.status === "connecting" || live.status === "connected") connectionAttempted.current = true;
    if (!connectionAttempted.current) return;
    if (live.status !== "error" && live.status !== "disconnected") return;
    if (!firstVisitPromptShown.current && !getStorage().getItem(REMOTE_SCRIPT_VERIFIED_KEY) && scriptState === "unknown") {
      firstVisitPromptShown.current = true;
      setScriptDialogOpen(true);
    }
    setInstallSettled(true);
  }, [live.status, scriptState]);
  // An unpaired browser makes no connection on load, so there is no attempt to wait for; decide the first-visit prompt now.
  useEffect(() => {
    if (live.rememberedDevice !== false) return;
    if (!firstVisitPromptShown.current && !getStorage().getItem(REMOTE_SCRIPT_VERIFIED_KEY)) {
      firstVisitPromptShown.current = true;
      setScriptDialogOpen(true);
    }
    setInstallSettled(true);
  }, [live.rememberedDevice]);
  useEffect(() => {
    if (scriptState === "compatible") {
      getStorage().setItem(REMOTE_SCRIPT_VERIFIED_KEY, "true");
      setScriptDialogOpen(false);
      setInstallSettled(true);
    } else if (scriptState === "outdated") {
      setScriptDialogOpen(true);
      setInstallSettled(true);
    }
  }, [scriptState]);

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
          connectionStatus={live.status}
          announceConnection={preferences.feedbackLevel !== "none" && preferences.feedbackDelivery === "aria"}
          sessionState={live.sessionState}
          onForgetDevice={() => {
            void live.forgetDevice()?.then(() =>
              report.activity("Ableton device forgotten", "received")
            ).catch((cause: unknown) =>
              report.fail(cause instanceof Error ? cause.message : "Unable to forget this device")
            );
          }}
          onConnect={() => void live.connect()}
          onDisconnect={live.disconnect}
          onShowTour={() => setTourOpen(true)}
        />
      }
      browserNotice={<BrowserNotice />}
      pairingDialog={
        <PairingDialog
          pairing={live.pairing}
          onSubmit={(code) => void live.submitPairingCode(code)}
          onRetry={() => void live.connect()}
          onCancel={live.disconnect}
        />
      }
      installDialog={phone
        ? scriptDialogOpen && <PhoneInstallNotice address={live.dialHost} onConnect={live.connectToHost} />
        : (
          <RemoteScriptDialog
            open={scriptDialogOpen}
            state={scriptState}
            reportedVersion={live.scriptInfo?.scriptVersion}
            onClose={() => setScriptDialogOpen(false)}
          />
        )}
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
      midiPanel={
        <MidiInputPanel
          midiReady={midi.ready}
          midiInputs={midi.inputs}
          midiOutputs={midi.outputs}
          selectedMidiInput={midi.selectedInput}
          midiNote={preferences.midiNote}
          learningMidi={midi.learning}
          onSelectInput={midi.setSelectedInput}
          onLearnKey={midi.toggleLearning}
          onEnableMidi={() => void midi.enable()}
        />
      }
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
      tour={<FirstVisitTour open={tourOpen} onClose={closeTour} />}
    />
  );
}
