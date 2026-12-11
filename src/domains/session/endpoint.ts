const DEFAULT_PORT = 39031;
const DEFAULT_END_PORT = 39038;

/** Splits a WebSocket endpoint into the arguments `DawSocket` needs. Throws if it is not ws:// or wss://. */
export const parseEngineEndpoint = (engineUrl: string) => {
  const endpoint = new URL(engineUrl);
  if (endpoint.protocol !== "ws:" && endpoint.protocol !== "wss:") {
    throw new Error("Use a ws:// or wss:// URL.");
  }
  const startPort = endpoint.port ? Number(endpoint.port) : DEFAULT_PORT;
  return {
    baseUrl: `${endpoint.protocol}//${endpoint.hostname}`,
    startPort,
    endPort: startPort === DEFAULT_PORT ? DEFAULT_END_PORT : startPort
  };
};
