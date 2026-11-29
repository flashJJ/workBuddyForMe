/**
 * 道具自身动画采样（S5）：纯时间函数，不依赖 three/DOM。
 *
 * 全部按 4.8s 循环，输出局部旋转与液体透明度；
 * 运行时由 `VrmPropLayer.update(dt)` 与角色动画共用同一个 dt 推进。
 */
export type PropAnimationId = 'pour' | 'flip' | 'strum' | 'write' | 'raise' | 'wipe';

export interface PropAnimationFrame {
  /** 绕局部 X 的倾倒角（弧度） */
  rootX: number;
  /** 绕局部 Z 的倾倒角（弧度） */
  rootZ: number;
  /** 书本封面枢轴绕 Y 的开合角（弧度，0 = 合上） */
  coverY: number;
  /** 倒水流柱透明度 0..1 */
  streamOpacity: number;
}

export const PROP_ANIMATION_MS = 4800;

const EMPTY: PropAnimationFrame = { rootX: 0, rootZ: 0, coverY: 0, streamOpacity: 0 };

export function samplePropAnimation(
  id: PropAnimationId,
  elapsedMs: number,
): PropAnimationFrame {
  const cycle = ((elapsedMs % PROP_ANIMATION_MS) + PROP_ANIMATION_MS) % PROP_ANIMATION_MS;
  const t = cycle / PROP_ANIMATION_MS;
  if (id === 'pour') {
    // 0 → 1 → 0：前半个周期倾倒，后半个周期回正
    const wave = Math.sin(t * Math.PI);
    const amount = wave * wave;
    return {
      rootX: 0.18 * amount,
      rootZ: 0.55 * amount,
      coverY: 0,
      streamOpacity: 0.55 * amount,
    };
  }
  if (id === 'flip') {
    // 70% 的时间开合一次，剩下 30% 保持合上
    const open = t < 0.7 ? Math.sin((t / 0.7) * Math.PI) : 0;
    return { rootX: 0, rootZ: 0, coverY: -1.2 * open, streamOpacity: 0 };
  }
  if (id === 'strum') {
    // 四拍扫弦：手腕小幅快速摆动，整段首尾回正
    const strum = Math.sin(t * Math.PI * 8) * Math.sin(t * Math.PI);
    return { rootX: 0.12 * strum, rootZ: 0.06 * strum, coverY: 0, streamOpacity: 0 };
  }
  if (id === 'write') {
    // 三次落笔：笔尖轻微左右移动，保持微微前倾
    const stroke = Math.sin(t * Math.PI * 6);
    return { rootX: -0.1, rootZ: 0.16 * stroke, coverY: 0, streamOpacity: 0 };
  }
  if (id === 'raise') {
    // 抬起 → 保持 → 放下（半周期抬到最高）
    const lift = Math.sin(t * Math.PI);
    return { rootX: -0.35 * lift, rootZ: 0, coverY: 0, streamOpacity: 0 };
  }
  if (id === 'wipe') {
    // 两次擦拭：左右扫动，幅度略大
    const sweep = Math.sin(t * Math.PI * 4);
    return { rootX: 0.06, rootZ: 0.4 * sweep, coverY: 0, streamOpacity: 0 };
  }
  return EMPTY;
}
