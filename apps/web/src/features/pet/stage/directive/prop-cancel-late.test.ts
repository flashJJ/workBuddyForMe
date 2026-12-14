import { describe, expect, it, vi } from 'vitest';
import {
  petPerformanceCommandSchema,
  type PetPerformanceAction,
} from '@wbfm/shared/schemas';
import { executePetDirective, type PetDirectiveEnv } from './execute';
import type { PetStagePropPlacement } from './prop-plan';

function action(input: unknown): PetPerformanceAction {
  return petPerformanceCommandSchema.parse(input) as PetPerformanceAction;
}

function setup() {
  const attachProp = vi.fn(async () => true);
  const showProp = vi.fn(async () => true);
  const useProp = vi.fn(() => true);
  const commit = vi.fn();
  const env: PetDirectiveEnv = {
    controller: { attachProp, showProp, useProp, syncStageProps: vi.fn() },
    showLine: vi.fn(),
    propPlan: {
      get: () => [] as readonly PetStagePropPlacement[],
      commit,
    },
  };
  return { env, attachProp, showProp, useProp, commit };
}

describe('U1-3 late prop completion after cancellation', () => {
  it('use 等待挂载后取消：不调用 useProp，也不提交旧计划', async () => {
    const { env, attachProp, useProp, commit } = setup();
    let cancelled = false;
    let resolveAttach: ((attached: boolean) => void) | undefined;
    attachProp.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      resolveAttach = resolve;
    }));
    env.isCancelled = () => cancelled;
    const pending = executePetDirective(
      action({ kind: 'prop', prop: 'teacup', action: 'use' }), env,
    );
    await Promise.resolve();
    cancelled = true;
    resolveAttach?.(true);
    await expect(pending).resolves.toMatchObject({ status: 'aborted', reason: 'cancelled' });
    expect(useProp).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it('hide 等待 showProp 后取消：不提交旧场景计划', async () => {
    const { env, showProp, commit } = setup();
    let cancelled = false;
    let resolveHide: ((hidden: boolean) => void) | undefined;
    showProp.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      resolveHide = resolve;
    }));
    env.isCancelled = () => cancelled;
    const pending = executePetDirective(
      action({ kind: 'prop', prop: 'table', action: 'hide' }), env,
    );
    await Promise.resolve();
    cancelled = true;
    resolveHide?.(false);
    await expect(pending).resolves.toMatchObject({ status: 'aborted', reason: 'cancelled' });
    expect(commit).not.toHaveBeenCalled();
  });
});
