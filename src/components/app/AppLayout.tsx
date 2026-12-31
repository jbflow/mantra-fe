import type { ReactNode } from "react";

type Props = {
  header: ReactNode;
  browserNotice: ReactNode;
  pairingDialog: ReactNode;
  installDialog: ReactNode;
  voicePanel: ReactNode;
  midiPanel: ReactNode;
  lanBootstrapPanel: ReactNode;
  error: string | null;
  workflowBuilder: ReactNode;
  activityFeed: ReactNode;
  feedbackRegion: ReactNode;
  tour: ReactNode;
};

export default function AppLayout({
  header, browserNotice, pairingDialog, installDialog, voicePanel, midiPanel, lanBootstrapPanel, error, workflowBuilder, activityFeed, feedbackRegion, tour
}: Props) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">Skip to controls</a>
      {header}
      {browserNotice}
      {tour}
      {pairingDialog}
      {installDialog}
      <main className="app-main" id="main" tabIndex={-1}>
        <aside className="control-rail" aria-label="Voice and device controls">
          {voicePanel}
          {midiPanel}
          {lanBootstrapPanel}
          {error && <div className="error-banner" role="alert">{error}</div>}
        </aside>
        <section className="main-column">
          {workflowBuilder}
          {activityFeed}
        </section>
      </main>
      {feedbackRegion}
      <footer className="app-footer"><span>MUSIC MANTRA</span><span>VOICE → MIP → WORKFLOW</span><p className="app-footer-notice">Music Mantra is an independent project and is not affiliated with, endorsed by, or sponsored by Ableton AG. Ableton and Ableton Live are trademarks of Ableton AG.</p></footer>
    </div>
  );
}
