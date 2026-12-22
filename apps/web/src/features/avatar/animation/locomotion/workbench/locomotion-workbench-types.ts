/** v7.8 Task 2/3：隔离步态工装的公开契约（从 locomotion-workbench.ts 拆出守行数门禁） */

export const GAIT_WORKBENCH_SCHEMA = '7.8-gait-workbench-v1';

export interface GaitWorkbenchRenderBridge {
  /** 控制器已消耗的模拟时钟；用于对齐产品 30fps 更新而无重复渲染。 */
  elapsed(): number | null;
  /** 把 normalized 姿态同步到 raw/springbone（vrm.update(0)）。 */
  update(dt: number): void;
  render(): void;
}

export interface GaitWorkbenchSnapshot {
  schema: typeof GAIT_WORKBENCH_SCHEMA;
  active: boolean;
  applyMode: 'additive:false-baseline-reset';
  frameCount: number;
  atSeconds: number | null;
  phase: number | null;
  speed: number | null;
  yaw: number | null;
  degradedFrames: number;
  errors: number;
  lastDegradedReason: string | null;
  kneeBendDeg: { left: number | null; right: number | null };
  rest: {
    hashBefore: string | null; hashNow: string | null; hashAfter: string | null;
    beforeEqualsNow: boolean | null; unchanged: boolean | null;
  };
  baselineRestored: boolean | null;
  touchedBones: number;
  support: { left: boolean; right: boolean } | null;
  renderMode: 'default' | 'single-pass';
  compatibility: {
    upperBodyYielded: boolean;
    activeStubs: string[];
    ownedBones: string[];
  };
}
