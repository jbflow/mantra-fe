import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, parsePreferences } from "@/domains/preferences";

describe("parsePreferences", () => {
  it("returns no preferences for empty storage", () => {
    expect(parsePreferences(null)).toEqual({});
    expect(parsePreferences("null")).toEqual({});
  });

  it("defaults speech feedback off while preserving explicit preferences", () => {
    expect(DEFAULT_PREFERENCES.feedbackDelivery).toBe("off");
    expect(parsePreferences(JSON.stringify({ feedbackDelivery: "web-speech" })).feedbackDelivery).toBe("web-speech");
    expect(parsePreferences(JSON.stringify({ feedbackDelivery: "aria" })).feedbackDelivery).toBe("aria");
    expect(parsePreferences(JSON.stringify({ speakResponses: true })).feedbackDelivery).toBe("web-speech");
  });

  it("throws on corrupt JSON so callers can discard it", () => {
    expect(() => parsePreferences("{oops")).toThrow();
  });

  it("keeps valid values", () => {
    const stored = {
      wakePhrase: "jarvis",
      language: "fr-FR",
      recognitionEngine: "whisper",
      midiNote: 36,
      feedbackLevel: "detailed",
      feedbackDelivery: "aria",
      autoListen: false,
      continuousListening: true
    };
    expect(parsePreferences(JSON.stringify(stored))).toMatchObject(stored);
  });

  it("drops values of the wrong type or outside the allowed set", () => {
    const result = parsePreferences(JSON.stringify({
      wakePhrase: "alexa",
      language: "",
      recognitionEngine: "other",
      whisperModel: "unknown-model",
      midiNote: "60",
      feedbackLevel: "loud",
      feedbackDelivery: "shout",
      autoConnect: "yes"
    }));
    expect(result).toEqual({});
  });

  it("maps the legacy speakResponses=false flag to feedbackDelivery off", () => {
    expect(parsePreferences(JSON.stringify({ speakResponses: false }))).toEqual({ feedbackDelivery: "off" });
    expect(parsePreferences(JSON.stringify({ speakResponses: false, feedbackDelivery: "aria" })))
      .toEqual({ feedbackDelivery: "aria" });
  });

  it("restores only validated LAN endpoints and retains localhost for old preferences", () => {
    expect(DEFAULT_PREFERENCES.endpoint).toEqual({ mode: "local" });
    expect(parsePreferences(JSON.stringify({ endpoint: { mode: "lan", host: "STUDIO.local", port: 39039 } })).endpoint)
      .toEqual({ mode: "lan", host: "studio.local", port: 39039 });
    for (const endpoint of [
      { mode: "lan", host: "example.com", port: 39039 },
      { mode: "lan", host: "192.168.1.999", port: 39039 },
      { mode: "lan", host: "192.168.1.20/path", port: 39039 },
      { mode: "lan", host: "192.168.1.20", port: 65536 }
    ]) expect(parsePreferences(JSON.stringify({ endpoint })).endpoint).toBeUndefined();
  });
});
