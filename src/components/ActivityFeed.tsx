export type ActivityItem = { id: string; label: string; time: string; kind: "sent" | "received" | "error" | "midi" };

type Props = { activity: ActivityItem[] };

export default function ActivityFeed({ activity }: Props) {
  return (
    <section className="activity-panel" aria-labelledby="activity-heading">
      <div className="panel-heading activity-heading">
        <div><p className="eyebrow">03 / LIVE FEED</p><h2 id="activity-heading">Activity</h2></div>
        <span className="activity-count">{activity.length} events</span>
      </div>
      {activity.length === 0 ? (
        <p className="quiet-copy">Engine acknowledgements and workflow dispatches will appear here.</p>
      ) : (
        <ol className="activity-list" aria-live="polite">
          {activity.map((item) => (
            <li className="activity-item" key={item.id}>
              <span className={`activity-mark activity-${item.kind}`} aria-hidden="true" />
              <span>{item.label}</span>
              <time>{item.time}</time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
