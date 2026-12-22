import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PairingDialog from "@/components/app/PairingDialog";

describe("PairingDialog", () => {
  let container: HTMLDivElement;
  let root: Root;

  // jsdom does not implement the native dialog methods PairingDialog relies on.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
  }

  const render = async (pairing: Parameters<typeof PairingDialog>[0]["pairing"]) => {
    await act(async () => root.render(createElement(PairingDialog, {
      pairing,
      onSubmit: vi.fn(),
      onRetry: vi.fn(),
      onCancel: vi.fn(),
    })));
  };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("replaces the code input with a pairing progress indicator while Live checks the code", async () => {
    await render({ expiresIn: 30, submitting: true });
    expect(container.querySelector("#pairing-code")).toBeNull();
    expect(container.querySelector(".pairing-progress")?.textContent).toContain("Pairing");
    expect(container.querySelector("button[type='submit']")).toBeNull();
  });

  it("stops the progress indicator and shows the error when Live rejects the code", async () => {
    await render({ expiresIn: 30, submitting: true, error: "Ableton Live rejected the pairing code" });
    expect(container.querySelector(".pairing-progress")).toBeNull();
    expect(container.querySelector(".pairing-error")?.textContent).toContain("rejected");
  });

  it("moves focus to Cancel while Live checks the code, since the Pair button is removed", async () => {
    await render({ expiresIn: 30, submitting: true });
    expect(document.activeElement?.textContent).toBe("Cancel");
  });

  it("moves focus to Try again when Live rejects the code", async () => {
    await render({ expiresIn: 30, submitting: true, error: "Ableton Live rejected the pairing code" });
    expect(document.activeElement?.textContent).toBe("Try again");
  });
});
