type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;


const noStorage: Storage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

/** The browser's localStorage, or a no-op store during server rendering. */
export const getStorage = (): Storage =>
  typeof window === "undefined" || !window.localStorage ? noStorage : window.localStorage;
