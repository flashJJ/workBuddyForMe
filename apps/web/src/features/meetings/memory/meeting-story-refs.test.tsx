// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, unknown>) => {
      if (key.endsWith('storyRefsCount')) return `故事来源 ${vars?.count}`;
      if (key.endsWith('storyReviewRef')) return `周报 ${vars?.week}`;
      if (key.endsWith('storyEventRef')) return `事件 ${vars?.id}`;
      if (key.includes('recallPhase.')) return `回忆状态 ${key.split('.').pop()}`;
      return key;
    },
  }),
}));

import { MeetingRecallStatus, MeetingStoryRefs } from './meeting-story-refs';
import { MeetingMemorySettingsFields } from './meeting-memory-settings';

describe('会议故事来源与开关', () => {
  it('旧消息无 refs 时不渲染；有来源时显示数量、周次和事件短 ID', () => {
    const { rerender } = render(<MeetingStoryRefs />);
    expect(screen.queryByTestId('meeting-story-refs')).toBeNull();
    rerender(<MeetingStoryRefs refs={[
      { kind: 'review', id: 'r1', weekKey: '2026-12-07' },
      { kind: 'event', id: 'event-long-id' },
    ]} />);
    expect(screen.getByText('故事来源 2')).toBeTruthy();
    expect(screen.getByText('周报 2026-12-07')).toBeTruthy();
    expect(screen.getByText('事件 event-long-i')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('故事开关独立，开启时保留 read/capture，结束后只读禁用', () => {
    let next: { readEnabled: boolean; captureEnabled: boolean; storyRecallEnabled: boolean } | null = null;
    const { rerender } = render(<MeetingMemorySettingsFields
      value={{ readEnabled: true, captureEnabled: false }}
      onChange={(value) => { next = value; }}
    />);
    const checkbox = screen.getByTestId('meeting-story-recall') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    checkbox.click();
    expect(next).toEqual({ readEnabled: true, captureEnabled: false, storyRecallEnabled: true });
    rerender(<MeetingMemorySettingsFields
      value={{ readEnabled: true, captureEnabled: false, storyRecallEnabled: true }}
      readOnly
      onChange={() => {}}
    />);
    expect((screen.getByTestId('meeting-story-recall') as HTMLInputElement).disabled).toBe(true);
  });

  it('四种回忆阶段均有可访问状态，无阶段时不占位', () => {
    const { rerender } = render(<MeetingRecallStatus />);
    expect(screen.queryByTestId('meeting-recall-status')).toBeNull();
    for (const phase of ['searching', 'used', 'empty', 'unavailable'] as const) {
      rerender(<MeetingRecallStatus phase={phase} />);
      expect(screen.getByTestId('meeting-recall-status')).toHaveAttribute('data-phase', phase);
      expect(screen.getByRole('status').textContent).toContain(phase);
    }
  });
});
