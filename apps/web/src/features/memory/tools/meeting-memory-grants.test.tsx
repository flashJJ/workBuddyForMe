// @vitest-environment jsdom
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Memory } from '@wbfm/shared/types';
import { MeetingMemoryGrants } from './meeting-memory-grants';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiGet: api.get, apiPut: api.put }));
vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

const memory = {
  id: '42', scope: 'meeting', assistantId: null,
} as Memory;

describe('会议来源与接收者展示', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({
      sources: [{
        memoryId: '42', meetingId: 'm1', sourceEventKey: 'decision:1',
        sourceEventId: 'm1:decision:1', eventType: 'decision',
        evidence: [{ type: 'meeting_message', meetingId: 'm1', refId: 'a1', seq: 2 }],
        meetingAvailable: true, missingEvidenceCount: 0,
      }],
      grants: [{ memoryId: '42', assistantId: 'a', createdAt: 't' }],
    });
    api.put.mockResolvedValue({});
  });

  it('私有会议记忆展示唯一归属，不显示误导性的零授权或撤回按钮', async () => {
    render(<MeetingMemoryGrants memory={{ ...memory, scope: 'assistant', assistantId: 'a' }}
      assistantNames={new Map([['a', '阿策']])} />);
    expect(await screen.findByText('meeting.memory.privateSource')).toBeTruthy();
    expect(screen.getByText(/privateRecipient/).textContent).toContain('阿策');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('meeting.memory.openMeeting').closest('a')).toHaveAttribute(
      'href', '/meetings/m1?memory=42&message=2',
    );
  });

  it('会议或证据缺失时明确提示不可用，不生成无效来源链接', async () => {
    api.get.mockResolvedValue({
      sources: [{
        meetingId: 'missing', evidence: [], meetingAvailable: false, missingEvidenceCount: 1,
      }],
      grants: [{ memoryId: '42', assistantId: 'a', createdAt: 't' }],
    });
    render(<MeetingMemoryGrants memory={memory} assistantNames={new Map()} />);
    expect(await screen.findByTestId('memory-meeting-source-unavailable')).toBeTruthy();
    expect(screen.queryByText('meeting.memory.openMeeting')).toBeNull();
  });

  it('共享记忆只提交撤回后的既有成员集合', async () => {
    api.get.mockResolvedValue({
      sources: [{ meetingId: 'm1', evidence: [], meetingAvailable: true, missingEvidenceCount: 0 }],
      grants: [
        { memoryId: '42', assistantId: 'a', createdAt: 't' },
        { memoryId: '42', assistantId: 'b', createdAt: 't' },
      ],
    });
    const user = userEvent.setup();
    render(<MeetingMemoryGrants memory={memory}
      assistantNames={new Map([['a', '阿策'], ['b', '阿审']])} />);
    const buttons = await screen.findAllByTitle('meeting.memory.revoke');
    await user.click(buttons[1]!);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith(
      '/api/memories/42/meeting-grants', { assistantIds: ['a'] },
    ));
  });
});
