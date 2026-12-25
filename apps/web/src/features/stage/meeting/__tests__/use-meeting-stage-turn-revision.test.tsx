// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDetailView } from '@wbfm/shared/types';
import { useMeetingStage } from '../../stage-view/use-meeting-stage';
import type { StageController } from '../../stage-runtime/use-stage-controller';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: api.get, withManagedHeaders: () => ({}) };
});

function detail(revision: number): MeetingDetailView {
  return {
    meeting: {
      id: 'm1', topic: 'revision', status: 'active', mode: 'manual', autoRounds: 0,
      memberIds: ['a'], modelId: null, createdAt: '2026-01-01T00:00:00.000Z', finishedAt: null,
    },
    members: [{ id: 'a', name: '甲' }],
    messages: [],
    turnActive: true,
    turn: { id: 'turn-1', revision, state: 'running' },
  } as MeetingDetailView;
}

function setupStream() {
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) { streamController = value; },
  });
  const encoder = new TextEncoder();
  return {
    response: new Response(stream, { status: 200 }),
    emit(events: string) {
      streamController.enqueue(encoder.encode(events));
    },
    close() {
      streamController.close();
    },
  };
}

function turnState(revision: number, state: string): string {
  return `event: meeting_turn_state\ndata: ${JSON.stringify({
    meetingId: 'm1', turnId: 'turn-1', revision, state,
  })}\n\n`;
}

function delta(text: string): string {
  return `event: meeting_delta\ndata: ${JSON.stringify({
    meetingId: 'm1', speakerId: 'a', content: text,
  })}\n\n`;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('useMeetingStage turn revision 副作用闸门', () => {
  it('同批 rev9 running 后的 rev8 stopped 不清语音，也不屏蔽后续 delta', async () => {
    api.get.mockResolvedValue(detail(8));
    const stream = setupStream();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(stream.response);
    const stage = {
      applyDirection: vi.fn(),
      clearSpeech: vi.fn(),
    } as unknown as StageController;
    const { result, unmount } = renderHook(() => useMeetingStage('m1', stage));
    await waitFor(() => expect(result.current.idleRevision).toBe(8));

    await act(async () => {
      stream.emit(
        turnState(9, 'running') + turnState(8, 'stopped') + delta('仍然有效的流式文本'),
      );
      await Promise.resolve();
    });

    expect(stage.clearSpeech).not.toHaveBeenCalled();
    expect(result.current.turnState).toBe('running');
    expect(result.current.idleRevision).toBe(9);
    await waitFor(() => expect(result.current.draftDelta?.text).toBe('仍然有效的流式文本'));
    unmount();
    await act(async () => { stream.close(); await Promise.resolve(); });
  });

  it('新 rev10 stopped 正常清语音、收敛状态并屏蔽后续 delta', async () => {
    api.get.mockResolvedValue(detail(9));
    const stream = setupStream();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(stream.response);
    const stage = {
      applyDirection: vi.fn(),
      clearSpeech: vi.fn(),
    } as unknown as StageController;
    const { result, unmount } = renderHook(() => useMeetingStage('m1', stage));
    await waitFor(() => expect(result.current.idleRevision).toBe(9));

    await act(async () => {
      stream.emit(turnState(10, 'stopped') + delta('停止后的迟到文本'));
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.turnState).toBe('stopped'));
    expect(stage.clearSpeech).toHaveBeenCalledTimes(1);
    expect(result.current.turnBusy).toBe(false);
    expect(result.current.idleRevision).toBe(10);
    expect(result.current.draftDelta).toBeNull();
    unmount();
    await act(async () => { stream.close(); await Promise.resolve(); });
  });
});
