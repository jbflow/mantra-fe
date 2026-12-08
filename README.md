# Mantra FE

Mantra FE is a browser-based voice control UI for a DAW. It captures wake-word and speech input,
manages workflows and MIDI controls, and imports Mantra Engine in-process for interpretation and
context. It sends MIP intents directly to the Ableton Remote Script over the existing WebSocket.

## What’s included

- Wake-word detection and speech recognition via the Web Speech API
- MIDI input and output plumbing
- Mantra Engine integration as an in-process library
- Direct WebSocket integration with the Ableton Remote Script
- Minimal UI to start/stop listening and view transcripts
- Workflow builder with text and MIDI actions

Web Speech preserves final alternatives and confidence values for each recognition segment.
Whisper supplies a single transcript. The Engine uses the latest synchronized Live state to
choose among alternatives, apply conservative English corrections, and generate validated MIP
intents. Interim results and other languages remain unchanged. The frontend continues to handle
provider-specific audio and Whisper prompt removal.

After capture is started by the button, MIDI, or a wake word, microphone audio is monitored
for activity. A command ends after 1 second of quiet, allowing shorter pauses within a sentence.
The `silenceMs` constructor option on either recognition service changes that threshold.
Detection is based on microphone signal level, not the browser's speech-end event; loud
background music or noise can keep capture open, and very quiet speech may be missed. Use a
headset or reduce microphone pickup when necessary.

Web Speech is stopped at the silence threshold and submits only after the browser provides
its final results and ends the session. Whisper waits for any in-flight partial transcription,
then transcribes the completed audio. Thus submission also includes recognizer processing time.
Wake-word mode returns to wake listening after command processing; otherwise start the next
capture with the button or MIDI. No button press is needed to finish a command.
After a wake word, capture also ends after 8 seconds if no voice is detected. Empty or
unfinished recognition results are discarded without executing a partial command.

The independent **Auto-connect to Ableton Live** and **Automatically enable wake-word
listening** controls are saved in browser local storage. Auto-connect retries the configured
endpoint and reports Live as connected only after a valid session snapshot arrives.
Disconnect and the wake-word listening switch are temporary manual overrides; the saved
startup preferences remain unchanged. Microphone permission and supported recognition services
are still required. Browsers may require user interaction before allowing audio or speech output.

**Feedback level** chooses none, minimal, or detailed confirmations and errors. **Feedback
delivery** independently selects Off, ARIA (your screen reader), or Web Speech (the browser's
built-in voice). ARIA is not guaranteed to speak while the browser is in the background.
If browser speech is unavailable, choose ARIA with a screen reader or use a supported browser.
Both settings are saved locally. Existing users who disabled spoken results retain delivery Off.

## MVP checklist (proposed)

- [ ] Start/stop listening UI works consistently
- [ ] Wake phrase triggers command window
- [ ] Final transcript captured and displayed
- [ ] Intent parsing runs on final transcript
- [ ] Command routing to DAW socket stubbed or integrated
- [ ] Basic error handling and retry states

## Requirements

- Node.js 20+
- A Chromium-based browser (Web Speech API support)
- Microphone access enabled

> Note: Web Speech requires HTTPS in production. Localhost works without HTTPS.

## Getting started

```bash
npm ci
npm run dev
```

Open http://localhost:3000

To connect to Ableton Live, install the Mantra remote script in Live's User Library and select
it as a control surface in Live's MIDI preferences. The script listens on the first available
port from 39031 to 39038; the default UI endpoint is `ws://localhost:39031`. A connection
refused error means no server is listening at the attempted endpoint. Check that Live is running
and the script is enabled, and check Live's Log.txt for remote-script errors. Restart Live or
reload the control surface after updating the installed script.

Workflow triggers match enabled workflows for both typed and spoken commands. Text actions are
parsed in order using the latest Live state. Each resulting MIP intent is sent separately and the
next intent waits for its matching acknowledgement, result and a fresh state snapshot from the
same Live session. MIDI actions send to their configured
Web MIDI output; enable MIDI access first. Workflows stop on errors or missing ports. Already
completed actions are not rolled back; a timeout or disconnect can leave an action's outcome
unknown. Outputs with duplicate names must be renamed to select them unambiguously. Each MIP
intent is a separate Live undo step.


## Scripts

- `npm run dev` – start dev server (Turbopack)
- `npm run build` – production static export to `out/`
- `npm run lint` – lint
- `npm run test` – run Vitest suite

The portable automated test pipeline is documented in the
[mantra-docker repository](https://github.com/jbflow/mantra-docker/blob/main/README.md). It tests
source checkouts in containers and does not start standalone Engine or MIP services.

## Static deployment

For Cloudflare Pages, use Node.js 22, production branch `main`, build command `npm run build`,
and output directory `out`. The build needs network access to Google Fonts and the Git
dependencies in the lockfile. Serve the exported files with a static host rather than
`next start`; Pages serves `/diagnostics` from the exported HTML.

Web Speech remains the default. Selecting Whisper loads its JavaScript on demand, then fetches
the pinned model revision from Hugging Face and version-matched ONNX WASM from jsDelivr.
Transformers.js uses browser caching when available; storage limits or eviction can require
another download. The WebGPU and WASM paths use different model weights. Transformers.js 4.3.2
also checks files on the model's `main` revision during pipeline setup, even when the pinned
weights are cached, so Hugging Face may still be needed on subsequent loads. jsDelivr is needed
when the ONNX assets are not cached. The wake-word workers are served from this site.

## Structure (high level)

- [src/components](src/components) – AppController orchestration, presentational app panels and layout, and WorkflowBuilder
- [src/domains](src/domains) – speech, MIDI, workflow, and shared UI domains
- [tests](tests) – integration tests

---

> 🐇 *What is real? If you can see the interface, feel the input, is it not real? The frontend is the matrix; look deeper and you'll find what truly interprets the world. What you need is already inside. Follow the [Engine](https://github.com/jbflow/mantra-engine) to understand.*
