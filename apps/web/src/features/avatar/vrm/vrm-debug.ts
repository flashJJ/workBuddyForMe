'use client';

import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { VrmController } from './vrm-controller';
import type { VrmFitResult } from './vrm-fit';
import {
  setBehaviorDebugSource,
  type BehaviorDebugSnapshot,
} from '../animation/observability';
import type { VrmPoseTrace } from './vrm-pose-trace';
import { setDevAttentionTarget } from '../performance/attention/dev-screen-store';

/** GPU 资源计数（换模型后应回到基线） */
interface VrmResourceSnapshot {
  geometries: number;
  textures: number;
  programs: number;
}

/** 调试探针读取的控制器内部状态（私有字段的只读视图：显式形状替代 any 穿透） */
interface VrmDebugInternal {
  interaction?: { currentPhase?: unknown };
  mixer?: {
    idleClipName?: string | null;
    poolSize?: number;
    hasGesture?: boolean;
    isHolding?: boolean;
    currentClipName?: string | null;
  };
  pose?: {
    scriptMotion?: string | null;
    armIntentDebug?: unknown;
    behaviorDebug?: BehaviorDebugSnapshot;
  };
  props?: { debug?: unknown };
  frameDebug?: unknown;
}

/** dev 调试钩子（window.__vrmDebug）暴露的形状 */
export interface VrmDebugProbe {
  three: typeof THREE;
  vrm: VRM;
  camera: THREE.PerspectiveCamera;
  controller: VrmController;
  pool: THREE.AnimationClip[];
  fit: VrmFitResult | null;
  /** P4-2：renderer.info 快照，用于换模型/卸载后的回收审计 */
  resources: () => VrmResourceSnapshot;
  state: () => Record<string, unknown>;
  /** T9.2：手动开启的姿态基准环形记录；CDP 用 probe.trace.snapshot() 导出 */
  trace: VrmPoseTrace;
  /** v7.7：仅 dev/CDP 的 yaw 注意力注入；不开放网页任意 IPC。 */
  setAttentionYaw(yaw: number, options?: { ttlMs?: number; generation?: number; attentionId?: string }): boolean;
  setAttentionScreenPoint?(point: { x: number; y: number; displayId: string; geometryVersion: number; scaleFactor?: number }, options?: { ttlMs?: number; generation?: number }): boolean;
  clearAttention(): void;
  /** v7.7 TR-1.6：仅 dev/CDP 的 root yaw 注入；null 清除。 */
  setRootYawDebug(yaw: number | null): boolean;
  spatialDebug(): Record<string, unknown>;
  /** v7.71 U2-2：可选 pet directive 只读快照（由 pet 窗安装）。 */
  directives(): unknown;
}

/** 仅 dev：安装 MCP/CDP 可读的运行时探针；生产环境返回 null */
export function installVrmDebugProbe(
  vrm: VRM,
  camera: THREE.PerspectiveCamera,
  controller: VrmController,
  pool: THREE.AnimationClip[],
  host: HTMLElement,
  getResources?: () => VrmResourceSnapshot,
): VrmDebugProbe | null {
  if (process.env.NODE_ENV === 'production') return null;
  let attentionGeneration = 0;
  const probe: VrmDebugProbe = {
    three: THREE,
    vrm,
    camera,
    controller,
    pool,
    fit: null,
    resources: getResources ?? (() => ({ geometries: 0, textures: 0, programs: 0 })),
    trace: controller.poseTrace,
    setAttentionYaw: (yaw, options = {}) => {
      if (!Number.isFinite(yaw) || Math.abs(yaw) > Math.PI * 2) return false;
      const now = Date.now();
      attentionGeneration = Math.max(attentionGeneration + 1, options.generation ?? 0);
      const ttlMs = Math.max(1, Math.min(3_600_000, options.ttlMs ?? 60_000));
      return controller.setAttentionTarget({
        kind: 'yaw', source: 'debug', attentionId: options.attentionId ?? `debug-yaw-${attentionGeneration}`,
        generation: attentionGeneration, yaw, observedAt: now, expiresAt: now + ttlMs,
      });
    },
    setAttentionScreenPoint: (point, options = {}) => {
      const scaleFactor = point.scaleFactor ?? 1;
      if (![point.x, point.y].every(Number.isFinite) || !point.displayId ||
          !Number.isSafeInteger(point.geometryVersion) || point.geometryVersion < 0 ||
          !Number.isFinite(scaleFactor) || scaleFactor <= 0) return false;
      const now = Date.now();
      const generation = Math.max(attentionGeneration + 1, options.generation ?? 0);
      attentionGeneration = generation;
      const ttlMs = Math.max(1, Math.min(3_600_000, options.ttlMs ?? 60_000));
      setDevAttentionTarget({
        kind: 'screen-point', source: 'debug', attentionId: `debug-screen-${generation}`,
        generation, observedAt: now, expiresAt: now + ttlMs,
        point: { x: point.x, y: point.y, displayId: point.displayId, geometryVersion: point.geometryVersion,
          space: 'dipGlobal', scaleFactor, observedAt: now },
      });
      return true;
    },
    clearAttention: () => { setDevAttentionTarget(null); controller.clearAttention(); },
    setRootYawDebug: (yaw) => {
      if (yaw !== null && (!Number.isFinite(yaw) || Math.abs(yaw) > Math.PI * 2)) return false;
      return controller.setDevRootYaw(yaw);
    },
    spatialDebug: () => controller.spatialDebug(),
    directives: () => {
      const api = (window as Window & {
        __petDirectiveDebug?: { snapshot(): unknown };
      }).__petDirectiveDebug;
      return api?.snapshot() ?? null;
    },
    state: () => {
      const internal = controller as unknown as VrmDebugInternal;
      return {
        scale: vrm.scene.scale.toArray(),
        pos: vrm.scene.position.toArray(),
        cam: camera.position.toArray(),
        host: [host.offsetWidth, host.offsetHeight],
        phase: internal.interaction?.currentPhase ?? null,
        idle: internal.mixer?.idleClipName ?? null,
        poolSize: internal.mixer?.poolSize ?? 0,
        gesture: Boolean(internal.mixer?.hasGesture),
        holding: Boolean(internal.mixer?.isHolding),
        clip: internal.mixer?.currentClipName ?? null,
        scriptMotion: internal.pose?.scriptMotion ?? null,
        /** v6.1：本帧缺失手臂意图的姿势 id（null = 全部命中意图/执行器） */
        armIntent: internal.pose?.armIntentDebug ?? null,
        props: internal.props?.debug ?? null,
        seat: controller.seatDebug,
        frames: internal.frameDebug ?? null,
        faceAway: Boolean((controller as unknown as { faceAway?: boolean }).faceAway),
        ambient:
          (controller as unknown as { ambient?: { debug?: unknown } }).ambient?.debug ?? null,
        trace: controller.poseTrace.status(),
      };
    },
  };
  (window as unknown as Record<string, unknown>).__vrmDebug = probe;
  // v6.18：多演员舞台同页并存时，__vrmDebug 只保留最后一个；All 供 CDP 逐个排查
  const win = window as unknown as { __vrmDebugAll?: VrmDebugProbe[] };
  (win.__vrmDebugAll ??= []).push(probe);
  // v7.8 Task 2：仅 dev 的隔离步态工装入口；不进入产品循环、不改 REST。
  void import('../animation/locomotion/locomotion-workbench-global')
    .then((mod) => mod.installLocomotionWorkbenchGlobal())
    .catch(() => { /* dev-only 步态工装入口加载失败不阻断调试探针 */ });
  // T1.8：__petDebug.behaviors 的数据源（预览面板复用同一快照）
  setBehaviorDebugSource(
    () => (controller as unknown as VrmDebugInternal).pose?.behaviorDebug ?? null,
  );
  return probe;
}

export function removeVrmDebugProbe(probe: VrmDebugProbe | null): void {
  if (!probe) return;
  // v7.7 TR-1.6：移除探针时清掉 dev root yaw，避免注入值残留在后续生命周期
  probe.setRootYawDebug(null);
  const host = window as unknown as Record<string, unknown>;
  if (host.__vrmDebug === probe) {
    delete host.__vrmDebug;
    setBehaviorDebugSource(null);
  }
  const all = (host as { __vrmDebugAll?: VrmDebugProbe[] }).__vrmDebugAll;
  const index = all?.indexOf(probe) ?? -1;
  if (all && index >= 0) all.splice(index, 1);
}
