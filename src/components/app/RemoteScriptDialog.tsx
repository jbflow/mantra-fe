"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import manifest from "@/domains/compatibility/compatibility.json";
import type { RemoteScriptState } from "@/domains/compatibility/remoteScriptVersion";
import {
  canPickFolder,
  downloadPackage,
  installRemoteScript,
  pickRemoteScriptsFolder,
  unpackPackage
} from "@/domains/install/remoteScriptInstaller";

type Props = {
  open: boolean;
  state: RemoteScriptState;
  reportedVersion?: string;
  onClose: () => void;
};

type Phase =
  | { kind: "idle" }
  | { kind: "working"; message: string }
  | { kind: "installed" }
  | { kind: "failed"; message: string };

const pkg = manifest.remoteScript.package;

/** The picker capability never changes during a page's lifetime, so there is nothing to subscribe to. */
const subscribeNothing = () => () => undefined;

/** Installs or updates the Mantra Remote Script in Ableton Live's Remote Scripts folder. */
export default function RemoteScriptDialog({ open, state, reportedVersion, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const installRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasBusy = useRef(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Server render has no `window`, so it uses the fallback copy; the client switches to the picker after hydration.
  const pickerAvailable = useSyncExternalStore(subscribeNothing, canPickFolder, () => false);
  const busy = phase.kind === "working";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // The install button is disabled while working and removed once installed, which would drop focus.
  useEffect(() => {
    if (wasBusy.current && !busy) {
      if (phase.kind === "installed") closeRef.current?.focus();
      else (installRef.current ?? closeRef.current)?.focus();
    }
    wasBusy.current = busy;
  }, [phase.kind, busy]);

  const install = () => {
    // The picker must open synchronously from this click, so it is called before any await.
    let folder: Promise<FileSystemDirectoryHandle>;
    try {
      folder = pickRemoteScriptsFolder();
    } catch (cause) {
      setPhase({ kind: "failed", message: cause instanceof Error ? cause.message : "Folder access is unavailable" });
      return;
    }
    setPhase({ kind: "working", message: "Choose the Remote Scripts folder in your Ableton User Library…" });
    void folder
      .then(async (root) => {
        setPhase({ kind: "working", message: `Downloading Remote Script ${pkg.version}…` });
        const files = unpackPackage(await downloadPackage(pkg), pkg);
        setPhase({ kind: "working", message: "Installing…" });
        await installRemoteScript(root, pkg, files);
        setPhase({ kind: "installed" });
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") {
          setPhase({ kind: "idle" });
          return;
        }
        setPhase({ kind: "failed", message: cause instanceof Error ? cause.message : "Installation failed" });
      });
  };

  const close = () => {
    if (!busy) setPhase({ kind: "idle" });
    onClose();
  };

  const headline = state === "outdated"
    ? `Update the Remote Script to ${pkg.version}`
    : state === "incompatible"
      ? "Remote Script version mismatch"
      : `Install the Remote Script ${pkg.version}`;
  const explanation = state === "outdated"
    ? reportedVersion
      ? `Ableton Live is running Mantra Remote Script ${reportedVersion}, which this version of Mantra does not support.`
      : "Ableton Live is running an older Mantra Remote Script that does not report its version."
    : state === "incompatible"
      ? `Ableton Live is running Remote Script ${reportedVersion ?? "of an unknown version"}, which this version of Mantra does not support. Update Mantra to match it.`
      : "Mantra needs its Remote Script in Ableton Live's Remote Scripts folder before it can connect.";

  return (
    <dialog
      ref={dialogRef}
      className="script-install-dialog"
      aria-labelledby="script-install-title"
      aria-describedby="script-install-description"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else close();
      }}
    >
      <div className="script-install-content">
        <h2 id="script-install-title">{headline}</h2>
        <p id="script-install-description">{explanation}</p>

        {phase.kind === "installed" ? (
          <p role="status">Remote Script {pkg.version} is installed.</p>
        ) : pickerAvailable ? (
          <ol>
            <li>Install below, and choose the Remote Scripts folder in your Ableton User Library when prompted.</li>
            <li>Restart Ableton Live so it loads the new script.</li>
            <li>In Live, open Settings, then Link, Tempo &amp; MIDI, and set a Control Surface slot to Mantra.</li>
          </ol>
        ) : (
          <ol>
            <li>
              <a href={pkg.url} download>Download Remote Script {pkg.version}</a>. Check its SHA-256 is{" "}
              <code>{pkg.sha256}</code>.
            </li>
            <li>Unzip it and copy the Mantra folder into your Remote Scripts folder, replacing any existing Mantra folder.</li>
            <li>Restart Ableton Live, then in Settings, Link, Tempo &amp; MIDI, set a Control Surface slot to Mantra.</li>
          </ol>
        )}

        {phase.kind === "working" && (
          <div className="pairing-progress" role="status" aria-live="polite">
            <span className="pairing-spinner" aria-hidden="true" />
            <span>{phase.message}</span>
          </div>
        )}
        {phase.kind === "failed" && <p className="script-install-error" role="alert">{phase.message}</p>}

        <div className="script-install-actions">
          {pickerAvailable && phase.kind !== "installed" && state !== "incompatible" && (
            <button ref={installRef} className="button button-dark" type="button" onClick={install} disabled={busy}>
              {phase.kind === "failed" ? "Try again" : state === "unknown" ? "Install" : "Update"}
            </button>
          )}
          <button ref={closeRef} className="button button-secondary" type="button" onClick={close} disabled={busy}>
            {phase.kind === "installed" ? "Done" : "Close"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
