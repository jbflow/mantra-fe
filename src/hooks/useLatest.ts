import { useRef } from "react";

/** A ref that always holds the latest value, so long-lived callbacks can read it without re-subscribing. */
export const useLatest = <T,>(value: T) => {
  const ref = useRef(value);
  ref.current = value;
  return ref;
};
