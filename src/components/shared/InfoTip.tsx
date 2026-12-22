"use client";

import { useState } from "react";

type Props = { id: string; label: string; text: string; onClick?: () => void };

/**
 * Opens on hover, focus or tap, and closes on blur, mouse leave or Escape. The bubble is always rendered, with
 * `hidden` when closed, so the control it describes keeps its `aria-describedby` link while the tip is hidden.
 * An optional `onClick` runs when the trigger is pressed, for triggers that also perform an action.
 */
export default function InfoTip({ id, label, text, onClick }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <span className="info-tip" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="info-tip-trigger"
        aria-label={`More about ${label}`}
        aria-describedby={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => {
          setOpen(true);
          onClick?.();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        ?
      </button>
      <span role="tooltip" id={id} className="info-tip-bubble" hidden={!open}>{text}</span>
    </span>
  );
}
