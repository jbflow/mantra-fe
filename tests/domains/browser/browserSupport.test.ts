import { describe, expect, it } from "vitest";
import { isSupportedBrowser } from "@/domains/browser/browserSupport";

const CHROME_DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const EDGE_DESKTOP_UA = `${CHROME_DESKTOP_UA} Edg/124.0.0.0`;
const FIREFOX_DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:125.0) Gecko/20100101 Firefox/125.0";
const SAFARI_DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const CHROME_ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const CHROME_IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.54 Mobile/15E148 Safari/604.1";
const SAFARI_IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

describe("isSupportedBrowser", () => {
  it("uses userAgentData brands when the browser sends them", () => {
    const chromeBrands = [{ brand: "Chromium" }, { brand: "Google Chrome" }, { brand: "Not_A Brand" }];
    expect(isSupportedBrowser({ userAgent: CHROME_DESKTOP_UA, userAgentData: { brands: chromeBrands, mobile: false, platform: "macOS" } })).toBe(true);
    expect(isSupportedBrowser({ userAgent: CHROME_ANDROID_UA, userAgentData: { brands: chromeBrands, mobile: true, platform: "Android" } })).toBe(true);
    expect(isSupportedBrowser({ userAgent: "", userAgentData: { brands: [{ brand: "Firefox" }], mobile: false } })).toBe(false);
  });

  it("accepts Chromium-based desktop browsers from the user agent string", () => {
    expect(isSupportedBrowser({ userAgent: CHROME_DESKTOP_UA })).toBe(true);
    expect(isSupportedBrowser({ userAgent: EDGE_DESKTOP_UA })).toBe(true);
  });

  it("accepts Chrome on Android from the user agent string", () => {
    expect(isSupportedBrowser({ userAgent: CHROME_ANDROID_UA })).toBe(true);
  });

  it("rejects Firefox and Safari on desktop", () => {
    expect(isSupportedBrowser({ userAgent: FIREFOX_DESKTOP_UA })).toBe(false);
    expect(isSupportedBrowser({ userAgent: SAFARI_DESKTOP_UA })).toBe(false);
  });

  it("rejects iOS browsers, which are not Chromium builds", () => {
    expect(isSupportedBrowser({ userAgent: CHROME_IOS_UA })).toBe(false);
    expect(isSupportedBrowser({ userAgent: SAFARI_IOS_UA })).toBe(false);
  });
});
