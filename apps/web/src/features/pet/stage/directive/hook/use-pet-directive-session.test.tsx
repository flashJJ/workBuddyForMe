// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';

function scriptFace(session: ReturnType<typeof createPerformanceSessionRuntime>) {
  session.submit({
    id: 'script-face', owner: 'pet-script:play-1', channel: 'face', key: 'face', at: 0,
  });
}

describe('usePetDirective shared pet session', () => {
  it('script 占用 face 时，say+expression 整单 busy，不执行且不留部分 claim', async () => {
    const session = createPerformanceSessionRuntime({ scope: 'pet' });
    scriptFace(session);
    const { bridge, report, emit } = fakeBridge();
    const { showLine, controllerRef } = setup(bridge, {}, session);
    await act(async () => {
      emit({
        requestId: 'blocked-by-script',
        command: { kind: 'say', text: '不应显示', expression: 'joy' },
      });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'blocked-by-script', status: 'rejected', reason: 'busy',
    }));
    expect(showLine).not.toHaveBeenCalled();
    expect(controllerRef.current.flashExpression).not.toHaveBeenCalled();
    expect(session.getSnapshot().claims.map((claim) => [claim.key, claim.owner])).toEqual([
      ['face', 'pet-script:play-1'],
    ]);
  });

  it('动态切换 session 后使用新 registry，不继续写入旧 runtime', async () => {
    const first = createPerformanceSessionRuntime({ scope: 'pet-a' });
    const second = createPerformanceSessionRuntime({ scope: 'pet-b' });
    const { bridge, report, emit } = fakeBridge();
    const hook = setup(bridge, {}, first);
    hook.options.session = second;
    hook.rerender();
    await act(async () => {
      emit({
        requestId: 'after-switch',
        command: {
          kind: 'sequence', totalMs: 5000,
          items: [{ atMs: 0, directive: { kind: 'say', text: '持续中' } }],
        },
      });
      await flush();
    });
    expect(report).not.toHaveBeenCalled();
    expect(first.getSnapshot().claims).toHaveLength(0);
    expect(second.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    hook.unmount();
  });

  it('外部共享 session 卸载只清 directive 活动，不 reset script/presence claims', () => {
    const session = createPerformanceSessionRuntime({ scope: 'pet' });
    scriptFace(session);
    const { bridge } = fakeBridge();
    const hook = setup(bridge, {}, session);
    hook.unmount();
    expect(session.getSnapshot().claims.map((claim) => claim.key)).toEqual(['face']);
  });

  it('外部 session 移除后回退自有 runtime，继续处理指令且不写旧 session', async () => {
    const external = createPerformanceSessionRuntime({ scope: 'pet-a' });
    const { bridge, report, emit } = fakeBridge();
    const hook = setup(bridge, {}, external);
    delete hook.options.session;
    hook.rerender();
    await act(async () => {
      emit({ requestId: 'fallback-own', command: { kind: 'say', text: '自有回退' } });
      await flush();
    });
    expect(hook.showLine).toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'fallback-own' }));
    expect(external.getSnapshot().claims).toHaveLength(0);
    hook.unmount();
  });
});
