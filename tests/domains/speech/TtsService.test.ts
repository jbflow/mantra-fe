import { beforeEach, describe, expect, it, vi } from "vitest";

let speakMock: ReturnType<typeof vi.fn>;

class MockUtterance {
	text: string;
	onstart: ((event: SpeechSynthesisEvent) => void) | null = null;
	onend: ((event: SpeechSynthesisEvent) => void) | null = null;
	onerror: ((event: SpeechSynthesisErrorEvent) => void) | null = null;
	constructor(text: string) { this.text = text; }
}

beforeEach(() => {
	speakMock = vi.fn((utt: SpeechSynthesisUtterance) => {
		utt.onstart?.({} as SpeechSynthesisEvent);
		utt.onend?.({} as SpeechSynthesisEvent);
	});

	Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak: speakMock, cancel: vi.fn() } });

	if (!("SpeechSynthesisUtterance" in window)) {
		Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
			configurable: true,
			value: MockUtterance as unknown as typeof SpeechSynthesisUtterance
		});
	}
});

import { TtsService } from "@/domains/speech/TtsService";

describe("TtsService", () => {
	it("emits start and end events", () => {
		const svc = new TtsService();
		const order: string[] = [];

		svc.on("start", () => order.push("start"));
		svc.on("end", () => order.push("end"));

		svc.speak("hi");
		expect(order).toEqual(["start", "end"]);
	});

	it("cancels the browser queue and ignores callbacks from cancelled utterances", () => {
		const cancel = vi.fn();
		Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak: speakMock.mockImplementation(() => undefined), cancel } });
		const svc = new TtsService();
		const errors = vi.fn();
		const ended = vi.fn();
		svc.on("error", errors);
		svc.on("end", ended);
		svc.speak("first");
		svc.speak("second");
		svc.cancel();
		const first = speakMock.mock.calls[0][0] as SpeechSynthesisUtterance;
		first.onerror?.({ error: "interrupted" } as SpeechSynthesisErrorEvent);
		first.onend?.({} as SpeechSynthesisEvent);
		expect(cancel).toHaveBeenCalledOnce();
		expect(errors).not.toHaveBeenCalled();
		expect(ended).toHaveBeenCalledOnce();
	});

	it("is safe when speech synthesis is unavailable", () => {
		Object.defineProperty(window, "speechSynthesis", { configurable: true, value: undefined });
		const svc = new TtsService();
		expect(svc.supported).toBe(false);
		expect(() => { svc.speak("hello"); svc.cancel(); }).not.toThrow();
		expect(speakMock).not.toHaveBeenCalled();
	});

	it("reports browser speech failures without throwing into command handlers", () => {
		speakMock.mockImplementation(() => { throw new Error("voice failed"); });
		const svc = new TtsService();
		const errors = vi.fn();
		svc.on("error", errors);
		expect(() => svc.speak("hello")).not.toThrow();
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: "voice failed" }));
	});

	it("keeps speech active if cancellation throws until the utterance actually ends", () => {
		const cancel = vi.fn(() => { throw new Error("cancel failed"); });
		Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak: speakMock.mockImplementation(() => undefined), cancel } });
		const svc = new TtsService();
		const ended = vi.fn();
		const errors = vi.fn();
		svc.on("end", ended);
		svc.on("error", errors);
		svc.speak("hello");
		svc.cancel();
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: "cancel failed" }));
		expect(ended).not.toHaveBeenCalled();
		const utterance = speakMock.mock.calls[0][0] as SpeechSynthesisUtterance;
		utterance.onend?.({} as SpeechSynthesisEvent);
		expect(ended).toHaveBeenCalledOnce();
	});

	it("ignores an old preparation after cancellation and a new speech request", async () => {
		let resolveFirst!: () => void;
		const prepare = vi.fn()
			.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirst = resolve; }))
			.mockResolvedValue(undefined);
		speakMock.mockImplementation(() => undefined);
		const svc = new TtsService(prepare);
		svc.speak("cancelled");
		svc.cancel();
		svc.speak("current");
		resolveFirst();
		await Promise.resolve();
		expect(speakMock).toHaveBeenCalledOnce();
		expect((speakMock.mock.calls[0][0] as SpeechSynthesisUtterance).text).toBe("current");
	});

	it("releases the pause when preparing speech fails", async () => {
		const svc = new TtsService(() => Promise.reject(new Error("pause failed")));
		const errors = vi.fn();
		const ended = vi.fn();
		svc.on("error", errors);
		svc.on("end", ended);
		svc.speak("hello");
		await Promise.resolve();
		await Promise.resolve();
		expect(speakMock).not.toHaveBeenCalled();
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: "pause failed" }));
		expect(ended).toHaveBeenCalledOnce();
	});
});
