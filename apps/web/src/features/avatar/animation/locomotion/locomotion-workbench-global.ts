/**
 * v7.8 Task 2：仅 dev 的 __vrmGaitWorkbench 全局入口。
 * 调用时解析 __vrmDebugAll[actor]，通过 debug probe 的 controller 运行时引用
 * 取 renderer/scene/camera 做工装专用渲染同步；不修改产品 update/render 循环。
 */
import type { VRM } from '@pixiv/three-vrm';
import { GaitWorkbench, type GaitWorkbenchRenderBridge } from './locomotion-workbench';
import type { GaitCommand, GaitProfile } from './gait-trajectory';
import type { LocomotionStubActivity } from './compat/ownership';

interface ProbeLike {
  vrm?: VRM;
  spatialDebug?: () => Record<string, unknown>;
  controller?: {
    renderer?: { render?: (scene: unknown, camera: unknown) => void };
    scene?: unknown;
    camera?: unknown;
    clock?: { elapsedTime?: number };
  };
}
interface WorkbenchHost {
  __vrmDebugAll?: ProbeLike[];
  __vrmGaitWorkbench?: Record<string, unknown>;
}

export function installLocomotionWorkbenchGlobal(): void {
  if (typeof window === 'undefined') return;
  const host = window as unknown as WorkbenchHost;
  if (host.__vrmGaitWorkbench?.schema === '7.8-gait-workbench-global-v1') return;
  const map = new Map<number, GaitWorkbench>();
  const singlePassHooks = new Map<number, {
    renderer: { render?: (scene: unknown, camera: unknown) => void };
    previous: ((scene: unknown, camera: unknown) => void) | undefined;
    hadOwn: boolean;
  }>();
  const actorOf = (options: { actor?: number } = {}) =>
    Number.isInteger(options.actor) && options.actor! >= 0 ? options.actor! : 0;
  const removeSinglePassHook = (actor: number): void => {
    const hook = singlePassHooks.get(actor);
    if (!hook) return;
    singlePassHooks.delete(actor);
    if (hook.hadOwn) hook.renderer.render = hook.previous;
    else delete hook.renderer.render;
  };
  const installSinglePassHook = (actor: number, probe: ProbeLike): boolean => {
    removeSinglePassHook(actor);
    const controller = probe.controller;
    const renderer = controller?.renderer;
    if (!renderer || typeof renderer.render !== 'function' || !controller?.scene || !controller?.camera) {
      return false;
    }
    const target = renderer as { render?: (scene: unknown, camera: unknown) => void };
    const previous = target.render;
    const hadOwn = Object.prototype.hasOwnProperty.call(renderer, 'render');
    const originalBound = previous!.bind(renderer);
    target.render = (scene: unknown, camera: unknown) => {
      const workbench = map.get(actor);
      if (workbench && typeof workbench.prepareSinglePassRender === 'function') {
        workbench.prepareSinglePassRender();
      }
      return originalBound(scene, camera);
    };
    singlePassHooks.set(actor, { renderer: target, previous, hadOwn });
    return true;
  };
  const make = (actor: number, manualStep?: boolean, singlePass?: boolean): GaitWorkbench | null => {
    const probe = host.__vrmDebugAll?.[actor] ?? null;
    if (!probe?.vrm) return null;
    const controller = probe.controller;
    const renderer = controller?.renderer;
    const originalRender = renderer && typeof renderer.render === 'function'
      ? renderer.render.bind(renderer) : null;
    const render: GaitWorkbenchRenderBridge | undefined =
      renderer && originalRender && controller?.scene && controller?.camera
        ? {
            elapsed: () => {
              const value = controller.clock?.elapsedTime;
              return typeof value === 'number' && Number.isFinite(value) ? value : null;
            },
            update: (dt: number) => { probe.vrm?.update(dt); },
            render: () => {
              (originalRender as (scene: unknown, camera: unknown) => void)(
                controller.scene, controller.camera,
              );
            },
          }
        : undefined;
    return new GaitWorkbench(probe.vrm, {
      readRest: () => {
        const spatial = typeof probe.spatialDebug === 'function' ? probe.spatialDebug() : null;
        const rest = spatial && typeof spatial === 'object' ? (spatial as Record<string, unknown>).rest : null;
        return rest && typeof rest === 'object' ? (rest as Record<string, unknown>) : null;
      },
      render,
      manualStep: manualStep === true,
      singlePass: singlePass === true,
    });
  };
  host.__vrmGaitWorkbench = {
    schema: '7.8-gait-workbench-global-v1',
    start: (options: {
      actor?: number; command?: GaitCommand; profile?: Partial<GaitProfile>;
      manualStep?: boolean; stubActivity?: LocomotionStubActivity;
      renderMode?: 'default' | 'single-pass';
    } = {}) => {
      const actor = actorOf(options);
      const existing = map.get(actor);
      if (existing) { existing.dispose(); map.delete(actor); }
      removeSinglePassHook(actor);
      const singlePass = options.renderMode === 'single-pass';
      const workbench = make(actor, options.manualStep, singlePass);
      if (!workbench) return { ok: false, reason: 'no-vrm-probe' };
      if (options.stubActivity) workbench.setStubActivity(options.stubActivity);
      map.set(actor, workbench);
      if (singlePass) {
        const probe = host.__vrmDebugAll?.[actor] ?? null;
        if (!probe || !installSinglePassHook(actor, probe)) {
          map.delete(actor);
          workbench.dispose();
          return { ok: false, reason: 'single-pass-renderer-unavailable' };
        }
      }
      if (!workbench.start(options.command ?? { speed: 0 }, options.profile ?? {})) {
        workbench.dispose();
        map.delete(actor);
        removeSinglePassHook(actor);
        return { ok: false, reason: 'start-failed' };
      }
      return { ok: true, renderMode: singlePass ? 'single-pass' : 'default', snapshot: workbench.snapshot() };
    },
    advance: (options: { actor?: number; command?: GaitCommand; dt?: number } = {}) => {
      const workbench = map.get(actorOf(options));
      const dt = typeof options.dt === 'number' && Number.isFinite(options.dt) ? options.dt : 0;
      return workbench ? workbench.advance(dt, options.command) : null;
    },
    setStubActivity: (options: { actor?: number; active?: LocomotionStubActivity } = {}) => {
      const workbench = map.get(actorOf(options));
      return workbench ? workbench.setStubActivity(options.active ?? {}) : null;
    },
    setCommand: (options: { actor?: number; command?: GaitCommand } = {}) => {
      const workbench = map.get(actorOf(options));
      return workbench && options.command ? workbench.setCommand(options.command) : false;
    },
    stop: (options: { actor?: number } = {}) => {
      const actor = actorOf(options);
      const workbench = map.get(actor);
      if (!workbench) {
        removeSinglePassHook(actor);
        return { ok: true, snapshot: null };
      }
      workbench.dispose();
      removeSinglePassHook(actor);
      const snapshot = workbench.snapshot();
      map.delete(actor);
      return { ok: true, snapshot };
    },
    snapshot: (options: { actor?: number } = {}) => {
      const workbench = map.get(actorOf(options));
      return workbench ? workbench.snapshot() : { active: false, reason: 'not-started' };
    },
  };
}
