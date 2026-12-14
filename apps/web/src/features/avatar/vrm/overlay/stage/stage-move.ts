import { moveProgress, sampleStagePoint, type StagePoint } from '@wbfm/shared/schemas';

/**
 * v6.0 M2：画布内走位状态机（纯数据）。
 *
 * 只负责「从 A 平滑走到 B」，不碰相机/骨骼；每帧由 VrmPoseLayer 推进并写 scene.position。
 */
export interface StageMoveScene {
  position: { x: number; z: number };
}

export interface StageMoveBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export class VrmStageMove {
  private from: StagePoint = { x: 0, z: 0 };
  private target: StagePoint = { x: 0, z: 0 };
  private current: StagePoint = { x: 0, z: 0 };
  private elapsedMs = 0;
  private durationMs = 0;
  private baseX = 0;
  private bounds: StageMoveBounds | null = null;
  /** 每次新移动/停止递增；旧指令不得停止后来者的移动。 */
  private revision = 0;

  /** 桌宠等窄窗口：所有内部走位（含座椅走近）都必须夹在可视范围内。 */
  setBounds(bounds: StageMoveBounds | null): void {
    this.bounds = bounds;
    this.from = this.clamp(this.from);
    this.target = this.clamp(this.target);
    this.current = this.clamp(this.current);
  }

  /** 取景后记录基准 x；走位偏移叠加在它上面 */
  captureBasePosition(x: number): void {
    this.baseX = x;
  }

  moveTo(target: StagePoint, durationMs = 1200): void {
    if (!Number.isFinite(target.x) || !Number.isFinite(target.z)) return;
    this.revision += 1;
    this.from = { ...this.current };
    this.target = this.clamp(target);
    this.elapsedMs = 0;
    this.durationMs = Math.max(0, durationMs);
    if (this.durationMs === 0) this.current = { ...this.target };
  }

  /** 停在当前位置，不回到原点 */
  stop(): void {
    this.revision += 1;
    this.from = { ...this.current };
    this.target = { ...this.current };
    this.elapsedMs = 0;
    this.durationMs = 0;
  }

  update(dtMs: number): Readonly<StagePoint> {
    if (this.durationMs > 0) {
      this.elapsedMs = Math.min(this.durationMs, this.elapsedMs + Math.max(0, dtMs));
      const progress = moveProgress(this.elapsedMs, this.durationMs);
      this.current = sampleStagePoint(this.from, this.target, progress);
      if (progress >= 1) this.durationMs = 0;
    }
    return this.current;
  }

  /** 推进并写回场景 x/z；z 向观众只取 0.4 倍，避免贴近相机裁切 */
  apply(scene: StageMoveScene, dtMs: number): void {
    const point = this.update(dtMs);
    scene.position.x = this.baseX + point.x;
    scene.position.z = point.z * 0.4;
  }

  get point(): Readonly<StagePoint> {
    return this.current;
  }

  get moving(): boolean {
    return this.durationMs > 0;
  }

  get currentRevision(): number { return this.revision; }

  stopIfRevision(revision: number): boolean {
    if (this.revision !== revision) return false;
    this.stop();
    return true;
  }

  private clamp(point: StagePoint): StagePoint {
    if (!this.bounds) return { ...point };
    return {
      x: Math.min(this.bounds.maxX, Math.max(this.bounds.minX, point.x)),
      z: Math.min(this.bounds.maxZ, Math.max(this.bounds.minZ, point.z)),
    };
  }
}
