export type DeviceCredential = {
  deviceId: string;
  keyPair: CryptoKeyPair;
};

export interface DeviceCredentialStore {
  load(): Promise<DeviceCredential | undefined>;
  save(credential: DeviceCredential): Promise<void>;
  clear(): Promise<void>;
}

const DATABASE_NAME = "mantra-device-auth";
const STORE_NAME = "credentials";
const CURRENT_KEY = "current";

const openDatabase = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open device credential storage"));
  });

const transactionResult = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Device credential operation failed"));
  });

export class IndexedDbDeviceCredentialStore implements DeviceCredentialStore {
  async load() {
    const database = await openDatabase();
    try {
      return await transactionResult(
        database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(CURRENT_KEY)
      ) as DeviceCredential | undefined;
    } finally {
      database.close();
    }

  }

  async save(credential: DeviceCredential) {
    const database = await openDatabase();
    try {
      await transactionResult(
        database.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(credential, CURRENT_KEY)
      );
    } finally {
      database.close();
    }
  }

  async clear() {
    const database = await openDatabase();
    try {
      await transactionResult(
        database.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).delete(CURRENT_KEY)
      );
    } finally {
      database.close();
    }
  }
}

export const createDeviceCredential = async (): Promise<DeviceCredential> => {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
  const random = new Uint8Array(18);
  globalThis.crypto.getRandomValues(random);
  const deviceId = Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { deviceId, keyPair };
};

export const signChallenge = async (key: CryptoKey, nonce: string) => {
  const signature = await globalThis.crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(`mantra-auth-v2:${nonce}`)
  );
  return toBase64Url(new Uint8Array(signature));
};

export const exportPublicKey = async (key: CryptoKey) =>
  globalThis.crypto.subtle.exportKey("jwk", key);

const toBase64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
};
