import { describe, expect, it, vi } from 'vitest';
import { executeMotionDirective } from './execute-motion';

const motion = { kind: 'motion' as const, id: 'vrma:wave', loop: false, fadeMs: 120 };

describe('U3-3 executeMotionDirective', () => {
  it('vrma: 走异步按需播放并透传 requestKey/signal；旧 motion 仍走同步槽', async () => {
    const playVrmaDirective = vi.fn(async () => ({ ok: true as const }));
    const playScriptMotion = vi.fn(() => true);
    const onVrmaStarted = vi.fn();
    const controller = { playVrmaDirective, playScriptMotion };
    const signal = new AbortController().signal;
    await expect(executeMotionDirective(motion, {
      controller, requestKey: 'request-1', signal, onVrmaStarted,
    })).resolves.toEqual({ ok: true });
    expect(onVrmaStarted).toHaveBeenCalledWith('request-1', false);
    expect(playVrmaDirective).toHaveBeenCalledWith('vrma:wave', 'request-1', {
      loop: false, fadeMs: 120, signal,
    });
    expect(playScriptMotion).not.toHaveBeenCalled();

    await executeMotionDirective({ ...motion, id: 'motion.wave' }, { controller });
    await executeMotionDirective({ ...motion, id: 'procedural:motion.bow' }, { controller });
    expect(playScriptMotion).toHaveBeenCalledWith('motion.wave', { loop: false, fadeMs: 120 });
    expect(playScriptMotion).toHaveBeenCalledWith('motion.bow', { loop: false, fadeMs: 120 });
    expect(playVrmaDirective).toHaveBeenCalledTimes(1);

    await executeMotionDirective({ ...motion, id: 'motion:old.vrma' }, {
      controller, requestKey: 'request-old', onVrmaStarted,
    });
    expect(playVrmaDirective).toHaveBeenLastCalledWith('motion:old.vrma', 'request-old', {
      loop: false, fadeMs: 120, signal: undefined,
    });

    await executeMotionDirective({ ...motion, purpose: 'preview' }, {
      controller, requestKey: 'request-preview',
    });
    expect(playVrmaDirective).toHaveBeenLastCalledWith('vrma:wave', 'request-preview', {
      loop: false, fadeMs: 120, signal: undefined, purpose: 'preview',
    });
  });

  it('目录/加载失败返回明确 unsupported detail；取消返回 aborted/cancelled', async () => {
    const playVrmaDirective = vi.fn(async () => ({
      ok: false as const, reason: 'review-required', detail: '动作未通过 story 准入：access',
    }));
    await expect(executeMotionDirective(motion, {
      controller: { playVrmaDirective },
    })).resolves.toMatchObject({
      ok: false, reason: 'unsupported_avatar', detail: expect.stringContaining('story'),
    });
    playVrmaDirective.mockResolvedValueOnce({
      ok: false, reason: 'cancelled', detail: '表演已取消',
    });
    await expect(executeMotionDirective(motion, {
      controller: { playVrmaDirective },
    })).resolves.toEqual({
      ok: false, reason: 'cancelled', detail: '表演已取消', status: 'aborted',
    });
  });

  it('已取消或 signal 已 abort 时不开始加载；缺少 VRM 能力时明确拒绝', async () => {
    const playVrmaDirective = vi.fn();
    const isCancelled = () => true;
    await expect(executeMotionDirective(motion, {
      controller: { playVrmaDirective }, isCancelled,
    })).resolves.toMatchObject({ ok: false, status: 'aborted' });
    expect(playVrmaDirective).not.toHaveBeenCalled();
    await expect(executeMotionDirective(motion, { controller: {} })).resolves.toMatchObject({
      ok: false, reason: 'unsupported_avatar',
    });
  });
});
