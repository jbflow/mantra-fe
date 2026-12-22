"use client";

import { useEffect, useRef, useState } from "react";
import { PAIRING_CODE_PATTERN } from "@/domains/websocket";
import type { PairingPrompt } from "@/hooks/useLiveSession";

type Props = {
  pairing: PairingPrompt | null;
  onSubmit: (code: string) => void;
  onRetry: () => void;
  onCancel: () => void;
};

/** Modal prompt for the six-digit code Ableton Live shows before this browser is remembered. */
export default function PairingDialog({ pairing, onSubmit, onRetry, onCancel }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [code, setCode] = useState("");

  const open = pairing !== null;
  const failed = pairing?.error !== undefined;
  const submitting = pairing?.submitting === true && !failed;
  const minutes = pairing ? Math.ceil(pairing.expiresIn / 60) : 0;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // The Pair button and code field are unmounted while submitting or after a failure, which would drop focus.
  useEffect(() => {
    if (submitting) cancelRef.current?.focus();
    else if (failed) retryRef.current?.focus();
  }, [submitting, failed]);

  return (
    <dialog
      ref={dialogRef}
      className="pairing-dialog"
      aria-labelledby="pairing-title"
      aria-describedby="pairing-description"
      onCancel={() => onCancel()}
    >
      {pairing && (
        <form
          className="pairing-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!PAIRING_CODE_PATTERN.test(code)) return;
            setCode("");
            onSubmit(code);
          }}
        >
          <h2 id="pairing-title">Pair with Ableton Live</h2>
          {submitting ? (
            <>
              <p id="pairing-description">Checking the code with Ableton Live.</p>
              <div className="pairing-progress" role="status" aria-live="polite">
                <span className="pairing-spinner" aria-hidden="true" />
                <span>Pairing</span>
                <span className="pairing-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
              </div>
            </>
          ) : (
            <p id="pairing-description">
              Enter the six-digit code shown in Ableton Live. It expires in {minutes} minute{minutes === 1 ? "" : "s"}.
            </p>
          )}
          {failed ? (
            <p className="pairing-error" role="alert">{pairing.error}</p>
          ) : submitting ? null : (
            <>
              <label htmlFor="pairing-code">Pairing code</label>
              <input
                id="pairing-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="one-time-code"
                autoFocus
                placeholder="6 digits"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/gu, "").slice(0, 6))}
              />
            </>
          )}
          <div className="pairing-actions">
            {failed ? (
              <button ref={retryRef} className="button button-dark" type="button" onClick={onRetry}>Try again</button>
            ) : submitting ? null : (
              <button className="button button-dark" type="submit" disabled={!PAIRING_CODE_PATTERN.test(code)}>
                Pair
              </button>
            )}
            <button ref={cancelRef} className="button button-secondary" type="button" onClick={onCancel}>Cancel</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
