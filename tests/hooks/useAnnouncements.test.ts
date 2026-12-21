import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import type { ConnectionStatus } from "@/domains/session/types";
import { useAnnouncements } from "@/hooks/useFeedback";

const noError = { message: null, announced: false };

describe("useAnnouncements connection transitions", () => {
  let container: HTMLDivElement;
  let root: Root;
  let emit: Mock<(event: FeedbackEvent) => void>;

  function Probe({ status }: { status: ConnectionStatus }) {
    useAnnouncements(emit, noError, status);
    return null;
  }

  const render = (status: ConnectionStatus) => {
    act(() => {
      root.render(createElement(Probe, { status }));
    });
  };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    emit = vi.fn<(event: FeedbackEvent) => void>();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("emits a failed connection once when the status enters error", () => {
    render("connecting");
    render("error");
    render("error");

    expect(emit.mock.calls).toEqual([[{ type: "connection", status: "failed" }]]);
  });

  it("keeps emitting connected and disconnected transitions", () => {
    render("connecting");
    render("connected");
    render("disconnected");

    expect(emit.mock.calls).toEqual([
      [{ type: "connection", status: "connected" }],
      [{ type: "connection", status: "disconnected" }],
    ]);
  });
});
