// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { createDirectiveActivity, DirectiveActivityRegistry } from './pet-directive-registry';
import { installPetDirectiveDebug, type PetDirectiveDebugApi } from './debug';

const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };

afterEach(() => {
  delete (window as unknown as { __petDirectiveDebug?: unknown }).__petDirectiveDebug;
  vi.unstubAllEnvs();
});

describe('pet directive readonly debug snapshot', () => {
  it('投影 root/wire/owner/generation/channels 与 session claims，不暴露控制器', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const session = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(session);
    const activity = createDirectiveActivity({
      requestId: 'root-1', wireRequestId: 'a1', intentId: 'intent-1', activityId: 'act-1',
      channels: ['body'], generation: 3, serial: 7,
    });
    registry.register(activity);
    const uninstall = installPetDirectiveDebug(registry, session);
    const snapshot = debugWindow.__petDirectiveDebug?.snapshot();
    expect(snapshot).toMatchObject({
      scope: 'pet-directive', generation: 0,
      activities: [{
        requestId: 'root-1', wireRequestId: 'a1', intentId: 'intent-1', activityId: 'act-1',
        owner: activity.owner, generation: 3, serial: 7, channels: ['body'],
      }],
    });
    expect(snapshot?.session.claims).toHaveLength(1);
    expect(JSON.stringify(snapshot)).not.toContain('AbortController');
    expect(Object.keys(snapshot?.activities[0] ?? {})).not.toContain('controller');
    uninstall();
    expect(debugWindow.__petDirectiveDebug).toBeUndefined();
  });

  it('生产默认不安装；E2E opt-in 可安装且卸载保留旧值', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const session = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(session);
    const previous = { snapshot: () => ({ old: true }) } as unknown as PetDirectiveDebugApi;
    debugWindow.__petDirectiveDebug = previous;
    const uninstall = installPetDirectiveDebug(registry, session);
    expect(debugWindow.__petDirectiveDebug).toBe(previous);
    uninstall();
    expect(debugWindow.__petDirectiveDebug).toBe(previous);
  });
});
