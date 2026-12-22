import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import ActivityFeed from '@/components/activity/ActivityFeed';
import type { ActivityItem } from '@/domains/activity';

const item = (id: string, label: string): ActivityItem => ({ id, label, kind: 'sent', time: '12:00' });

describe('ActivityFeed', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const render = (activity: ActivityItem[]) => act(async () => root.render(createElement(ActivityFeed, { activity })));
  const announcement = () => container.querySelector('[role="status"]')?.textContent;
  const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

  it('does not announce entries that were already shown on mount', async () => {
    await render([item('a', 'Existing entry')]);
    await advance(5000);
    expect(announcement()).toBe('');
  });

  it('announces a new entry after a short delay', async () => {
    await render([]);
    await render([item('a', 'Played track')]);
    expect(announcement()).toBe('');
    await advance(1500);
    expect(announcement()).toBe('Played track');
  });

  it('batches a burst of entries into one summary', async () => {
    await render([]);
    await render([item('a', 'First')]);
    await render([item('b', 'Second'), item('a', 'First')]);
    await render([item('c', 'Third'), item('b', 'Second'), item('a', 'First')]);
    await advance(1500);
    expect(announcement()).toBe('3 new events. Latest: Third');
  });
});
