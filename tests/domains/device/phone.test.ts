import { describe, expect, it } from "vitest";
import { isPhone, isValidHostAddress } from "@/domains/device/phone";

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

describe("isPhone", () => {
  it("treats a coarse pointer with a narrow viewport as a phone", () => {
    expect(isPhone({ coarsePointer: true, viewportWidth: 360, userAgent: DESKTOP_UA })).toBe(true);
  });

  it("treats a coarse pointer with a phone user agent as a phone, even when the viewport is wide", () => {
    expect(isPhone({ coarsePointer: true, viewportWidth: 1024, userAgent: IPHONE_UA })).toBe(true);
  });

  it("does not treat an iPad as a phone", () => {
    expect(isPhone({ coarsePointer: true, viewportWidth: 1024, userAgent: IPAD_UA })).toBe(false);
  });

  it("does not treat a fine-pointer device as a phone, even when narrow", () => {
    expect(isPhone({ coarsePointer: false, viewportWidth: 360, userAgent: IPHONE_UA })).toBe(false);
  });

  it("keeps desktop browsers on the desktop path", () => {
    expect(isPhone({ coarsePointer: false, viewportWidth: 1440, userAgent: DESKTOP_UA })).toBe(false);
  });
});

describe("isValidHostAddress", () => {
  it("accepts a LAN IPv4 address", () => {
    expect(isValidHostAddress("192.168.1.20")).toBe(true);
  });

  it("rejects the unspecified bind address, which a phone cannot dial", () => {
    expect(isValidHostAddress("0.0.0.0")).toBe(false);
  });

  it("rejects localhost and octets above 255", () => {
    expect(isValidHostAddress("localhost")).toBe(false);
    expect(isValidHostAddress("192.168.1.256")).toBe(false);
  });
});
