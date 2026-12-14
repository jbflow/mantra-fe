# Mantra frontend

The Mantra frontend is the browser UI for controlling Ableton Live. It handles text, speech, MIDI,
workflows, and accessibility feedback; imports Mantra Engine in-process to interpret commands; and
sends validated MIP intents to the Ableton Remote Script over a localhost WebSocket or opt-in LAN WSS.

## Use Mantra

The hosted app is at [mantra.taoflowaudio.com](https://mantra.taoflowaudio.com). End-user setup is
documented in the central Mantra guides:

- [Install the Remote Script](https://github.com/jbflow/mantra-docs/blob/main/docs/INSTALLATION.md)
- [Get started](https://github.com/jbflow/mantra-docs/blob/main/docs/GETTING_STARTED.md)
- [Connect Ableton Live](https://github.com/jbflow/mantra-docs/blob/main/docs/ABLETON_LIVE.md)
- [Troubleshooting](https://github.com/jbflow/mantra-docs/blob/main/docs/TROUBLESHOOTING.md)

## Ableton connection authentication

Open the app on the computer running Live. It automatically searches localhost ports `39031` through
`39038`. Live displays a four-digit pairing code for 30 seconds; enter it in the app the first time.
The app remembers this browser using a non-extractable Web Crypto key in IndexedDB, so later
connections authenticate automatically. The code is one-use and expires, and no MIP command is
sent before authentication. If the code expires, restart the Mantra control surface to get a new one.

For a phone on the same LAN, connect on the Mac first and select **Set up phone**. Transfer and
trust the generated CA certificate on the phone, scan the displayed QR code, and approve the
prefilled LAN address. Select **Get pairing code** on the Mac and enter the code on the phone.
The [Remote Script LAN setup](https://github.com/jbflow/mantra-remote-script#optional-same-lan-connection)
explains phone trust, CA security, and manual setup on other platforms. Automatic setup is macOS-only.
Alternatively choose **LAN (WSS)** and enter the host and port manually.
Endpoint preferences persist in this browser; selecting **This computer** restores localhost port
discovery. Never forward the LAN port or expose it to the internet.

Chrome may ask permission for the hosted HTTPS app to connect to local software. A secure browser
context and Web Crypto are required for remembered-device authentication. If a LAN connection
fails, verify the host, port, Wi-Fi, firewall, certificate name and validity, and that the phone
trusts its issuer. Browsers do not reveal whether a WebSocket failed specifically because of TLS
trust. Pairing codes expire after 30 seconds; use **Get pairing code** on the connected Mac or
restart the control surface for a new code. A browser
credential is scoped to the frontend origin, so a different frontend origin requires pairing again.
If Live no longer recognizes a device, enter a fresh code to pair again. The server supports one
active connection: a new authenticated connection replaces the previous one.

## Current behavior

- Production command interpretation is rule-based in Mantra Engine; this frontend does not use an
  LLM or a separate Mantra backend.
- Speech input supports the browser's Web Speech API and optional Whisper transcription in the
  browser. Web Speech audio handling depends on the browser/provider; Whisper runs locally after
  downloading its model and runtime assets.
- Spoken feedback is off by default. When enabled, it speaks command results only and temporarily
  pauses speech and wake-word recognition while feedback plays. ARIA feedback remains separate.
- Audio wake-word detection uses the separate `bumblebee-hotword` dependency. The private
  `mantra-wakeword` research project is not used by this app.
- MIDI controls and workflows are provided by the browser UI. Workflow actions execute
  sequentially; if an action fails or times out, earlier successful actions are not rolled back.
- The Remote Script listens on the first available localhost port from `39031` through `39038`;
  its LAN WSS listener is explicitly configured and disabled by default.

For architecture, speech privacy, and network/download details, see the central
[architecture guide](https://github.com/jbflow/mantra-docs/blob/main/docs/ARCHITECTURE.md) and
[ecosystem reference](https://github.com/jbflow/mantra-docs/blob/main/docs/ECOSYSTEM.md).

## Develop

Requirements: Node.js 20+ and npm. From this repository:

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. To use microphone features locally, allow browser microphone access.
The hosted app requires HTTPS for microphone access; localhost is treated as a secure context by
modern browsers.

Useful checks:

```sh
npm test
npm run build
```

The test command runs the Vitest suite. The production build creates a static export in `out/`;
serve that directory with a static host. The build needs network access for Google Fonts and the
Git dependencies pinned in the lockfile. The `npm run lint` script currently calls `next lint`,
which is not supported by the checked-in Next.js version.

For the sibling repository layout and cross-component test pipeline, see the
[contributor guide](https://github.com/jbflow/mantra-docs/blob/main/docs/CONTRIBUTING.md) and
[mantra-docker README](https://github.com/jbflow/mantra-docker/blob/main/README.md). Mock-based
tests do not replace testing the Remote Script in a real Ableton Live installation.

---

> 🐇 *What is real? If you can see the interface, feel the input, is it not real? The frontend is the matrix; look deeper and you'll find what truly interprets the world. What you need is already inside. Follow the [Engine](https://github.com/jbflow/mantra-engine) to understand.*
