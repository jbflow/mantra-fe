import { isMidiMessage, type MidiMessageType } from "@/domains/midi/messages";

export type TextWorkflowAction = {
	id: string;
	type: "text";
	text: string;
};

export type MidiWorkflowAction = {
	id: string;
	type: "midi";
	port: string;
	message: MidiMessageType;
	channel: number;
	data: number;
	value: number;
};

export type WorkflowAction = TextWorkflowAction | MidiWorkflowAction;

export type Workflow = {
	id: string;
	trigger: string;
	enabled: boolean;
	actions: WorkflowAction[];
};

export const WORKFLOWS_STORAGE_KEY = "mantra-fe-workflows";

const makeId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `workflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export const createWorkflowAction = (type: WorkflowAction["type"]): WorkflowAction =>
	type === "text"
		? { id: makeId(), type: "text", text: "" }
		: {
				id: makeId(),
				type: "midi",
				port: "",
				message: "note_on",
				channel: 1,
				data: 60,
				value: 100
			};

export const createWorkflow = (trigger = "New voice command"): Workflow => ({
	id: makeId(),
	trigger,
	enabled: true,
	actions: []
});

const isWorkflowAction = (value: unknown): value is WorkflowAction => {
	if (!value || typeof value !== "object") return false;
	const action = value as Partial<WorkflowAction>;
	if (typeof action.id !== "string") return false;
	if (action.type === "text") return typeof action.text === "string";
	return (
		action.type === "midi" &&
		typeof action.port === "string" &&
		isMidiMessage(action.message) &&
		typeof action.channel === "number" &&
		typeof action.data === "number" &&
		typeof action.value === "number"
	);
};

const isWorkflow = (value: unknown): value is Workflow => {
	if (!value || typeof value !== "object") return false;
	const workflow = value as Partial<Workflow>;
	return (
		typeof workflow.id === "string" &&
		typeof workflow.trigger === "string" &&
		typeof workflow.enabled === "boolean" &&
		Array.isArray(workflow.actions) &&
		workflow.actions.every(isWorkflowAction)
	);
};

const isLegacyStarterWorkflow = (workflow: Workflow) =>
	workflow.id === "starter-chorus" &&
	workflow.trigger === "start the chorus" &&
	workflow.enabled &&
	workflow.actions.length === 1 &&
	workflow.actions[0].id === "starter-play" &&
	workflow.actions[0].type === "text" &&
	workflow.actions[0].text === "play";

export const parseWorkflows = (serialized: string | null): Workflow[] => {
	if (!serialized) return [];
	try {
		const parsed: unknown = JSON.parse(serialized);
		return Array.isArray(parsed) && parsed.every(isWorkflow)
			? parsed.filter((workflow) => !isLegacyStarterWorkflow(workflow))
			: [];
	} catch {
		return [];
	}
};

export const normalizeTrigger = (text: string) => text.trim().toLocaleLowerCase();

export const moveWorkflowAction = <T>(actions: T[], index: number, offset: -1 | 1): T[] => {
	const destination = index + offset;
	if (index < 0 || index >= actions.length || destination < 0 || destination >= actions.length) {
		return [...actions];
	}
	const reordered = [...actions];
	[reordered[index], reordered[destination]] = [reordered[destination], reordered[index]];
	return reordered;
};

export const updateWorkflowById = (
	workflows: Workflow[],
	id: string,
	change: (workflow: Workflow) => Workflow
): Workflow[] => workflows.map((workflow) => (workflow.id === id ? change(workflow) : workflow));

export const appendWorkflowAction = (workflow: Workflow, action: WorkflowAction): Workflow => ({
	...workflow,
	actions: [...workflow.actions, action]
});

export const removeWorkflowAction = (workflow: Workflow, actionId: string): Workflow => ({
	...workflow,
	actions: workflow.actions.filter((action) => action.id !== actionId)
});

export const updateWorkflowAction = (
	workflow: Workflow,
	actionId: string,
	update: (action: WorkflowAction) => WorkflowAction
): Workflow => ({
	...workflow,
	actions: workflow.actions.map((action) => (action.id === actionId ? update(action) : action))
});

export const duplicateWorkflowAction = (workflow: Workflow, actionId: string): Workflow => {
	const index = workflow.actions.findIndex((action) => action.id === actionId);
	if (index < 0) return workflow;
	const actions = [...workflow.actions];
	actions.splice(index + 1, 0, { ...workflow.actions[index], id: makeId() } as WorkflowAction);
	return { ...workflow, actions };
};
