/** v6.0 M2：move / camera cue 的执行器（与 VRM 适配器解耦，便于单测）。 */

import {
  CameraPlan,
  facingYawFor,
  moveDurationMs,
  resolveMoveDestination,
  type CameraPreset,
  type Cue,
  type StagePoint,
} from '@wbfm/shared/schemas';
import type { CueLogEntry } from '../director';
import type { VrmCueTarget } from './contracts';

export type StageCueMove = Extract<Cue, { kind: 'move' }>;
export type StageCueCamera = Extract<Cue, { kind: 'camera' }>;

export interface StageCueHost {
  controller: VrmCueTarget;
  getPointer?: () => { x: number; y: number } | null;
  warn: (message: string, ...args: unknown[]) => void;
}

/** 单角色画布内的走位与镜头节流；按场景回收，避免互相抢停 */
export class StageCueDriver {
  private point: StagePoint = { x: 0, z: 0 };
  private readonly moveScenes = new Set<string>();
  private readonly cameraPlans = new Map<string, CameraPlan>();
  private lastCamera: CameraPreset | null = null;

  constructor(private readonly host: StageCueHost) {}

  move(cue: StageCueMove, sceneId: string, random: () => number): void {
    const controller = this.host.controller;
    if (!controller.moveStageTo) {
      this.host.warn('[VrmCueAdapter] 控制器无走位能力，跳过:', cue.to ?? cue.target);
      return;
    }
    const result = resolveMoveDestination(cue, this.point, {
      random,
      pointerX: this.host.getPointer?.()?.x ?? null,
    });
    if (!result.ok) {
      this.host.warn('[VrmCueAdapter] 走位目标非法，跳过:', result.reason);
      return;
    }
    controller.moveStageTo(result.point, {
      durationMs: moveDurationMs(cue.speed, cue.durationMs),
    });
    const yaw = facingYawFor(cue.facing, this.point, result.point);
    if (yaw !== null) controller.setStageFacing?.(yaw);
    this.point = result.point;
    this.moveScenes.add(sceneId);
    // follow 镜头在走位期间保持跟随
    if (this.lastCamera === 'follow') controller.setCamera?.('follow', {});
  }

  camera(cue: StageCueCamera, entry: CueLogEntry): void {
    const controller = this.host.controller;
    if (!controller.setCamera) {
      this.host.warn('[VrmCueAdapter] 控制器无镜头能力，跳过:', cue.preset);
      return;
    }
    let plan = this.cameraPlans.get(entry.sceneId);
    if (!plan) {
      plan = new CameraPlan();
      this.cameraPlans.set(entry.sceneId, plan);
    }
    if (!plan.request(entry.beatAt).ok) return;
    this.lastCamera = cue.preset;
    controller.setCamera(cue.preset, { target: cue.target, durationMs: cue.durationMs });
  }

  /** 场景结束：还有别的场景占用时不抢停 */
  end(sceneId: string): void {
    if (this.moveScenes.delete(sceneId) && this.moveScenes.size === 0) {
      this.host.controller.stopStageMove?.();
    }
    if (this.cameraPlans.delete(sceneId) && this.cameraPlans.size === 0) {
      this.lastCamera = null;
      this.host.controller.resetCamera?.();
    }
  }

  get currentPoint(): Readonly<StagePoint> {
    return this.point;
  }
}
