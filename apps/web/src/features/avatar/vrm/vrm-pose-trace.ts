import { FINGER_SEGMENTS } from '@wbfm/motion/poses';
import type { BoneQuat } from '../animation/contracts';
import type { Skeleton } from '../animation/skeleton';
import type { NormalizedBoneRef } from '../pose/bones';
import type { OrientationFrame } from '@wbfm/shared/schemas';

/**
 * T9.2：握伞手状态基准环形记录（仅 dev 手动 enable）。
 * 不写 console、不参与姿态决策；CDP 通过 __vrmDebugAll[i].trace 导出。
 */

export type TraceQuat = [number, number, number, number];
export type TraceEventSink = (kind: string, detail?: Record<string, unknown>) => void;

export interface TraceCameraLike {
  fov: number;
  position: { x: number; y: number; z: number };
}

export interface PoseTraceFrameMeta {
  t: number;
  dt: number;
  behavior: string | null;
  behaviorWeight?: number;
  scriptMotion: string | null;
  prop: string | null;
  hand?: 'left' | 'right' | 'both' | null;
  orientation?: OrientationFrame | null;
  sceneRotationY?: number | null;
  camera?: TraceCameraLike;
}

export interface PoseTraceOptions {
  frameCapacity?: number;
  eventCapacity?: number;
}

interface TraceEvent {
  seq: number;
  at: number;
  frame: number;
  kind: string;
  detail?: Record<string, unknown>;
}

interface TraceBoneFrame {
  node: TraceQuat;
  base?: TraceQuat;
  frame?: TraceQuat;
}

interface TraceFrame {
  seq: number;
  at: number;
  t: number;
  dt: number;
  behavior: string | null;
  scriptMotion: string | null;
  prop: string | null;
  hand: string | null;
  orientation: OrientationFrame | null;
  sceneRotationY: number | null;
  camera: [number, number, number, number] | null;
  bones: Record<string, TraceBoneFrame>;
}

const RIGHT_FINGERS = Object.values(FINGER_SEGMENTS).flatMap((segments) =>
  segments.map((segment) => `right${segment}`),
);
const TRACKED = [
  'spine', 'neck', 'head',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  ...RIGHT_FINGERS,
];

function quatArray(q: Readonly<BoneQuat>): TraceQuat {
  return [q.x, q.y, q.z, q.w];
}

function nodeQuatArray(node: NormalizedBoneRef['node']): TraceQuat {
  const q = node.quaternion;
  return [q.x, q.y, q.z, q.w];
}

function angle(a: TraceQuat, b: TraceQuat): number {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot);
}

function pushRing<T>(items: T[], item: T, capacity: number): void {
  items.push(item);
  if (items.length > capacity) items.splice(0, items.length - capacity);
}

export class VrmPoseTrace {
  private enabled = false;
  private readonly frameCapacity: number;
  private readonly eventCapacity: number;
  private frames: TraceFrame[] = [];
  private events: TraceEvent[] = [];
  private frameSeq = 0;
  private eventSeq = 0;
  private bones = new Map<string, NormalizedBoneRef>();
  private skeleton: Skeleton | null = null;
  private rest: Record<string, TraceQuat> = {};
  private lastState: Partial<Record<'behavior' | 'motion' | 'prop', string | null>> = {};
  private lastCameraKey: string | null = null;
  private lastCamera: Record<string, unknown> | null = null;

  constructor(options: PoseTraceOptions = {}) {
    this.frameCapacity = options.frameCapacity ?? 600;
    this.eventCapacity = options.eventCapacity ?? 100;
  }

  bindBones(bones: Map<string, NormalizedBoneRef>): void { this.bones = bones; }
  bindSkeleton(skeleton: Skeleton): void { this.skeleton = skeleton; }

  get active(): boolean { return this.enabled; }

  enable(): void {
    this.enabled = true;
    this.reset();
    this.captureRest();
    this.event('trace:start', { bones: TRACKED.length, frameCapacity: this.frameCapacity });
  }

  disable(): void {
    this.event('trace:stop', { frames: this.frames.length, events: this.events.length });
    this.enabled = false;
  }

  clear(): void {
    this.reset();
    if (this.enabled) {
      this.captureRest();
      this.event('trace:clear');
    }
  }

  status(): Record<string, unknown> {
    return {
      enabled: this.enabled,
      frames: this.frames.length,
      events: this.events.length,
      frameSeq: this.frameSeq,
      eventSeq: this.eventSeq,
      trackedBones: TRACKED.length,
      restCaptured: Object.keys(this.rest).length,
      frameCapacity: this.frameCapacity,
      eventCapacity: this.eventCapacity,
    };
  }

  snapshot(): Record<string, unknown> {
    return {
      status: this.status(),
      rest: this.rest,
      events: this.events,
      frames: this.frames,
    };
  }

  event(kind: string, detail?: Record<string, unknown>): void {
    if (!this.enabled) return;
    this.eventSeq += 1;
    pushRing(this.events, {
      seq: this.eventSeq,
      at: performance.now(),
      frame: this.frameSeq,
      kind,
      detail,
    }, this.eventCapacity);
  }

  /** 包一层 capture，记录 before/after；disabled 时只执行原回调。 */
  captureBase(fromFit: boolean, capture: () => void): void {
    if (!this.enabled) { capture(); return; }
    const before = this.baseSummary();
    capture();
    this.event('fit:capture-base', {
      fromFit,
      before,
      after: this.baseSummary(),
      camera: this.lastCamera,
    });
  }

  primeForFit<T>(sample: () => T): T {
    if (!this.enabled) return sample();
    this.event('fit:prime-start', { camera: this.lastCamera });
    try {
      const bounds = sample();
      this.event('fit:prime-end', { after: this.baseSummary(), camera: this.lastCamera });
      return bounds;
    } catch (error) {
      this.event('fit:prime-error', { message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  sample(meta: PoseTraceFrameMeta): void {
    if (!this.enabled || !this.skeleton) return;
    this.trackState('behavior', meta.behavior, { weight: meta.behaviorWeight });
    this.trackState('motion', meta.scriptMotion);
    this.trackState('prop', meta.prop, { hand: meta.hand ?? null });
    this.trackCamera(meta.camera);

    const bones: Record<string, TraceBoneFrame> = {};
    for (const name of TRACKED) {
      const ref = this.bones.get(name);
      if (!ref) continue;
      const base = this.skeleton.baseOf(name);
      const frame = this.skeleton.frameOf(name);
      bones[name] = {
        node: nodeQuatArray(ref.node),
        ...(base ? { base: quatArray(base) } : {}),
        ...(frame ? { frame: quatArray(frame) } : {}),
      };
    }

    this.frameSeq += 1;
    pushRing(this.frames, {
      seq: this.frameSeq,
      at: performance.now(),
      t: meta.t,
      dt: meta.dt,
      behavior: meta.behavior,
      scriptMotion: meta.scriptMotion,
      prop: meta.prop,
      hand: meta.hand ?? null,
      orientation: meta.orientation ?? null,
      sceneRotationY: meta.sceneRotationY ?? null,
      camera: meta.camera
        ? [meta.camera.fov, meta.camera.position.x, meta.camera.position.y, meta.camera.position.z]
        : null,
      bones,
    }, this.frameCapacity);
  }

  private reset(): void {
    this.frames = [];
    this.events = [];
    this.frameSeq = 0;
    this.eventSeq = 0;
    this.rest = {};
    this.lastState = {};
    this.lastCameraKey = null;
    this.lastCamera = null;
  }

  private captureRest(): void {
    this.rest = {};
    for (const name of TRACKED) {
      const ref = this.bones.get(name);
      if (ref) this.rest[name] = quatArray(ref.baseQuat);
    }
  }

  private baseSummary(): Record<string, number> | null {
    if (!this.skeleton) return null;
    let maxBaseRest = 0;
    let maxNodeBase = 0;
    for (const name of TRACKED) {
      const rest = this.rest[name];
      const base = this.skeleton.baseOf(name);
      const ref = this.bones.get(name);
      if (rest && base) maxBaseRest = Math.max(maxBaseRest, angle(rest, quatArray(base)));
      if (base && ref) maxNodeBase = Math.max(maxNodeBase, angle(quatArray(base), nodeQuatArray(ref.node)));
    }
    return { maxBaseRest, maxNodeBase };
  }

  private trackState(key: 'behavior' | 'motion' | 'prop', next: string | null, extra?: Record<string, unknown>): void {
    const previous = this.lastState[key];
    const initialActive = previous === undefined && next !== null;
    if (initialActive || (previous !== undefined && previous !== next)) {
      const action = previous == null ? `${key}:start` : next === null ? `${key}:stop` : `${key}:change`;
      this.event(action, { from: previous ?? null, to: next, initial: initialActive, ...extra });
    }
    this.lastState[key] = next;
  }

  private trackCamera(camera?: TraceCameraLike): void {
    if (!camera) return;
    const next = {
      fov: camera.fov,
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
    };
    const key = Object.values(next).map((value) => value.toFixed(5)).join(':');
    if (this.lastCameraKey && this.lastCameraKey !== key) {
      this.event('camera:change', { from: this.lastCamera, to: next });
    }
    this.lastCameraKey = key;
    this.lastCamera = next;
  }
}
