"use client";

import { useEffect, useState } from "react";
import { markTourSeen, shouldShowTour } from "@/domains/tour/tourState";

const STEPS = [
  {
    title: "Connect to Live",
    body: "Start the Mantra Remote Script in Ableton Live, then press Connect in the header."
  },
  {
    title: "Give a command",
    body: "Use Speak, the wake word, or the typed command box in the voice panel."
  },
  {
    title: "Build the workflow",
    body: "Recognised commands appear as steps in the workflow builder."
  },
  {
    title: "Learn each setting",
    body: "Press the ? buttons next to settings for more detail on what they do."
  }
];

/** Non-modal, dismissible first-visit tour. It is shown until dismissed or finished, then stays hidden. */
export default function FirstVisitTour() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    setOpen(shouldShowTour());
  }, []);

  if (!open) return null;

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;

  function close() {
    markTourSeen();
    setOpen(false);
  }

  return (
    <section
      className="app-tour"
      aria-labelledby="app-tour-title"
      aria-describedby="app-tour-body"
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
    >
      <div className="app-tour-header">
        <span className="app-tour-count">Step {step + 1} of {STEPS.length}</span>
        <button type="button" className="button button-subtle" onClick={close}>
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
          <button type="button" className="button button-primary" onClick={close}>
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
