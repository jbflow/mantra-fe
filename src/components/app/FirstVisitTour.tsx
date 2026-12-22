"use client";

import { useState } from "react";

const STEPS = [
  {
    title: "Welcome to Music Mantra",
    body: "Control Ableton Live with your voice, a MIDI controller, or typed commands. This short tour shows where everything lives."
  },
  {
    title: "Connect to Live",
    body: "If Mantra asks you to install the Remote Script, do that first. Then start it in Ableton Live and press Connect in the header. Forget removes the saved device."
  },
  {
    title: "Pair with Live",
    body: "The first time, Live shows a six-digit pairing code in its status bar. Enter it in Mantra once. After that, this browser remembers Live and reconnects on its own while Live is open."
  },
  {
    title: "Give a command",
    body: "The left panel handles voice. Use Speak, the wake word, or the typed command box. Speech and feedback settings are below."
  },
  {
    title: "Map a MIDI button",
    body: "Pick a MIDI input, then press Learn key and hit a button on your controller. That button now presses Speak. The MIDI map only does this one job."
  },
  {
    title: "Build workflows",
    body: "A workflow runs a sequence from one phrase. Each step is either an Ableton command in plain language, such as set tempo to 120, or a MIDI message sent through Web MIDI. Steps run in order."
  },
  {
    title: "Follow the activity",
    body: "The activity feed shows commands as they are heard, sent, or fail, so you can see exactly what happened."
  },
  {
    title: "Learn each setting",
    body: "Press the ? buttons next to settings for more detail. You can reopen this tour at any time from the ? button in the header."
  }
];

type Props = {
  open: boolean;
  onClose: () => void;
};

/** Non-modal, dismissible tour. The parent decides when it is open, and reopens it from the header. */
export default function FirstVisitTour({ open, onClose }: Props) {
  const [step, setStep] = useState(0);

  if (!open) return null;

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;

  return (
    <section
      className="app-tour"
      aria-labelledby="app-tour-title"
      aria-describedby="app-tour-body"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="app-tour-header">
        <span className="app-tour-count">Step {step + 1} of {STEPS.length}</span>
        <button type="button" className="button button-subtle" onClick={onClose}>
          Skip tour
        </button>
      </div>
      <h2 id="app-tour-title">{current.title}</h2>
      <p id="app-tour-body">{current.body}</p>
      <div className="app-tour-actions">
        <button
          type="button"
          className="button button-subtle"
          onClick={() => setStep((index) => Math.max(0, index - 1))}
          disabled={step === 0}
        >
          Back
        </button>
        {isLast ? (
          <button type="button" className="button button-primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <button type="button" className="button button-primary" onClick={() => setStep((index) => index + 1)}>
            Next
          </button>
        )}
      </div>
    </section>
  );
}
