// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { installPetScriptDebug, registerPetSessionSnapshot } from '@/features/avatar';
import { installStageDebug, performanceSession, SessionPanel } from '../../session';
import { registerStageCueDeliveries } from '../../session/stage-debug';
import { resetSessionWriters } from '../../session/session-writers';

describe('v6.13 M4：演出会话面板', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
    registerPetSessionSnapshot(null);
    registerStageCueDeliveries(null);
  });

  it('展示演员/客串状态、场景组、缩放、镜头与降级清单', () => {
    performanceSession.begin('show.t');
    renderWithProviders(
      <SessionPanel
        actors={[
          { slot: 'center', name: '雪团', kind: 'resident' },
          { slot: 'guest1', name: '邻居', kind: 'guest', failed: true },
        ]}
        scenes={[{ slot: 'center', scene: 'scene.desk-work' }]}
        scales={[{ slot: 'center', scale: 1.2 }]}
        camera="close"
        degraded={[{ kind: 'motion', id: 'motion.blocked' }]}
      />,
    );

    expect(screen.getByText(/雪团\(center\)/)).toBeTruthy();
    expect(screen.getByText(/邻居\(guest1\)/)).toBeTruthy();
    expect(screen.getByText(/客串/)).toBeTruthy();
    expect(screen.getByText(/加载失败/)).toBeTruthy();
    expect(screen.getByText(/scene\.desk-work/)).toBeTruthy();
    expect(screen.getByText(/center ×1\.2/)).toBeTruthy();
    expect(screen.getByText('close')).toBeTruthy();
    expect(screen.getByTestId('stage-session-degraded').textContent).toContain('motion.blocked');
  });

  it('v6.16 M1：幕次进入面板与 __stageDebug.session', () => {
    performanceSession.begin('show.act');
    performanceSession.enterAct('act.visit');
    const uninstall = installStageDebug();
    renderWithProviders(
      <SessionPanel actors={[]} scenes={[]} scales={[]} camera="wide" degraded={[]} />,
    );
    expect(screen.getByTestId('stage-session-act').textContent).toContain('act.visit');
    const api = (
      window as Window & { __stageDebug?: { session: { act: string | null } } }
    ).__stageDebug;
    expect(api?.session.act).toBe('act.visit');
    uninstall?.();
  });

  it('__stageDebug 暴露同一份会话快照，卸载后移除', () => {
    performanceSession.begin('show.debug');
    const uninstall = installStageDebug();
    const api = (window as Window & { __stageDebug?: { session: { sceneId: string | null } } })
      .__stageDebug;
    expect(api?.session.sceneId).toBe('show.debug');

    uninstall?.();
    expect((window as Window & { __stageDebug?: unknown }).__stageDebug).toBeUndefined();
  });

  it('__stageDebug.cueDeliveries 实时读取当前 sink 来源，卸载来源后为空', () => {
    const uninstall = installStageDebug();
    registerStageCueDeliveries(() => [{
      intentId: 'cue-1', sceneId: 'scene', kind: 'expression', channels: ['face'],
      status: 'conflict', reason: 'resource-owned', at: 1,
    }]);
    const api = (window as Window & {
      __stageDebug?: { cueDeliveries: ReadonlyArray<{ intentId: string }> };
    }).__stageDebug;
    expect(api?.cueDeliveries[0]?.intentId).toBe('cue-1');
    registerStageCueDeliveries(null);
    expect(api?.cueDeliveries).toEqual([]);
    uninstall?.();
  });

  it('cue delivery 注销只移除自己的来源，避免旧 effect 清掉新实例', () => {
    const uninstall = installStageDebug();
    const first = () => [{
      intentId: 'first', sceneId: 'scene', kind: 'pose', channels: ['body'],
      status: 'accepted' as const, at: 1,
    }];
    const second = () => [{ ...first()[0]!, intentId: 'second' }];
    const unregisterFirst = registerStageCueDeliveries(first);
    const unregisterSecond = registerStageCueDeliveries(second);
    const api = (window as Window & {
      __stageDebug?: { cueDeliveries: ReadonlyArray<{ intentId: string }> };
    }).__stageDebug;
    unregisterFirst();
    expect(api?.cueDeliveries[0]?.intentId).toBe('second');
    unregisterSecond();
    expect(api?.cueDeliveries).toEqual([]);
    uninstall?.();
  });

  it('__petDebug.session 读取注册的会话快照', () => {
    performanceSession.begin('show.pet');
    const uninstall = installPetScriptDebug(
      {
        getActive: () => [],
        getLog: () => [],
        getSeed: () => 7,
      },
      [],
    );
    registerPetSessionSnapshot(() => performanceSession.snapshot());

    const api = (window as Window & { __petDebug?: { session: { sceneId: string | null } | null } })
      .__petDebug;
    expect(api?.session?.sceneId).toBe('show.pet');

    uninstall?.();
  });
});
