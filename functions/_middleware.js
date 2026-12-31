// Basic auth gate for the dev preview only. Other hostnames pass straight through.
// The password comes from the DEV_ADMIN_PASSWORD Pages secret. If it is missing, dev refuses every request.
const DEV_HOST = "dev.musicmantra.app";
const DEV_USER = "admin";

function safeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

function unauthorized() {
  return new Response("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Mantra dev", charset="UTF-8"',
      "Cache-Control": "no-store",
    },
  });
}

function decodeCredentials(header) {
  const encoded = header.slice("Basic ".length);
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function onRequest(context) {
  if (new URL(context.request.url).hostname !== DEV_HOST) return context.next();

  const password = context.env.DEV_ADMIN_PASSWORD;
  if (!password) return new Response("Dev access is not configured", { status: 503 });

  const header = context.request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Basic ")) return unauthorized();

  let credentials;
  try {
    credentials = decodeCredentials(header);
  } catch {
    return unauthorized();
  }
  const separator = credentials.indexOf(":");
  if (separator < 0) return unauthorized();

  const user = credentials.slice(0, separator);
  const pass = credentials.slice(separator + 1);
  if (!safeEqual(user, DEV_USER) || !safeEqual(pass, password)) return unauthorized();

  return context.next();
}
