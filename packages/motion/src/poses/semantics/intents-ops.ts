/**
 * 手臂意图纯运算：插值 / 镜像与掌心法线（从 intents.ts 拆出，原路径 re-export）。
 */
import type { ArmIntent, ArmPair, ArmVec } from '../../contracts';

/** v6.6：两对手臂意图按 t 插值，供动作过渡段使用（纯数据，不含求解） */
export function lerpArmPair(from: ArmPair, to: ArmPair, t: number): ArmPair {
  const mix = (a: ArmVec, b: ArmVec): ArmVec => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const mixIntent = (a: ArmIntent, b: ArmIntent): ArmIntent => {
    const palm = a.palm && b.palm ? mix(a.palm, b.palm) : a.palm ?? b.palm;
    return {
      upper: mix(a.upper, b.upper),
      lower: mix(a.lower, b.lower),
      ...(palm ? { palm } : {}),
    };
  };
  return { left: mixIntent(from.left, to.left), right: mixIntent(from.right, to.right) };
}

/** v6.6：左右镜像意图，避免新增动作时手抄两份数值漂移 */
export function mirrorIntent(intent: ArmIntent): ArmIntent {
  const flip = (v: ArmVec): ArmVec => [-v[0], v[1], v[2]];
  return {
    upper: flip(intent.upper),
    lower: flip(intent.lower),
    ...(intent.palm ? { palm: flip(intent.palm) } : {}),
  };
}

/** 掌心朝身体中线（左右镜像），略向前 */
export function palmInward(side: 'left' | 'right'): ArmVec {
  return [side === 'left' ? -1 : 1, 0, 0.35];
}
