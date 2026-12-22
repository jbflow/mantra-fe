import type { ReactNode } from "react";

type Props = {
  header: ReactNode;
  browserNotice: ReactNode;
  pairingDialog: ReactNode;
  installDialog: ReactNode;
  voicePanel: ReactNode;
  midiPanel: ReactNode;
  error: string | null;
  workflowBuilder: ReactNode;
  activityFeed: ReactNode;
  feedbackRegion: ReactNode;
  tour: ReactNode;
};

export default function AppLayout({
  header, browserNotice, pairingDialog, installDialog, voicePanel, midiPanel, error, workflowBuilder, activityFeed, feedbackRegion, tour
}: Props) {
  return (
    <div className="app-shell">
      {header}
      {browserNotice}
      {pairingDialog}
      {installDialog}
      <main className="app-main" id="main">
        <aside className="control-rail" aria-label="Voice and device controls">
          {voicePanel}
          {midiPanel}
          {error && <div className="error-banner" role="alert">{error}</div>}
        </aside>
        <section className="main-column">
          {workflowBuilder}
          {activityFeed}
        </section>
      </main>
      {feedbackRegion}
      {tour}
      <footer className="app-footer"><span>MUSIC MANTRA</span><span>VOICE → MIP → WORKFLOW</span></footer>
    </div>
  );
}
