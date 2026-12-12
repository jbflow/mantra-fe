import { describe, expect, it } from "vitest";
import { isMidiChannel, isMidiDataByte, isNoteOn, midiBytes } from "@/domains/midi/messages";

const base = { message: "note_on" as const, channel: 1, data: 60, value: 100 };

describe("midiBytes", () => {
  it("encodes channel messages", () => {
    expect(midiBytes(base)).toEqual([0x90, 60, 100]);
    expect(midiBytes({ ...base, message: "note_off", channel: 16 })).toEqual([0x8f, 60, 100]);
    expect(midiBytes({ ...base, message: "control_change", channel: 2, data: 7, value: 127 })).toEqual([0xb1, 7, 127]);
  });

  it("omits the value for program changes", () => {
    expect(midiBytes({ ...base, message: "program_change", data: 5 })).toEqual([0xc0, 5]);
  });
});

describe("validation", () => {
  it("accepts only integer channels 1-16 and data bytes 0-127", () => {
    expect([0, 1, 16, 17, 1.5].map(isMidiChannel)).toEqual([false, true, true, false, false]);
    expect([-1, 0, 127, 128, 0.5].map(isMidiDataByte)).toEqual([false, true, true, false, false]);
  });
});

describe("isNoteOn", () => {
  it("is true only for note-on with velocity", () => {
    expect(isNoteOn(new Uint8Array([0x93, 60, 90]))).toBe(true);
    expect(isNoteOn(new Uint8Array([0x90, 60, 0]))).toBe(false);
    expect(isNoteOn(new Uint8Array([0x80, 60, 90]))).toBe(false);
  });
});
