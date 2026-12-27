'use client';

import type { PetVoiceState } from '@wbfm/shared/pet';
import { petOverlayPx, resolvePetOverlayScale } from './content-box';

/** 桌宠字幕气泡：本地短句（摸头/久别）优先于语音中继字幕 */
export function PetSubtitleBubble({
  text,
  voiceState,
  shifted,
  topPx,
  bounds,
}: {
  text: string;
  voiceState: PetVoiceState;
  shifted: boolean;
  /** 真机修复：按伪窗口顶部锚定（迷你尺寸时气泡不再飘在真实大窗顶部） */
  topPx?: number;
  /** 真机修复：伪窗口矩形；字幕宽度/字号随假窗口同步缩放 */
  bounds?: { x: number; y: number; width: number; height: number } | null;
}) {
  if (!text.trim()) return null;
  const hasBounds = Boolean(bounds && bounds.width > 0 && bounds.height > 0);
  const scale = resolvePetOverlayScale(bounds);
  const bubbleStyle = hasBounds && bounds
    ? {
        maxWidth: Math.max(72, Math.round(bounds.width - 8)),
        fontSize: petOverlayPx(14, bounds, 10),
        padding: `${Math.max(4, Math.round(6 * scale))}px ${Math.max(6, Math.round(12 * scale))}px`,
      }
    : undefined;
  return (
    <div
      className={`pointer-events-none absolute flex justify-center ${
        hasBounds ? 'px-1' : `inset-x-0 px-4 ${topPx === undefined ? (shifted ? 'top-[18%]' : 'top-[4%]') : ''}`
      }`}
      style={
        hasBounds && bounds
          ? { left: bounds.x, top: topPx ?? bounds.y + 4, width: bounds.width }
          : topPx !== undefined ? { top: topPx } : undefined
      }
    >
      <div
        className="line-clamp-3 max-w-[85%] break-words rounded-xl border border-border/50 bg-background/85 px-3 py-1.5 text-center leading-relaxed text-foreground shadow-sm backdrop-blur-sm"
        style={bubbleStyle}
        data-testid="pet-subtitle"
        data-voice-state={voiceState}
      >
        {text}
      </div>
    </div>
  );
}
