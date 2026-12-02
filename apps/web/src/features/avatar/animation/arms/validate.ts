/**
 * v6.1 T3.1：手臂意图的组合校验（L0 约束层的世界方向补充）。
 *
 * 单轴欧拉限位拦不住「三段都合法但组合反关节」的情况；
 * 这里直接检查意图三元组的组合语义：肘屈曲范围、掌心法线是否退化。
 * 供单测与离线审计脚本复用，运行时不做逐帧校验。
 */

import type { ArmPair, ArmVec } from '@wbfm/motion/poses';

export type ArmSide = 'left' | 'right';
export type ArmIssueKind = 'direction' | 'elbow' | 'palm';

export interface ArmIntentIssue {
  poseId: string;
  side: ArmSide;
  kind: ArmIssueKind;
  /** 观测值：肘屈曲/掌心夹角为弧度，零向量为 0 */
  value: number;
  message: string;
}

const DEG = Math.PI / 180;
/**
 * 肘屈曲（两段方向的夹角）：0° = 完全伸直（指向/伸懒腰），150° 为人体上限。
 * 该角度无符号，无法表达「反向肘」；反向由方向向量语义与三模型审计兜底。
 */
export const ELBOW_MIN = 0;
export const ELBOW_MAX = 150 * DEG;
/** 掌心法线与前臂夹角余弦上限：接近平行时 orientPalm 投影退化，滚腕会抖 */
export const PALM_PARALLEL_LIMIT = 0.92;

function length(v: ArmVec): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function angleBetween(a: ArmVec, b: ArmVec): number {
  const la = length(a);
  const lb = length(b);
  if (la < 1e-6 || lb < 1e-6) return 0;
  const cosine = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, cosine)));
}

/** 校验一条手臂意图；返回空数组表示组合合法 */
export function validateArmIntent(
  poseId: string,
  side: ArmSide,
  intent: ArmPair['left'],
): ArmIntentIssue[] {
  const issues: ArmIntentIssue[] = [];
  const { upper, lower, palm } = intent;
  if (length(upper) < 1e-6 || length(lower) < 1e-6) {
    issues.push({ poseId, side, kind: 'direction', value: 0, message: '手臂方向向量为零' });
    return issues;
  }
  const elbow = angleBetween(upper, lower);
  if (elbow < ELBOW_MIN || elbow > ELBOW_MAX) {
    issues.push({
      poseId,
      side,
      kind: 'elbow',
      value: elbow,
      message: `肘屈曲 ${(elbow / DEG).toFixed(1)}° 超出 ${ELBOW_MIN}–${ELBOW_MAX / DEG}°`,
    });
  }
  if (palm) {
    const palmAngle = angleBetween(palm, lower);
    if (Math.abs(Math.cos(palmAngle)) > PALM_PARALLEL_LIMIT) {
      issues.push({
        poseId,
        side,
        kind: 'palm',
        value: palmAngle,
        message: `掌心法线与前臂夹角 ${(palmAngle / DEG).toFixed(1)}° 过小，滚腕投影退化`,
      });
    }
  }
  return issues;
}

/** 批量校验整张姿势意图表 */
export function validateArmIntents(
  intents: Readonly<Record<string, ArmPair>>,
): ArmIntentIssue[] {
  const issues: ArmIntentIssue[] = [];
  for (const [poseId, pair] of Object.entries(intents)) {
    issues.push(...validateArmIntent(poseId, 'left', pair.left));
    issues.push(...validateArmIntent(poseId, 'right', pair.right));
  }
  return issues;
}
