import { describe, expect, it, afterEach } from 'vitest';
import { SESSION_PRIORITY } from '@wbfm/shared/schemas';
import { performanceSession } from './performance-session';
import { createSessionWriterRegistry, resetSessionWriters } from './session-writers';

const bodyIntent = (id: string, owner: string, at = 0, region = 'upperBody') =>
  ({ id, owner, channel: 'body', regions: [region], priority: SESSION_PRIORITY.script, at }) as const;

const resourceIntent = (
  channel: 'face' | 'subtitle' | 'root-local',
  id: string,
  owner: string,
  key: string,
) => ({ id, owner, channel, key, at: 0 }) as const;

describe('v6.13 M2：会话写者栈', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
  });

  it('只有被裁决通过的意图才调用 writer，栈顶生效', () => {
    const first: string[] = [];
    const second: string[] = [];
    const unbindFirst = performanceSession.bind({ body: (intent) => first.push(intent.id) });
    const unbindSecond = performanceSession.bind({ body: (intent) => second.push(intent.id) });

    performanceSession.submit(bodyIntent('a', 'script'));
    expect(second).toEqual(['a']);
    expect(first).toEqual([]);

    unbindSecond();
    performanceSession.submit(bodyIntent('b', 'presence', 1, 'leftArm'));
    expect(first).toEqual(['b']);
    unbindFirst();
  });

  it('资源键被占用的第二个 owner 不写，只记 conflict', () => {
    const writes: string[] = [];
    performanceSession.bind({ scene: (intent) => writes.push(intent.owner) });
    const sceneIntent = (owner: string) =>
      ({ id: `${owner}:scene`, owner, channel: 'scene', key: 'scene:center', at: 0 }) as const;

    expect(performanceSession.submit(sceneIntent('script')).accepted).toBe(true);
    const conflicted = performanceSession.submit(sceneIntent('director'));
    expect(conflicted.accepted).toBe(false);
    expect(conflicted.entry?.kind).toBe('conflict');
    expect(writes).toEqual(['script']);
  });

  it('end 把对应 trigger 交给 cleanup，并清空归属', () => {
    const triggers: string[] = [];
    performanceSession.begin('show.t');
    performanceSession.bind({ cleanup: (trigger) => triggers.push(trigger) });

    performanceSession.end('replay');
    expect(triggers).toEqual(['replay']);
    expect(performanceSession.snapshot().claims).toEqual([]);

    performanceSession.end('interrupt');
    expect(triggers).toEqual(['replay', 'interrupt']);
  });

  it('U2-1：face/subtitle/root-local 分发到对应 writer', () => {
    const registry = createSessionWriterRegistry();
    const face: string[] = [];
    const subtitle: string[] = [];
    const root: string[] = [];
    registry.bind({
      face: (intent) => face.push(intent.id),
      subtitle: (intent) => subtitle.push(intent.id),
      'root-local': (intent) => root.push(intent.id),
    });
    registry.dispatch(resourceIntent('face', 'f1', 'script', 'face:center'));
    registry.dispatch(resourceIntent('subtitle', 's1', 'script', 'subtitle'));
    registry.dispatch(resourceIntent('root-local', 'r1', 'script', 'root-local:center'));
    expect({ face, subtitle, root }).toEqual({ face: ['f1'], subtitle: ['s1'], root: ['r1'] });
  });

  it('不同 owner 的字幕冲突不写；同 owner 可连续更新', () => {
    const writes: string[] = [];
    performanceSession.bind({ subtitle: (intent) => writes.push(intent.id) });
    const first = performanceSession.submit(resourceIntent('subtitle', 's1', 'script', 'subtitle'));
    const blocked = performanceSession.submit(resourceIntent('subtitle', 's2', 'presence', 'subtitle'));
    const update = performanceSession.submit(resourceIntent('subtitle', 's3', 'script', 'subtitle'));
    expect(first.accepted).toBe(true);
    expect(blocked).toMatchObject({
      accepted: false,
      entry: { kind: 'conflict', reason: 'resource-owned', other: 'script' },
    });
    expect(update.accepted).toBe(true);
    expect(writes).toEqual(['s1', 's3']);
  });

  it('两个席位表情可并行，同席位跨 owner 冲突不覆盖', () => {
    const writes: string[] = [];
    performanceSession.bind({ face: (intent) => writes.push(intent.id) });
    expect(performanceSession.submit(
      resourceIntent('face', 'f-left', 'script', 'face:left'),
    ).accepted).toBe(true);
    expect(performanceSession.submit(
      resourceIntent('face', 'f-right', 'script', 'face:right'),
    ).accepted).toBe(true);
    const blocked = performanceSession.submit(
      resourceIntent('face', 'f-other', 'presence', 'face:left'),
    );
    expect(blocked.accepted).toBe(false);
    expect(writes).toEqual(['f-left', 'f-right']);
  });
});
