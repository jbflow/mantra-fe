import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import FirstVisitTour from '@/components/app/FirstVisitTour';

describe('FirstVisitTour', () => {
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

  const render = (open: boolean, onClose = vi.fn()) => act(async () => root.render(createElement(FirstVisitTour, { open, onClose })));

  it('renders nothing while closed', async () => {
    await render(false);
    expect(container.querySelector('.app-tour')).toBeNull();
  });

  it('calls onClose from Skip tour and does not close on its own', async () => {
    const onClose = vi.fn();
    await render(true, onClose);
    expect(container.querySelector('#app-tour-title')?.textContent).toBe('Welcome to Music Mantra');
    const skip = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Skip tour')!;
    await act(async () => skip.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
