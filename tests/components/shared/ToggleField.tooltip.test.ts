import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import ToggleField from '@/components/shared/ToggleField';

describe('ToggleField tooltip', () => {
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

  const render = async () => {
    await act(async () => root.render(createElement(ToggleField, {
      label: 'Keep listening',
      checked: false,
      onChange: () => undefined,
      tip: 'Continue listening after each command.'
    })));
  };

  const tooltip = () => container.querySelector<HTMLElement>('[role="tooltip"]')!;
  const trigger = () => container.querySelector<HTMLButtonElement>('button.info-tip-trigger')!;

  it('describes the checkbox with the tooltip text while the tooltip is hidden', async () => {
    await render();
    const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(tooltip().hidden).toBe(true);
    expect(checkbox.getAttribute('aria-describedby')).toBe(tooltip().id);
    expect(tooltip().textContent).toBe('Continue listening after each command.');
  });

  it('gives the keyboard trigger a name and shows the tip on focus until Escape', async () => {
    await render();
    expect(trigger().getAttribute('aria-label')).toBe('More about Keep listening');
    expect(trigger().getAttribute('aria-describedby')).toBe(tooltip().id);

    await act(async () => trigger().focus());
    expect(tooltip().hidden).toBe(false);

    await act(async () => {
      trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(tooltip().hidden).toBe(true);
  });
});
