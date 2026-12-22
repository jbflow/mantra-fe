import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import AppHeader from '@/components/app/AppHeader';
import type { ConnectionStatus } from '@/domains/session/types';

describe('AppHeader', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const onShowTour = vi.fn();
  const render = (connectionStatus: ConnectionStatus, announceConnection = true) => act(async () => root.render(createElement(AppHeader, {
    connectionStatus,
    announceConnection,
    sessionState: null,
    onForgetDevice: vi.fn(),
    onConnect: vi.fn(),
    onDisconnect: vi.fn(),
    onShowTour,
  })));

  const announcement = () => container.querySelector('[role="status"]');

  it('reopens the tour from the header ? button', async () => {
    await render('disconnected');
    const tourButton = container.querySelector<HTMLButtonElement>('button[aria-label="More about the welcome tour"]')!;
    await act(async () => tourButton.click());
    expect(onShowTour).toHaveBeenCalledTimes(1);
  });

  it('renders exactly one page-level heading for the brand', async () => {
    await render('disconnected');
    const headings = container.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toContain('Music Mantra');
  });

  it('keeps the status region silent on first render', async () => {
    await render('connected');
    expect(announcement()?.getAttribute('aria-live')).toBe('polite');
    expect(announcement()?.textContent).toBe('');
  });

  it('announces each connection transition', async () => {
    await render('disconnected');
    await render('connecting');
    expect(announcement()?.textContent).toBe('Connecting to Ableton');
    await render('connected');
    expect(announcement()?.textContent).toBe('Connected to Ableton');
    await render('error');
    expect(announcement()?.textContent).toBe('Ableton connection failed');
  });

  it('stays silent while connection announcements are disabled', async () => {
    await render('disconnected', false);
    await render('connected', false);
    expect(announcement()?.textContent).toBe('');
  });

  it('does not replay a transition that happened while announcements were disabled', async () => {
    await render('disconnected', false);
    await render('connected', false);
    await render('connected', true);
    expect(announcement()?.textContent).toBe('');
  });
});
