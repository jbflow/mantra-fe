import type { Intent } from "musical-intent-protocol";

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

/** A workflow action in flight: settled by its result and the snapshot that follows it. */
export type WorkflowStep = {
  waitingForState?: boolean;
  id?: string;
  sessionId?: string;
  result?: { status: "ok" | "error"; details?: unknown };
  resolve: () => void;
  reject: (error: Error) => void;
};

export type PendingIntent = {
  intent: Intent;
  contextRevision: number;
  batch: { remaining: number };
  workflowStep?: WorkflowStep;
};
