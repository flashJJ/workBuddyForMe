'use client';

import type { CSSProperties } from 'react';
import { BackgroundLayer } from './background-layer';
import { useBackground } from './hooks/use-background';

/** 与 PetFrameOverlay 的木相框宽度一致：背景在伪窗口内再内缩出画框 */
const FRAME_INSET = 7;

export interface PetBackgroundRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * v4.4 M4：桌宠窗独立背景；默认 none，保持窗口透明。
 * v4.4 M6：有背景时内缩出画框宽度，并裁成圆角，与木相框对齐。
 * 真机修复：背景画框收进真实窗口内的「伪窗口」区域（约半窗、贴合 VRM），
 * 不再铺满为尾巴放大的整个 Electron 窗口。
 */
export function PetBackground({ rect }: { rect?: PetBackgroundRect | null } = {}) {
  const view = useBackground('pet');
  const framed = view.resolved.kind !== 'none';
  if (!framed) {
    return <BackgroundLayer view={view} testId="pet-background" className="absolute inset-0" />;
  }
  if (rect && rect.width > 0 && rect.height > 0) {
    const style: CSSProperties = {
      position: 'absolute',
      left: rect.x + FRAME_INSET,
      top: rect.y + FRAME_INSET,
      width: Math.max(0, rect.width - FRAME_INSET * 2),
      height: Math.max(0, rect.height - FRAME_INSET * 2),
    };
    return (
      <BackgroundLayer
        view={view}
        testId="pet-background"
        className="overflow-hidden rounded-[15px]"
        style={style}
      />
    );
  }
  return (
    <BackgroundLayer
      view={view}
      testId="pet-background"
      className="absolute inset-[7px] rounded-[15px]"
    />
  );
}
