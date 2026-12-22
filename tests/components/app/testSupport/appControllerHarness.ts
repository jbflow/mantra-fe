import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { expect } from "vitest";
import type { Workflow, WorkflowAction } from "@/domains/workflows";
import AppController from "@/components/app/AppController";
import { emptyState, MockWebSocket, PAIRING_CODE, speech } from "./appControllerMocks";

/**
 * Interaction helpers shared by every `AppController.*.test.ts` file. Reads `container`/`root`
 * through getters so helpers keep working across the reassignments some tests perform (e.g. after
 * unmounting and remounting to simulate a fresh page load).
 */
export const createAppControllerHarness = (getContainer: () => HTMLDivElement, getRoot: () => Root) => {
  const mount = async () => {
    await act(async () => getRoot().render(createElement(AppController)));
  };

  /** Submits the six-digit code through the pairing popup once the socket has asked for it. */
  const enterPairingCode = async () => {
    const pairing = getContainer().querySelector<HTMLInputElement>("dialog #pairing-code");
    if (!pairing) return;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(pairing, PAIRING_CODE);
      pairing.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => pairing.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  };

  /** First visits no longer connect on load, so press the header Connect button when no socket exists yet. */
  const connectIfNeeded = async () => {
    if (MockWebSocket.instances.length > 0) return;
    const connect = Array.from(getContainer().querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Connect");
    if (connect) await act(async () => connect.click());
  };

  /** Opens the socket and pairs it if the popup is asking, so commands reach an authenticated connection. */
  const connectAndPair = async () => {
    await connectIfNeeded();
    const socket = MockWebSocket.instances.at(-1);
    if (socket?.readyState === 0) await act(async () => socket.open());
    await enterPairingCode();
  };

  const toggle = async (label: string) => {
    const input = Array.from(getContainer().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((item) => item.closest("label")?.textContent?.includes(label))!;
    await act(async () => input.click());
    return input;
  };

  const say = async (text: string) => {
    await connectAndPair();
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: text }] }));
    const socket = MockWebSocket.instances.at(-1);
    if (socket?.readyState === 0) await act(async () => socket.open());
    return socket;
  };

  const typeCommand = async (text: string) => {
    await connectAndPair();
    const input = getContainer().querySelector<HTMLInputElement>("#typed-command")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const socket = MockWebSocket.instances.at(-1);
    if (socket?.readyState === 0) await act(async () => socket.open());
    return socket;
  };

  const saveWorkflow = (actions: WorkflowAction[], enabled = true) => {
    const workflow: Workflow = { id: "workflow", trigger: "my command", enabled, actions };
    window.localStorage.setItem("mantra-fe-workflows", JSON.stringify([workflow]));
  };

  const workflowEnvelope = (socket: MockWebSocket, index = -1) => {
    const request = JSON.parse(socket.send.mock.calls.at(index)![0]);
    expect(request.type).toBe("intent");
    expect(request.source).toBe("ui");
    expect(request.payload).toHaveLength(1);
    expect(request.payload[0].id).toEqual(expect.any(String));
    expect(request.payload[0].timestamp).toEqual(expect.any(Number));
    return request.payload[0];
  };

  const completeStep = async (socket: MockWebSocket, state: object = emptyState) => {
    const id = workflowEnvelope(socket).id;
    await act(async () => {
      socket.receive({ type: "ack", ids: [id], status: "accepted" });
      socket.receive({ type: "result", id, status: "ok" });
      socket.receive({ type: "state", state });
    });
  };

  return { mount, connect: connectIfNeeded, toggle, say, typeCommand, enterPairingCode, saveWorkflow, workflowEnvelope, completeStep };
};
