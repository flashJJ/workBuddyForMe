import { describe, expect, it, afterEach } from 'vitest';
import { SESSION_PRIORITY } from '@wbfm/shared/schemas';
import { performanceSession } from './performance-session';
import { resetSessionWriters } from './session-writers';

const bodyIntent = (id: string, owner: string, at = 0, region = 'upperBody') =>
  ({ id, owner, channel: 'body', regions: [region], priority: SESSION_PRIORITY.script, at }) as const;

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
});
