import { describe, expect, it, vi } from 'vitest';
import {
  adaptCueToIntent,
  createPerformanceSession,
  type Cue,
  type IntentEnvelope,
  type SessionIntent,
} from '@wbfm/shared/schemas';
import type { CueLogEntry } from '@/features/avatar';
import { CueDeliveryLog } from '@/features/avatar/script/intent/cue-delivery';
import type { SessionSubmitResult } from '../../session';
import { buildScriptCast } from '../script-cast';
import { createStageCueSink, type StageCueSinkArgs } from './stage-cue-sink';

const cast = buildScriptCast(['actor:xuetuan']);

function entry(cue: Cue): CueLogEntry {
  return { sceneId: 'scene.test', at: 100, beatAt: 100, track: 'voice', cue };
}

function envelope(cue: Cue, intentId = 'cue-intent-1'): IntentEnvelope {
  return adaptCueToIntent(cue, {
    intentId, activityId: 'activity-1', sceneId: 'scene.test',
    generation: 1, createdAt: 1,
  })!;
}

function decision(over: Partial<SessionSubmitResult> = {}): SessionSubmitResult {
  return { accepted: true, state: createPerformanceSession(), ...over };
}

function setup() {
  const deliveryLog = new CueDeliveryLog();
  const submit = vi.fn<(intent: SessionIntent) => SessionSubmitResult>();
  submit.mockReturnValue(decision());
  const setDegradedCues = vi.fn();
  const setIndex = vi.fn();
  const setCurrent = vi.fn();
  const args: StageCueSinkArgs = {
    cast,
    session: { submit, end: vi.fn(), enterAct: vi.fn() },
    enterGuests: vi.fn(),
    controllerRef: { current: {} } as never,
    tRef: { current: () => '不应出现在 trace 的台词' },
    lineSeqRef: { current: 3 },
    setIndex,
    setCurrent,
    setPositions: vi.fn(),
    setDegradedCues,
    setEnded: vi.fn(),
    onSceneEnd: vi.fn(),
    deliveryLog,
  };
  const sink = createStageCueSink(args);
  return { sink, submit, deliveryLog, setDegradedCues, setIndex, setCurrent };
}

describe('StageCueSink delivery receipts', () => {
  it('accepted：使用 Director intentId 提交并记录 accepted，不把台词写进 trace', () => {
    const { sink, submit, deliveryLog, setCurrent, setIndex } = setup();
    const cue = { kind: 'line', pool: 'head-tap' } as Cue;
    sink.execute(entry(cue), () => 0, envelope(cue));

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toMatchObject({
      id: 'cue-intent-1', channel: 'subtitle', key: 'subtitle',
      payload: { text: '不应出现在 trace 的台词', seq: 3, focus: true },
    });
    // 真正的 focus/speech/序号更新属于 accepted writer，不属于 sink。
    expect(setCurrent).not.toHaveBeenCalled();
    expect(setIndex).not.toHaveBeenCalled();
    const trace = deliveryLog.snapshot()[0]!;
    expect(trace).toMatchObject({
      intentId: 'cue-intent-1', activityId: 'activity-1', sceneId: 'scene.test',
      kind: 'line', channels: ['subtitle'], status: 'accepted',
    });
    expect(JSON.stringify(trace)).not.toContain('不应出现在 trace 的台词');
  });

  it('conflict：保留稳定 reason，且不产生 accepted 回执', () => {
    const { sink, submit, deliveryLog } = setup();
    submit.mockReturnValue(decision({
      accepted: false,
      entry: {
        kind: 'conflict', channel: 'subtitle', owner: 'script', at: 100,
        reason: 'resource-owned', other: 'presence',
      },
    }));
    const cue = { kind: 'speak', text: '被抢占' } as Cue;
    sink.execute(entry(cue), () => 0, envelope(cue));
    expect(deliveryLog.snapshot()[0]).toMatchObject({
      status: 'conflict', reason: 'resource-owned',
    });
  });

  it('degraded：同步旧降级面板并记录 degraded 原因', () => {
    const { sink, submit, deliveryLog, setDegradedCues } = setup();
    submit.mockReturnValue(decision({
      accepted: false,
      entry: {
        kind: 'degraded', channel: 'face', owner: 'script', at: 100,
        reason: 'actor:actor:ghost',
      },
    }));
    const cue = { kind: 'expression', tag: 'joy', actor: 'actor:ghost' } as Cue;
    sink.execute(entry(cue), () => 0, envelope(cue));
    expect(setDegradedCues).toHaveBeenCalledTimes(1);
    expect(deliveryLog.snapshot()[0]).toMatchObject({
      status: 'degraded', reason: 'actor:actor:ghost',
    });
  });

  it('无文本 speak 不提交，记 rejected/no-executable-intent', () => {
    const { sink, submit, deliveryLog } = setup();
    const cue = { kind: 'speak', text: '   ' } as Cue;
    sink.execute(entry(cue), () => 0, envelope(cue));
    expect(submit).not.toHaveBeenCalled();
    expect(deliveryLog.snapshot()[0]).toMatchObject({
      status: 'rejected', reason: 'no-executable-intent',
    });
  });

  it('writerError 记 failed 且不向 Director 抛错；无 envelope 的旧调用不记 trace', () => {
    const { sink, submit, deliveryLog } = setup();
    submit.mockReturnValue(decision({ accepted: true, writerError: 'TypeError' }));
    const expression = { kind: 'expression', tag: 'joy' } as Cue;
    expect(() => sink.execute(entry(expression), () => 0, envelope(expression))).not.toThrow();
    expect(deliveryLog.snapshot()[0]).toMatchObject({ status: 'failed', reason: 'TypeError' });

    const move = { kind: 'move', to: { slot: 'left' } } as Cue;
    sink.execute(entry(move), () => 0);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(deliveryLog.snapshot()).toHaveLength(1);
  });
});
