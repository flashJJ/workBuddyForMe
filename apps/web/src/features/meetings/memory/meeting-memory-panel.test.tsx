// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Assistant, MeetingMemoryCandidate } from '@wbfm/shared/types';
import { MeetingMemoryPanel } from './meeting-memory-panel';

const api = vi.hoisted(() => ({
  get: vi.fn(), patch: vi.fn(), post: vi.fn(), send: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({
  apiGet: api.get, apiPatch: api.patch, apiPost: api.post, apiSend: api.send,
  ApiClientError: class extends Error {},
}));
vi.mock('@/components/common/toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));
vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key, locale: 'zh-CN' }),
}));

function candidate(overrides: Partial<MeetingMemoryCandidate> = {}): MeetingMemoryCandidate {
  return {
    id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
    sourceEventId: 'm1:decision:1', eventType: 'decision', kind: 'fact',
    content: '周五发布', importance: 0.9, confidence: 0.9, subjectKey: null,
    evidence: [{ type: 'meeting_message', meetingId: 'm1', refId: 'a1', seq: 2 }],
    selected: true, recipientIds: ['a', 'b'], status: 'ready', editVersion: 1,
    confirmedMemoryId: null, confirmationKey: null, createdAt: 't', updatedAt: 't',
    ...overrides,
  };
}

const assistants = [
  { id: 'a', name: '阿策', memoryEnabled: true },
  { id: 'b', name: '阿审', memoryEnabled: true },
] as Assistant[];

function view(items: MeetingMemoryCandidate[]) {
  return {
    batch: { id: 'b1', status: 'ready' },
    candidates: items,
    counts: { ready: items.length, confirmed: 0, discarded: 0, selected: 1 },
  };
}

describe('MeetingMemoryPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation((path: string) => Promise.resolve(
      path.includes('memory-settings')
        ? { readEnabled: true, captureEnabled: true }
        : view([candidate()]),
    ));
    api.patch.mockResolvedValue(candidate());
    api.send.mockResolvedValue({});
    api.post.mockImplementation(async (path: string) => {
      if (path.includes('memory-confirm')) {
        return { created: 1, updated: 0, superseded: 0, skipped: 0, failures: [], items: [] };
      }
      return view([candidate()]);
    });
  });

  function renderPanel(memoryEnabled: Record<string, boolean> = {}) {
    const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={query}>
        <MeetingMemoryPanel
          meetingId="m1" members={[{ id: 'a', name: '阿策' }, { id: 'b', name: '阿审' }]}
          assistants={[
            ...assistants.map((assistant) => ({
              ...assistant,
              memoryEnabled: memoryEnabled[assistant.id] ?? assistant.memoryEnabled,
            })),
            { id: 'outsider', name: '局外助手', memoryEnabled: false },
          ] as Assistant[]} active={false}
        />
      </QueryClientProvider>,
    );
  }

  it('展示证据、接收者与默认勾选，确认只提交选中候选', async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByText('周五发布')).toBeTruthy();
    expect(screen.getByText('meeting.memory.sourceMessage:{"seq":2}')).toBeTruthy();
    const confirm = await screen.findByTestId('meeting-memory-confirm');
    await user.click(confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      expect.stringContaining('memory-confirm'),
      expect.objectContaining({
        candidates: [{ candidateId: 'c1', editVersion: 1 }],
      }),
    ));
  });

  it('编辑保存携带当前版本，丢弃调用 DELETE 与版本', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByText('meeting.memory.edit'));
    const textarea = screen.getByDisplayValue('周五发布');
    await user.clear(textarea);
    await user.type(textarea, '下周一发布');
    await user.click(screen.getByText('meeting.memory.save'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      expect.stringContaining('/c1'),
      expect.objectContaining({ content: '下周一发布', editVersion: 1 }),
    ));
  });

  it('已关闭记忆的已选成员仍可移除，避免确认死锁', async () => {
    const user = userEvent.setup();
    renderPanel({ b: false });
    await screen.findByText('周五发布');
    const memberB = screen.getByText('阿审').closest('label')!.querySelector('input')!;
    expect(memberB).toBeChecked();
    expect(memberB).toBeEnabled();
    await user.click(memberB);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      expect.stringContaining('/c1'),
      expect.objectContaining({ recipientIds: ['a'], editVersion: 1 }),
    ));
  });

  it('关闭记忆提示只统计本场成员，不混入其他助手', async () => {
    renderPanel({ a: false });
    expect(await screen.findByTestId('meeting-memory-disabled-members')).toHaveTextContent('阿策');
    expect(screen.getByTestId('meeting-memory-disabled-members').textContent).not.toContain('局外助手');
  });

  it('已确认候选显示记忆入口且不能重复勾选', async () => {
    api.get.mockImplementation((path: string) => Promise.resolve(
      path.includes('memory-settings')
        ? { readEnabled: true, captureEnabled: true }
        : view([candidate({ status: 'confirmed', confirmedMemoryId: '9', selected: false })]),
    ));
    renderPanel();
    expect(await screen.findByTestId('meeting-memory-candidate')).toHaveAttribute('data-status', 'confirmed');
    expect(screen.queryByTestId('meeting-memory-confirm')).toBeNull();
    expect(screen.getByText('meeting.memory.viewInMemory')).toBeTruthy();
  });
});
