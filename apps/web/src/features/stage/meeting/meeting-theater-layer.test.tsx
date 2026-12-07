// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StageController } from '../use-stage-controller';
import type { StageVoice } from '../voice/use-stage-voice';
import { MeetingTheaterLayer } from './meeting-theater-layer';
import { initialMeetingLiveState } from './meeting-live-state';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('./use-meeting-commands', () => ({
  useMeetingCommands: () => ({
    queued: [], sending: null, stopping: false, ending: false,
    submit: vi.fn(), setMode: vi.fn(), stopTurn: vi.fn(), finish: vi.fn(), remove: vi.fn(),
  }),
}));

vi.mock('./use-meeting-voice', () => ({
  useMeetingVoice: () => ({ speakingSeq: null, stop: vi.fn() }),
}));

function controller(): StageController {
  return {
    cast: [], showSpeech: vi.fn(() => 1), clearSpeech: vi.fn(),
  } as unknown as StageController;
}

function voice(): StageVoice {
  return { speak: vi.fn(), stop: vi.fn(), unlock: vi.fn(), speaking: false, getLevel: () => 0 };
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
});
