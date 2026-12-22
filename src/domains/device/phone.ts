export type PhoneSignals = {
  coarsePointer: boolean;
  viewportWidth: number;
  userAgent: string;
};

const PHONE_MAX_VIEWPORT_WIDTH = 600;
const PHONE_UA_TOKEN = /Mobi|iPhone|iPod/i;
const TABLET_UA_TOKEN = /iPad|Tablet/i;

/** A phone has a touch-first pointer and either a narrow viewport or a phone user agent. Tablets are not phones. */
export function isPhone(signals: PhoneSignals): boolean {
  if (!signals.coarsePointer || TABLET_UA_TOKEN.test(signals.userAgent)) return false;
  return signals.viewportWidth <= PHONE_MAX_VIEWPORT_WIDTH || PHONE_UA_TOKEN.test(signals.userAgent);
}

export function readPhoneSignals(): PhoneSignals {
  return {
    coarsePointer: typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches,
    viewportWidth: window.innerWidth,
    userAgent: navigator.userAgent
  };
}
