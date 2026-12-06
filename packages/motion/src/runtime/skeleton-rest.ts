import type { BoneQuat } from '../contracts';

/** 只读骨骼适配器；返回读取结果或 false/缺失 */
export interface RestBoneReader {
  read(name: string, out: BoneQuat): BoneQuat | boolean;
}

export interface RestCaptureOptions {
  /** 必须显式为 true；普通 capture 只在 REST 尚未初始化时捕获 */
  rebuild?: boolean;
}

/** 四元数最短路径角差（弧度）；不依赖 three，可在纯函数/CI 中使用 */
export function quaternionAngle(a: BoneQuat, b: BoneQuat): number {
  const normA = Math.hypot(a.x, a.y, a.z, a.w);
  const normB = Math.hypot(b.x, b.y, b.z, b.w);
  if (normA < 1e-12 || normB < 1e-12) return 0;
  const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w) / (normA * normB);
  return 2 * Math.acos(Math.min(1, Math.max(-1, dot)));
}

/**
 * 只在首次初始化或显式 rebuild 时写入 REST。
 * 返回 true 表示本次真的更新了基准；静默忽略高频 recapture 是有意设计。
 */
export function captureRestOnce(
  store: Map<string, BoneQuat>,
  reader: RestBoneReader,
  names: Iterable<string>,
  options: RestCaptureOptions = {},
): boolean {
  if (store.size > 0 && options.rebuild !== true) return false;
  const scratch: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
  for (const name of names) {
    if (!reader.read(name, scratch)) continue;
    const snapshot = store.get(name) ?? { x: 0, y: 0, z: 0, w: 1 };
    snapshot.x = scratch.x;
    snapshot.y = scratch.y;
    snapshot.z = scratch.z;
    snapshot.w = scratch.w;
    store.set(name, snapshot);
  }
  return true;
}

/** 当前姿态相对 REST 的最大角差；用于 capture 审计与时序回归 */
export function maxRestDrift(
  rest: ReadonlyMap<string, BoneQuat>,
  reader: RestBoneReader,
  names: Iterable<string> = rest.keys(),
): number {
  const scratch: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
  let max = 0;
  for (const name of names) {
    const expected = rest.get(name);
    if (!expected || !reader.read(name, scratch)) continue;
    max = Math.max(max, quaternionAngle(expected, scratch));
  }
  return max;
}
