// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { MeetingRoom } from '../meeting-room';

const room = vi.hoisted(() => ({
  sendTurn: vi.fn(),
  finish: vi.fn(),
  abort: vi.fn(),
  stopTurn: vi.fn(),
  setMode: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../use-meeting-room', () => ({
  useMeetingRoom: () => ({
    state: {
      meeting: { id: 'm1', topic: '同步测试', status: 'active', mode: 'manual', autoRounds: 0 },
      members: [{ id: 'a', name: '甲' }],
      messages: [], speaking: null, recall: null, loading: false, snapshotReady: true, turn: null,
    },
    sendTurn: room.sendTurn,
    finish: room.finish,
    abort: room.abort,
    stopTurn: room.stopTurn,
    setMode: room.setMode,
  }),
}));
vi.mock('@/components/common/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/common/toast')>()),
  useToast: () => ({ error: room.toastError, success: vi.fn(), info: vi.fn() }),
}));
vi.mock('../meeting-conclusion-panel', () => ({ MeetingConclusionPanel: () => null }));
vi.mock('@/features/run-graph', () => ({ RunGraphLauncher: () => null }));

describe('MeetingRoom 发送未决保护', () => {
  beforeAll(() => {
    Element.prototype.scrollTo = vi.fn();
  });

  it('turns POST 未返回前禁止结束/打断；失败保留草稿并提示', async () => {
    let rejectSend!: (error: Error) => void;
    room.sendTurn.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSend = reject; }));
    renderWithProviders(<MeetingRoom meetingId="m1" />);

    const input = screen.getByTestId('meeting-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  第一条  ' } });
    fireEvent.click(screen.getByTestId('meeting-send'));

    expect((screen.getByTestId('meeting-finish') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('meeting-abort') as HTMLButtonElement).disabled).toBe(true);

    rejectSend(new Error('会议已结束'));
    await screen.findByText('发送');
    expect(room.toastError).toHaveBeenCalledWith('会议已结束');
    expect(input.value).toBe('  第一条  ');
    expect((screen.getByTestId('meeting-finish') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('meeting-abort') as HTMLButtonElement).disabled).toBe(false);
  });
});
