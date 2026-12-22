import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import WorkflowBuilder from '@/components/workflows/WorkflowBuilder';
import type { Workflow } from '@/domains/workflows';

describe('WorkflowBuilder', () => {
  const mockWorkflows: Workflow[] = [
    {
      id: 'workflow-1',
      trigger: 'play the track',
      enabled: true,
      actions: [
        {
          id: 'action-1',
          type: 'text',
          text: 'play'
        }
      ]
    }
  ];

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

  const render = async (props: Parameters<typeof WorkflowBuilder>[0]) => {
    await act(async () => root.render(createElement(WorkflowBuilder, props)));
    return { container };
  };

  const click = (element: Element) => act(async () => (element as HTMLElement).click());

  const changeValue = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  const defaultProps = {
    workflows: mockWorkflows,
    selectedWorkflowId: 'workflow-1',
    midiOutputs: ['output-1', 'output-2'],
    onCreate: vi.fn(),
    onSelect: vi.fn(),
    onUpdateWorkflow: vi.fn(),
    onDeleteWorkflow: vi.fn(),
    onAddAction: vi.fn(),
    onUpdateAction: vi.fn(),
    onDeleteAction: vi.fn(),
    onDuplicateAction: vi.fn(),
    onMoveAction: vi.fn(),
  };

  it('renders workflow list', async () => {
    const { container } = await render(defaultProps);
    expect(container.querySelector('.workflow-list')).toBeTruthy();
  });

  it('displays workflow count', async () => {
    const { container } = await render(defaultProps);
    const count = container.querySelector('.list-label span');
    expect(count?.textContent).toBe('1');
  });

  it('shows empty state when no workflows', async () => {
    const props = { ...defaultProps, workflows: [] };
    const { container } = await render(props);
    expect(container.querySelector('.empty-list')).toBeTruthy();
  });

  it('calls onCreate when create button clicked', async () => {
    const onCreate = vi.fn();
    const props = { ...defaultProps, onCreate };
    const { container } = await render(props);
    
    const createButton = container.querySelector('.button-primary');
    expect(createButton).toBeTruthy();
    await click(createButton!);
    
    expect(onCreate).toHaveBeenCalled();
  });

  it('calls onSelect when workflow clicked', async () => {
    const onSelect = vi.fn();
    const props = { ...defaultProps, onSelect };
    const { container } = await render(props);
    
    const workflowItem = container.querySelector('.workflow-list-item');
    expect(workflowItem).toBeTruthy();
    await click(workflowItem!);
    
    expect(onSelect).toHaveBeenCalledWith('workflow-1');
  });

  it('highlights selected workflow', async () => {
    const { container } = await render(defaultProps);
    const workflowItem = container.querySelector('.workflow-list-item');
    expect(workflowItem?.classList.contains('is-selected')).toBe(true);
  });

  it('renders editor when workflow selected', async () => {
    const { container } = await render(defaultProps);
    expect(container.querySelector('.workflow-editor')).toBeTruthy();
  });

  it('displays trigger input', async () => {
    const { container } = await render(defaultProps);
    const input = container.querySelector('#workflow-trigger') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe('play the track');
  });

  it('calls onUpdateWorkflow when trigger changes', async () => {
    const onUpdateWorkflow = vi.fn();
    const props = { ...defaultProps, onUpdateWorkflow };
    const { container } = await render(props);
    
    const input = container.querySelector('#workflow-trigger') as HTMLInputElement;
    await changeValue(input, 'new trigger');
    
    expect(onUpdateWorkflow).toHaveBeenCalledWith('workflow-1', { trigger: 'new trigger' });
  });

  describe('focus management', () => {
    const twoActionWorkflow: Workflow = {
      id: 'workflow-1',
      trigger: 'play the track',
      enabled: true,
      actions: [
        { id: 'action-1', type: 'text', text: 'play' },
        { id: 'action-2', type: 'text', text: 'stop' },
      ],
    };
    const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.id;

    it('moves focus to the trigger field after creating a workflow', async () => {
      await render(defaultProps);
      await click(container.querySelector('.workflow-panel-heading .button-primary')!);
      const created: Workflow = { id: 'workflow-2', trigger: '', enabled: true, actions: [] };
      await render({ ...defaultProps, workflows: [...mockWorkflows, created], selectedWorkflowId: 'workflow-2' });
      expect(document.activeElement?.id).toBe('workflow-trigger');
    });

    it('moves focus to the selected workflow after deleting the current one', async () => {
      const other: Workflow = { id: 'workflow-2', trigger: 'next', enabled: true, actions: [] };
      await render({ ...defaultProps, workflows: [mockWorkflows[0], other] });
      await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Delete workflow')!);
      await render({ ...defaultProps, workflows: [other], selectedWorkflowId: 'workflow-2' });
      expect(document.activeElement?.classList.contains('workflow-list-item')).toBe(true);
    });

    it('keeps focus on the moved action when it reaches the top', async () => {
      await render({ ...defaultProps, workflows: [twoActionWorkflow] });
      await click(container.querySelector('[aria-label="Move action 2 up"]')!);
      const reordered: Workflow = { ...twoActionWorkflow, actions: [twoActionWorkflow.actions[1], twoActionWorkflow.actions[0]] };
      await render({ ...defaultProps, workflows: [reordered] });
      expect(focused()).toBe('Move action 1 down');
    });

    it('moves focus to the row that takes the deleted action\'s place', async () => {
      await render({ ...defaultProps, workflows: [twoActionWorkflow] });
      await click(container.querySelector('[aria-label="Delete action 1"]')!);
      await render({ ...defaultProps, workflows: [{ ...twoActionWorkflow, actions: [twoActionWorkflow.actions[1]] }] });
      expect(focused()).toBe('Delete action 1');
    });
  });
});
