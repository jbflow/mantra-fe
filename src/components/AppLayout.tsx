import type { ReactNode } from "react";

type Props = {
  header: ReactNode;
  voicePanel: ReactNode;
  midiPanel: ReactNode;
  error: string | null;
  workflowBuilder: ReactNode;
  activityFeed: ReactNode;
};

export default function AppLayout({ header, voicePanel, midiPanel, error, workflowBuilder, activityFeed }: Props) {
  return (
    <div className="app-shell">
      {header}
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
      <footer className="app-footer"><span>MANTRA FE</span><span>VOICE → MIP → WORKFLOW</span></footer>
    </div>
  );
}
