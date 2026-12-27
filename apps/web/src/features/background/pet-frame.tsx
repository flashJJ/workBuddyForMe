'use client';

import type { CSSProperties } from 'react';
import { useBackground } from './hooks/use-background';
import { PET_FRAME_PADDING, resolvePetFrameRadii } from './resolve';

/** 画框宽度（与背景内缩保持一致） */
export { PET_FRAME_PADDING };

export interface PetFrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * v4.4 M6：桌宠窗木相框特效。
 * 仅在配置了背景时出现；纯 CSS 渐变木纹，不引入图片资源。
 * z-[15]：盖住角色画布与命中盒，但低于字幕（z-20）与菜单（z-50）。
 * 真机修复：传 rect 时木框画在真实窗口内的伪窗口区域，而不是铺满整窗。
 */
export function PetFrameOverlay({ rect }: { rect?: PetFrameRect | null } = {}) {
  const view = useBackground('pet');
  if (view.resolved.kind === 'none') return null;

  const size = rect && rect.width > 0 && rect.height > 0 ? rect : null;
  const frameStyle: CSSProperties | undefined = size
    ? { left: size.x, top: size.y, width: size.width, height: size.height }
    : undefined;
  const { outer: outerRadius, inner: innerRadius } = resolvePetFrameRadii(size?.width ?? null);

  return (
    <div
      className={`pointer-events-none absolute z-[15] ${size ? '' : 'inset-0'}`}
      style={frameStyle}
      data-testid="pet-frame"
      aria-hidden="true"
    >
      <div
        className="absolute inset-0"
        style={{ boxShadow: '0 10px 28px rgba(0, 0, 0, 0.35)', borderRadius: outerRadius }}
      />
      <div
        className="absolute inset-0"
        style={{
          padding: PET_FRAME_PADDING,
          borderRadius: outerRadius,
          background:
            'linear-gradient(135deg, #a97649 0%, #6b4527 28%, #8f5f38 52%, #4e3018 78%, #9c6a3f 100%)',
          WebkitMask:
            'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
          WebkitMaskComposite: 'xor',
          maskComposite: 'exclude',
        }}
      />
      <div className="absolute inset-0 ring-1 ring-white/10" style={{ borderRadius: outerRadius }} />
      <div
        className="absolute rounded-[15px] ring-1 ring-black/40"
        style={{ inset: 7, borderRadius: innerRadius }}
      />
    </div>
  );
}
