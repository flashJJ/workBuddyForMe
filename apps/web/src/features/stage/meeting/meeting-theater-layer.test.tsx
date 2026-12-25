// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StageController } from '../stage-runtime/use-stage-controller';
import type { StageVoice } from '../voice/use-stage-voice';
import { MeetingTheaterLayer } from './meeting-theater-layer';
import { initialMeetingLiveState } from './meeting-live-state';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const commands = vi.hoisted(() => ({
  submit: vi.fn(), setMode: vi.fn(), stopTurn: vi.fn(), finish: vi.fn(), remove: vi.fn(),
}));
const meetingVoice = vi.hoisted(() => ({ stop: vi.fn() }));

vi.mock('./use-meeting-commands', () => ({
  useMeetingCommands: () => ({
    queued: [], sending: null, stopping: false, ending: false,
    ...commands,
  }),
}));

vi.mock('./use-meeting-voice', () => ({
  useMeetingVoice: () => ({ speakingSeq: null, fallbackSeq: null, stop: meetingVoice.stop }),
}));

function controller(): StageController {
  return {
    cast: [], showSpeech: vi.fn(() => 1), clearSpeech: vi.fn(),
  } as unknown as StageController;
}

function voice(): StageVoice {
  return { speak: vi.fn(), stop: vi.fn(), unlock: vi.fn(), speaking: false, getLevel: () => 0 };
}

beforeEach(() => {
  vi.clearAllMocks();
});

function activeMeeting() {
  return {
    ...initialMeetingLiveState(),
    status: 'active' as const,
    mode: 'manual' as const,
    snapshotReady: true,
    messages: [],
    cast: [],
  };
}

function renderLayer(overrides: Partial<ComponentProps<typeof MeetingTheaterLayer>> = {}) {
  const clearSpeech = vi.fn();
  const voiceStop = vi.fn();
  const unlock = vi.fn();
  const onSoundChange = vi.fn();
  const props = {
    meetingId: 'm1', meeting: { ...activeMeeting(), turnBusy: true },
    controller: { ...controller(), clearSpeech },
    voice: { ...voice(), stop: voiceStop, unlock }, sound: false, onSoundChange,
    onMouthChange: vi.fn(), visible: true, onError: vi.fn(),
    ...overrides,
  };
  const view = render(<MeetingTheaterLayer {...props} />);
  return { ...view, clearSpeech, voiceStop, unlock, onSoundChange };
}

describe('MeetingTheaterLayer chrome', () => {
  it('淡出后仍保留输入与队列 hook；输入聚焦时保持可见', async () => {
    const meeting = {
      ...initialMeetingLiveState(),
      status: 'active' as const,
      mode: 'manual' as const,
      messages: [],
      cast: [],
    };
    const { rerender } = render(
      <MeetingTheaterLayer
        meetingId="m1" meeting={meeting} controller={controller()} voice={voice()}
        sound={false} onSoundChange={vi.fn()} onMouthChange={vi.fn()} visible onError={vi.fn()}
      />,
    );
    const input = screen.getByTestId('meeting-stage-input');
    act(() => input.focus());

    rerender(
      <MeetingTheaterLayer
        meetingId="m1" meeting={meeting} controller={controller()} voice={voice()}
        sound={false} onSoundChange={vi.fn()} onMouthChange={vi.fn()} visible={false} onError={vi.fn()}
      />,
    );

    expect(screen.getByTestId('meeting-stage-input')).toBe(input);
    expect(input).toHaveFocus();
    expect(input.closest('[data-testid="meeting-theater-layer"]')?.getAttribute('data-visible')).toBe('true');
    expect(input.closest('[data-testid="meeting-theater-layer"]')?.className).not.toContain('pointer-events-none');

    act(() => input.blur());
    expect(input.closest('[data-testid="meeting-theater-layer"]')?.getAttribute('data-visible')).toBe('false');
  });

  it('发送、@提及、模式、声音、停止和结束均接到对应命令', () => {
    const { clearSpeech, unlock, onSoundChange } = renderLayer();
    const input = screen.getByTestId('meeting-stage-input') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '  第一条  ' } });
    fireEvent.click(screen.getByTestId('meeting-stage-send'));
    expect(commands.submit).toHaveBeenCalledWith('第一条');
    expect(input.value).toBe('');

    fireEvent.change(input, { target: { value: '@' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });
    expect(commands.submit).toHaveBeenCalledWith('@');

    fireEvent.click(screen.getByRole('button', { name: 'meeting.mode.all' }));
    expect(commands.setMode).toHaveBeenCalledWith('all');
    fireEvent.click(screen.getByTestId('meeting-sound'));
    expect(onSoundChange).toHaveBeenCalledWith(true);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(clearSpeech).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('meeting-stop-turn'));
    expect(meetingVoice.stop).toHaveBeenCalledTimes(1);
    expect(clearSpeech).toHaveBeenCalledTimes(2);
    expect(commands.stopTurn).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'meeting.room.finish' }));
    expect(commands.finish).toHaveBeenCalledTimes(1);
  });

  it('未校准时显示可见暂停提示，恢复后消失', () => {
    const meeting = { ...activeMeeting(), snapshotReady: true, needsCalibration: true };
    const { rerender } = renderLayer({ meeting });
    expect(screen.getByTestId('meeting-calibration-notice').textContent).toBe('stage.meeting.calibrating');
    rerender(<MeetingTheaterLayer
      meetingId="m1" meeting={{ ...meeting, needsCalibration: false }} controller={controller()} voice={voice()}
      sound={false} onSoundChange={vi.fn()} onMouthChange={vi.fn()} visible onError={vi.fn()}
    />);
    expect(screen.queryByTestId('meeting-calibration-notice')).toBeNull();
  });

  it('已开声时关闭声音会停止语音；终态隐藏输入并显示回会场链接', () => {
    const { rerender } = renderLayer({ sound: true });
    fireEvent.click(screen.getByTestId('meeting-sound'));
    expect(meetingVoice.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('meeting-stage-input')).toBeTruthy();

    const finished = { ...activeMeeting(), status: 'finished' as const };
    rerender(<MeetingTheaterLayer
      meetingId="m1" meeting={finished} controller={controller()} voice={voice()}
      sound onSoundChange={vi.fn()} onMouthChange={vi.fn()} visible onError={vi.fn()}
    />);
    expect(screen.queryByTestId('meeting-stage-input')).toBeNull();
    expect(screen.getByTestId('meeting-conclusion-link').getAttribute('href')).toBe('/meetings/m1');
    expect(screen.queryByRole('button', { name: 'meeting.room.finish' })).toBeNull();
  });
});
