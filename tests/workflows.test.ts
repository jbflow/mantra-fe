import { describe, expect, it } from "vitest";
import {
  appendWorkflowAction,
  createWorkflow,
  createWorkflowAction,
  duplicateWorkflowAction,
  moveWorkflowAction,
  parseWorkflows,
  removeWorkflowAction,
  updateWorkflowAction,
  updateWorkflowById,
  type Workflow
} from "../src/domains/workflows";

describe("workflow model", () => {
  it("starts empty when storage is empty or invalid", () => {
    expect(parseWorkflows(null)).toEqual([]);
    expect(parseWorkflows("not json")).toEqual([]);
  });

  it("removes the untouched legacy starter workflow", () => {
    const starter = {
      id: "starter-chorus",
      trigger: "start the chorus",
      enabled: true,
      actions: [{ id: "starter-play", type: "text", text: "play" }]
    };

    expect(parseWorkflows(JSON.stringify([starter]))).toEqual([]);
    expect(parseWorkflows(JSON.stringify([{ ...starter, trigger: "custom trigger" }]))).toHaveLength(1);
  });

  it("round-trips persisted voice and MIDI actions", () => {
    const workflow: Workflow = {
      id: "workflow-1",
      trigger: "start the chorus",
      enabled: true,
      actions: [
        { id: "action-1", type: "text", text: "play" },
        {
          id: "action-2",
          type: "midi",
          port: "Ableton",
          message: "note_on",
          channel: 1,
          data: 60,
          value: 100
        }
      ]
    };

    expect(parseWorkflows(JSON.stringify([workflow]))).toEqual([workflow]);
  });

  it("creates typed actions and new workflows", () => {
    expect(createWorkflow("Play drums")).toMatchObject({
      trigger: "Play drums",
      enabled: true,
      actions: []
    });
    expect(createWorkflowAction("text")).toMatchObject({ type: "text", text: "" });
    expect(createWorkflowAction("midi")).toMatchObject({
      type: "midi",
      message: "note_on",
      channel: 1,
      data: 60,
      value: 100
    });
  });

  it("reorders actions without mutating the original", () => {
    const actions = [
      { id: "one", type: "text" as const, text: "play" },
      { id: "two", type: "text" as const, text: "stop" }
    ];

    expect(moveWorkflowAction(actions, 1, -1).map((action) => action.id)).toEqual(["two", "one"]);
    expect(actions.map((action) => action.id)).toEqual(["one", "two"]);
  });

  describe("immutable editing", () => {
    const workflow = (id: string): Workflow => ({
      id,
      trigger: id,
      enabled: true,
      actions: [
        { id: "one", type: "text", text: "play" },
        { id: "two", type: "text", text: "stop" }
      ]
    });

    it("updates only the matching workflow", () => {
      const list = [workflow("a"), workflow("b")];
      const next = updateWorkflowById(list, "b", (item) => ({ ...item, enabled: false }));

      expect(next.map((item) => item.enabled)).toEqual([true, false]);
      expect(next[0]).toBe(list[0]);
      expect(list[1].enabled).toBe(true);
    });

    it("appends, removes and updates actions", () => {
      const added = appendWorkflowAction(workflow("a"), { id: "three", type: "text", text: "loop" });
      expect(added.actions.map((action) => action.id)).toEqual(["one", "two", "three"]);

      expect(removeWorkflowAction(added, "two").actions.map((action) => action.id)).toEqual(["one", "three"]);

      const updated = updateWorkflowAction(added, "one", (action) => ({ ...action, text: "record" } as typeof action));
      expect(updated.actions[0]).toMatchObject({ id: "one", text: "record" });
      expect(added.actions[0]).toMatchObject({ text: "play" });
    });

    it("duplicates an action next to its source with a fresh id", () => {
      const result = duplicateWorkflowAction(workflow("a"), "one");

      expect(result.actions).toHaveLength(3);
      expect(result.actions[1]).toMatchObject({ type: "text", text: "play" });
      expect(result.actions[1].id).not.toBe("one");
      expect(result.actions[2].id).toBe("two");
    });

    it("leaves the workflow unchanged when duplicating an unknown action", () => {
      const source = workflow("a");
      expect(duplicateWorkflowAction(source, "missing")).toBe(source);
    });
  });
});
