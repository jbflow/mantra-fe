# Mantra frontend

The Mantra frontend is the browser UI for controlling Ableton Live. It handles text, speech, MIDI,
workflows, and accessibility feedback; imports Mantra Engine in-process to interpret commands; and
sends validated MIP intents to the Ableton Remote Script over a localhost WebSocket.

## Use Mantra

The hosted app is at [musicmantra.app](https://musicmantra.app), with a dev preview at
[dev.musicmantra.app](https://dev.musicmantra.app). End-user setup is
documented in the central Mantra guides:

- [Install the Remote Script](https://github.com/jbflow/mantra/blob/dev/docs/INSTALLATION.md)
- [Get started](https://github.com/jbflow/mantra/blob/dev/docs/GETTING_STARTED.md)
- [Connect Ableton Live](https://github.com/jbflow/mantra/blob/dev/docs/ABLETON_LIVE.md)
- [Troubleshooting](https://github.com/jbflow/mantra/blob/dev/docs/TROUBLESHOOTING.md)

### Supported browsers

Mantra supports Chromium-based desktop browsers (Chrome, Edge, Brave and similar) and Chrome on
Android. Other browsers show a notice, but the page still loads. Install and microphone features are
built for Chromium.

### Phones and other computers on the network

Connect first tries Live on the same device. If Live is not running there, it tries `musicmantra.local`,
so a phone or another computer on the same network can reach Live without entering an address. Both
attempts use the same PIN pairing. The computer running Live must have the Remote Script installed.
Safari and Firefox block `ws://` connections from an HTTPS page, so this works in Chromium browsers only.

### Install or update the Remote Script from the app

The app shows an install popup on your first visit, and again whenever Live reports a Remote Script
that this version of Mantra does not support. Compatible connections show no popup. The popup says
**Install** or **Update**. It asks you to choose Live's Remote Scripts
folder, then replaces any existing `Mantra` folder there with the pinned package. Downgrades and
versions outside the supported range are refused.

Install needs Chrome or another Chromium browser with the File System Access API, on a secure
context such as `localhost`. Restart Live after installing, then set Control Surface to Mantra. If
the folder picker is unavailable, the dialog shows the package URL and SHA-256 for a manual install.

The package is pinned in `src/domains/compatibility/compatibility.json` (`remoteScript.package`).
Changing the pin is a release step; see [RELEASING.md](https://github.com/jbflow/mantra/blob/dev/docs/RELEASING.md).
`scripts/fetch-remote-script.mjs` runs before `dev` and `build`. It downloads that version from the
`mantra-remote-script` GitHub release into `public/downloads/` (git-ignored) and fails if the SHA-256
does not match. To test against a local build of the package, serve it over HTTP and set
`MANTRA_REMOTE_SCRIPT_RELEASES` to the base URL, for example `http://127.0.0.1:8799`, so the fetch
reads `<base>/v<version>/<file>`.

## Ableton connection authentication

Open the app on the computer running Live. It automatically searches localhost ports `39031` through
`39038`. An unpaired connection requests a six-digit pairing code. A pairing dialog opens in the
app; enter the code that Ableton Live displays (valid for five minutes). The dialog closes once the
connection succeeds or you cancel it. Live does not display a code on launch.
The app remembers this browser using a non-extractable Web Crypto key in IndexedDB, so later
connections authenticate automatically without the dialog. The code is one-use and expires, and no
MIP command is sent before authentication. A rejected or expired code keeps the dialog open with the
reason and a Try again button. Too many wrong codes start a lockout; once it ends, reconnect to request a
new code.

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
[architecture guide](https://github.com/jbflow/mantra/blob/dev/docs/ARCHITECTURE.md) and
[ecosystem reference](https://github.com/jbflow/mantra/blob/dev/docs/ECOSYSTEM.md).

## Develop

Requirements: Node.js 22 (the version CI uses) and npm. From this repository:

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. To use microphone features locally, allow browser microphone access.
The hosted app requires HTTPS for microphone access; localhost is treated as a secure context by
modern browsers. The `dev` and `build` scripts fetch the pinned Remote Script first, so set
`MANTRA_REMOTE_SCRIPT_RELEASES` when working offline or against a local package build.

Useful checks:

```sh
npm test
npm run build
```

The test command runs the Vitest suite. The production build creates a static export in `out/`;
serve that directory with a static host. `npm run build` also writes the CSP script and style
hashes into `out/_headers` (`scripts/write-csp-hashes.mjs`); `public/_headers` contains placeholders
and must not be deployed without that step. `npm run build:phone` makes the same export for the phone
build, served from the Remote Script over HTTPS on the LAN; it writes to `out-phone/` and connects to
Live at `wss://<page host>:39041`. The build needs network access for the Remote Script
fetch and the Git dependencies pinned in the lockfile. The `npm run lint` script currently calls `next lint`,
which is not supported by the checked-in Next.js version.

For the sibling repository layout and cross-component test pipeline, see the
[contributor guide](https://github.com/jbflow/mantra/blob/dev/docs/CONTRIBUTING.md) and
[mantra-docker README](https://github.com/jbflow/mantra-docker/blob/main/README.md). Mock-based
tests do not replace testing the Remote Script in a real Ableton Live installation.

## License

Mantra's frontend is released under the [MIT License](LICENSE). Third-party components, including
Apache-2.0 speech components and their keyword terms, are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

> 🐇 *What is real? If you can see the interface, feel the input, is it not real? The frontend is the matrix; look deeper and you'll find what truly interprets the world. What you need is already inside. Follow the [Engine](https://github.com/jbflow/mantra-engine) to understand.*
