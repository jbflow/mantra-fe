import { useCallback, useEffect, useRef, useState } from "react";
import type { Report } from "@/domains/activity";
import { isNoteOn } from "@/domains/midi/messages";
import { MidiRouter } from "@/domains/midi/MidiRouter";
import { useLatest } from "./useLatest";

type Options = {
  report: Report;
  /** The note that triggers press-to-speak. */
  triggerNote: number;
  onTriggerNoteChange: (note: number) => void;
  onTrigger: () => void;
};

/** WebMIDI access: device lists, the selected input, learning a trigger note, and the router used for output. */
export const useMidi = ({ report, triggerNote, onTriggerNoteChange, onTrigger }: Options) => {
  const routerRef = useRef<MidiRouter | null>(null);
  const [ready, setReady] = useState(false);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [inputs, setInputs] = useState<string[]>([]);
  const [outputs, setOutputs] = useState<string[]>([]);
  const [selectedInput, setSelectedInput] = useState("");
  const [learning, setLearning] = useState(false);
  const learningRef = useRef(false);
  const triggerNoteRef = useLatest(triggerNote);
  const onTriggerRef = useLatest(onTrigger);
  const onNoteChangeRef = useLatest(onTriggerNoteChange);

  useEffect(() => () => routerRef.current?.detachInput(), []);
  useEffect(() => {
    setSupported(typeof navigator.requestMIDIAccess === "function");
  }, []);

  const enable = useCallback(async () => {
    report.clearError();
    try {
      const router = new MidiRouter();
      router.on("message", ({ data, port }) => {
        if (!isNoteOn(data)) return;
        const note = data[1] ?? -1;
        if (learningRef.current) {
          learningRef.current = false;
          triggerNoteRef.current = note;
          onNoteChangeRef.current(note);
          setLearning(false);
          report.activity(`Press-to-speak mapped to MIDI note ${note} from ${port}`, "midi");
        } else if (note === triggerNoteRef.current) {
          onTriggerRef.current();
        }
      });
      await router.init({ sysex: false });
      const ports = router.listPorts();
      routerRef.current = router;
      setInputs(ports.inputs);
      setOutputs(ports.outputs);
      setReady(true);
      setSelectedInput((current) => current || ports.inputs[0] || "");
      const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
      report.activity(`WebMIDI ready: ${plural(ports.inputs.length, "input")}, ${plural(ports.outputs.length, "output")}`, "midi");
    } catch (cause) {
      report.fail(cause instanceof Error ? cause.message : "WebMIDI access was denied");
    }
  }, [report, triggerNoteRef, onTriggerRef, onNoteChangeRef]);

  useEffect(() => {
    if (!selectedInput || !routerRef.current) return;
    try {
      routerRef.current.connectInput(selectedInput);
    } catch (cause) {
      report.error(cause instanceof Error ? cause.message : "Could not connect MIDI input");
    }
  }, [ready, selectedInput, report]);

  const toggleLearning = useCallback(() => {
    learningRef.current = !learningRef.current;
    setLearning(learningRef.current);
  }, []);

  return {
    ready, supported, inputs, outputs, selectedInput, setSelectedInput, learning, toggleLearning, enable,
    getOutput: useCallback(() => routerRef.current, [])
  };
};
