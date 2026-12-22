export type BrowserInfo = {
  userAgent: string;
  userAgentData?: {
    brands?: ReadonlyArray<{ brand: string }>;
    mobile?: boolean;
    platform?: string;
  };
};

const CHROMIUM_UA_TOKEN = /Chrome\/|Chromium\//;
const NON_CHROMIUM_IOS_UA_TOKEN = /CriOS|FxiOS|EdgiOS|OPiOS/;
const MOBILE_UA_TOKEN = /Android|iPhone|iPad|iPod|Mobile/i;

/**
 * Supported: Chromium-based desktop browsers and Chrome on Android.
 * Brands are preferred where the browser sends them. The user agent string is the fallback,
 * and iOS browsers are never Chromium builds, so they are rejected.
 */
export function isSupportedBrowser(browser: BrowserInfo): boolean {
  const data = browser.userAgentData;
  if (data?.brands?.length) {
    const chromium = data.brands.some(({ brand }) => brand === "Chromium");
    return chromium && (data.mobile !== true || data.platform === "Android");
  }

  const ua = browser.userAgent;
  const chromium = CHROMIUM_UA_TOKEN.test(ua) && !NON_CHROMIUM_IOS_UA_TOKEN.test(ua);
  return chromium && (!MOBILE_UA_TOKEN.test(ua) || /Android/.test(ua));
}

export function readBrowserInfo(): BrowserInfo {
  const nav = navigator as Navigator & { userAgentData?: BrowserInfo["userAgentData"] };
  return { userAgent: nav.userAgent, userAgentData: nav.userAgentData };
}
