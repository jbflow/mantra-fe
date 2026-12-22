import { getStorage } from "@/domains/shared/storage";

export const PHONE_HOST_STORAGE_KEY = "mantra.phoneHost";

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;

/** A dotted IPv4 address a phone can dial. The unspecified address 0.0.0.0 is the server's bind address, not a destination. */
export function isValidHostAddress(value: string): boolean {
  const match = IPV4_PATTERN.exec(value);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) && octets.join(".") !== "0.0.0.0";
}

/** The computer's address saved by a phone, or undefined when none is saved or the saved value is invalid. */
export function loadPhoneHost(): string | undefined {
  const stored = getStorage().getItem(PHONE_HOST_STORAGE_KEY);
  return stored !== null && isValidHostAddress(stored) ? stored : undefined;
}

export function savePhoneHost(address: string): void {
  getStorage().setItem(PHONE_HOST_STORAGE_KEY, address);
}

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
