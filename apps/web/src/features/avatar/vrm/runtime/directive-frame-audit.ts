/**
 * v7.71 U2-2：VRM 逐帧关联审计（仅 dev；生产不记录）。
 * 记录真实 frameId、当前 directive key/clip、lip 实际值、持物与 root；
 * directiveKey 与 directive resource link.requestKey 对齐，可再关联 activity/intent。
 */
export interface VrmDirectiveFrameSample {
  frameId: number | null;
  t: number;
  directiveKey: string | null;
  backend: 'vrma' | 'procedural' | null;
  clipName: string | null;
  assetId: string | null;
  scriptMotion: string | null;
  behavior: string | null;
  lip: { speaking: boolean; level: number };
  prop: { ids: string[]; pose: string | null; hand: string | null };
  root: { yaw: number | null; sceneRotationY: number | null; x: number; z: number };
}

const DEFAULT_CAPACITY = 240;

export class DirectiveFrameAudit {
  private readonly samples: VrmDirectiveFrameSample[] = [];
  private readonly capacity: number;
  readonly enabled: boolean;

  constructor(options: { capacity?: number; enabled?: boolean } = {}) {
    const requested = options.capacity ?? DEFAULT_CAPACITY;
    const capacity = Number.isFinite(requested) ? Math.floor(requested) : DEFAULT_CAPACITY;
    this.capacity = Math.max(1, Math.min(720, capacity));
    this.enabled = options.enabled ?? process.env.NODE_ENV !== 'production';
  }

  record(sample: VrmDirectiveFrameSample): void {
    if (!this.enabled) return;
    this.samples.push({
      ...sample,
      lip: { ...sample.lip },
      prop: { ...sample.prop, ids: [...sample.prop.ids] },
      root: { ...sample.root },
    });
    if (this.samples.length > this.capacity) this.samples.shift();
  }

  snapshot(): VrmDirectiveFrameSample[] {
    return this.samples.map((sample) => ({
      ...sample,
      lip: { ...sample.lip },
      prop: { ...sample.prop, ids: [...sample.prop.ids] },
      root: { ...sample.root },
    }));
  }

  clear(): void {
    this.samples.length = 0;
  }
}
