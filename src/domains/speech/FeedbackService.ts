import type { Intent } from "musical-intent-protocol";
import { describeResult } from "./ResultSpeech";
import { TtsService } from "./TtsService";

export type FeedbackLevel = "none" | "minimal" | "detailed";
export type FeedbackDelivery = "off" | "aria" | "web-speech";

export type FeedbackEvent =
  | { type: "result"; intent?: Intent; status: "ok" | "error"; details: unknown }
  | { type: "error"; message: string }
  | { type: "connection"; status: "connected" | "disconnected" | "reconnecting" | "failed" };

/**
 * Only a result tied to a recognised engine command counts as "engine command feedback" eligible
 * for spoken (Web Speech) delivery. General application/infrastructure notifications - connection
 * changes, application errors, and results that could not be matched back to an intent - are never
 * spoken aloud; they remain visible/ARIA-only so Mantra's own voice can't be mistaken for a command.
 */
const isEngineCommandFeedback = (event: FeedbackEvent): event is Extract<FeedbackEvent, { type: "result" }> & { intent: Intent } =>
  event.type === "result" && event.intent !== undefined;

export class FeedbackService {
  private level: FeedbackLevel = "minimal";
  private delivery: FeedbackDelivery = "off";
  private queue: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private tts: TtsService, private region: HTMLElement) {}

  configure(level: FeedbackLevel, delivery: FeedbackDelivery) {
    if (level === this.level && delivery === this.delivery) return;
    this.clear();
    this.level = level;
    this.delivery = delivery;
  }

  emit(event: FeedbackEvent) {
    if (this.level === "none" || this.delivery === "off") return;
    if (this.delivery === "web-speech" && !isEngineCommandFeedback(event)) return;
    let text: string;
    if (event.type === "result") {
      text = describeResult(event.intent, event.status, event.details, this.level);
    } else if (event.type === "error") {
      text = event.message;
    } else {
      const short = { connected: "Ableton connected", disconnected: "Ableton disconnected", reconnecting: "Ableton disconnected; reconnecting", failed: "Ableton connection failed" };
      const detailed = { connected: "Connected to Ableton Live and session synchronized", disconnected: "Disconnected from Ableton Live", reconnecting: "Connection to Ableton Live lost; reconnecting", failed: "Could not connect to Ableton Live" };
      text = (this.level === "minimal" ? short : detailed)[event.status];
    }
    if (!text) return;
    if (this.delivery === "web-speech") {
      this.tts.speak(text);
    } else {
      this.queue.push(text);
      if (!this.timer) this.next();
    }
  }

  private next() {
    const text = this.queue.shift();
    if (!text) {
      this.timer = undefined;
      return;
    }
    this.region.textContent = "";
    this.timer = setTimeout(() => {
      this.region.textContent = text;
      this.timer = setTimeout(() => this.next(), 1200);
    }, 50);
  }

  clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.queue = [];
    this.region.textContent = "";
    this.tts.cancel();
  }
}
