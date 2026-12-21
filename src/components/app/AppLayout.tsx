import type { ReactNode } from "react";

type Props = {
  header: ReactNode;
  pairingDialog: ReactNode;
  voicePanel: ReactNode;
  midiPanel: ReactNode;
  error: string | null;
  workflowBuilder: ReactNode;
  activityFeed: ReactNode;
  feedbackRegion: ReactNode;
};

export default function AppLayout({
  header, pairingDialog, voicePanel, midiPanel, error, workflowBuilder, activityFeed, feedbackRegion
}: Props) {
  return (
    <div className="app-shell">
      {header}
      {pairingDialog}
      <main className="app-main" id="main">
        <aside className="control-rail" aria-label="Voice and device controls">
          {voicePanel}
          {midiPanel}
          {error && <div className="error-banner" role="group" aria-label="Error">{error}</div>}
        </aside>
        <section className="main-column">
          {workflowBuilder}
          {activityFeed}
        </section>
      </main>
      {feedbackRegion}
      <footer className="app-footer"><span>MANTRA FE</span><span>VOICE → MIP → WORKFLOW</span></footer>
    </div>
  );
}
