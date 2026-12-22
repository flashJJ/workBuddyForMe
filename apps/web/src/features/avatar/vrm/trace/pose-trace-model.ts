import { FINGER_SEGMENTS } from '@wbfm/motion/poses';
import type { BoneQuat } from '../../animation/contracts';
import type { NormalizedBoneRef } from '../../pose/bones';
import type { OrientationFrame } from '@wbfm/shared/schemas';

/**
 * T9.2：姿态轨迹数据模型与环形缓冲工具（从 vrm-pose-trace 拆出守行数门禁）。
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

export interface TraceEvent {
  seq: number;
  at: number;
  frame: number;
  kind: string;
  detail?: Record<string, unknown>;
}

export interface TraceBoneFrame {
  node: TraceQuat;
  base?: TraceQuat;
  frame?: TraceQuat;
}

export interface TraceFrame {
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
export const TRACKED = [
  'spine', 'neck', 'head',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  ...RIGHT_FINGERS,
];

export function quatArray(q: Readonly<BoneQuat>): TraceQuat {
  return [q.x, q.y, q.z, q.w];
}

export function nodeQuatArray(node: NormalizedBoneRef['node']): TraceQuat {
  const q = node.quaternion;
  return [q.x, q.y, q.z, q.w];
}

export function angle(a: TraceQuat, b: TraceQuat): number {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot);
}

export function pushRing<T>(items: T[], item: T, capacity: number): void {
  items.push(item);
  if (items.length > capacity) items.splice(0, items.length - capacity);
}
