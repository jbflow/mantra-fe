# Mantra frontend

The Mantra frontend is the browser UI for controlling Ableton Live. It handles text, speech, MIDI,
workflows, and accessibility feedback; imports Mantra Engine in-process to interpret commands; and
sends validated MIP intents to the Ableton Remote Script over a localhost WebSocket.

## Use Mantra

The hosted app is at [mantra.taoflowaudio.com](https://mantra.taoflowaudio.com). End-user setup is
documented in the central Mantra guides:

- [Install the Remote Script](https://github.com/jbflow/mantra-docs/blob/main/docs/INSTALLATION.md)
- [Get started](https://github.com/jbflow/mantra-docs/blob/main/docs/GETTING_STARTED.md)
- [Connect Ableton Live](https://github.com/jbflow/mantra-docs/blob/main/docs/ABLETON_LIVE.md)
- [Troubleshooting](https://github.com/jbflow/mantra-docs/blob/main/docs/TROUBLESHOOTING.md)

### Install or update the Remote Script from the app

When the app connects to Live and detects a missing or outdated Remote Script, the header shows
**Install Remote Script** or **Update Remote Script**. The dialog asks you to choose Live's Remote
Scripts folder, then writes the Mantra script there. The package is served from this app, checked
against the SHA-256 pinned in `src/domains/compatibility/compatibility.json`, and written to a
staging folder before it replaces the existing script. Downgrades and versions outside the supported
range are refused.

Install needs Chrome or another Chromium browser with the File System Access API, on a secure
context such as `localhost`. Restart Live after installing, then set Control Surface to Mantra. If
the folder picker is unavailable, the dialog shows the package URL and SHA-256 for a manual install.

The package is built from `mantra-remote-script` by `scripts/package_remote_script.py` and copied to
`public/downloads/` when a new Remote Script version is released.

## Ableton connection authentication

Open the app on the computer running Live. It automatically searches localhost ports `39031` through
`39038`. An unpaired connection requests a six-digit pairing code. A pairing dialog opens in the
app; enter the code that Ableton Live displays (valid for five minutes). The dialog closes once the
connection succeeds or you cancel it. Live does not display a code on launch.
The app remembers this browser using a non-extractable Web Crypto key in IndexedDB, so later
connections authenticate automatically without the dialog. The code is one-use and expires, and no
MIP command is sent before authentication. A rejected or expired code keeps the dialog open with the
reason and a Try again button. Too many wrong codes lock pairing until Live issues a new code.

Mantra uses standard `ws://` on localhost without TLS or certificates. Chrome may ask permission
for the hosted HTTPS app to connect to local software. Remote devices are not supported for now.
Remembered-device authentication requires a secure context, such as HTTPS or localhost. The server
supports one active connection: a new authenticated connection replaces the previous one.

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
- The Remote Script listens on the first available localhost port from `39031` through `39038`.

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
