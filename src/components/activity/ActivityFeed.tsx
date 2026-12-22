import { useEffect, useRef, useState } from "react";
import type { ActivityItem } from "@/domains/activity";
import InfoTip from "@/components/shared/InfoTip";

type Props = { activity: ActivityItem[] };

const ANNOUNCE_DELAY_MS = 1500;

export default function ActivityFeed({ activity }: Props) {
  const [announcement, setAnnouncement] = useState("");
  const knownIds = useRef(new Set(activity.map((item) => item.id)));
  const pendingLabels = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const fresh = activity.filter((item) => !knownIds.current.has(item.id));
    knownIds.current = new Set(activity.map((item) => item.id));
    if (fresh.length === 0) return;

    pendingLabels.current.push(...fresh.map((item) => item.label).reverse());
    if (timer.current !== null) return;
    timer.current = setTimeout(() => {
      const labels = pendingLabels.current;
      pendingLabels.current = [];
      timer.current = null;
      const latest = labels[labels.length - 1];
      setAnnouncement(labels.length === 1 ? latest : `${labels.length} new events. Latest: ${latest}`);
    }, ANNOUNCE_DELAY_MS);
  }, [activity]);

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  return (
    <section className="activity-panel" aria-labelledby="activity-heading">
      <div className="panel-heading activity-heading">
        <div><p className="eyebrow">03 / LIVE FEED</p><div className="heading-with-tip"><h2 id="activity-heading">Activity</h2><InfoTip id="activity-tip" label="activity" text="A live log of what Mantra heard, sent and received. Use it to see what ran and where a command failed." /></div></div>
        <span className="activity-count">{activity.length} events</span>
      </div>
      <div className="visually-hidden" role="status" aria-live="polite">{announcement}</div>
      {activity.length === 0 ? (
        <p className="quiet-copy">Events will appear here.</p>
      ) : (
        <ol className="activity-list">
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
