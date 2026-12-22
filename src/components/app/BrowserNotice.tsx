"use client";

import { useEffect, useState } from "react";
import { isSupportedBrowser, readBrowserInfo } from "@/domains/browser/browserSupport";

/** Non-blocking notice shown only on browsers outside the supported set. */
export default function BrowserNotice() {
  const [unsupported, setUnsupported] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setUnsupported(!isSupportedBrowser(readBrowserInfo()));
  }, []);

  if (!unsupported || dismissed) return null;

  return (
    <div className="browser-notice" role="status">
      <p>Mantra works best in Chromium browsers on desktop, or Chrome on Android. This browser may not work fully.</p>
      <button type="button" className="button button-subtle" onClick={() => setDismissed(true)}>
        Dismiss
      </button>
    </div>
  );
}
