'use client';

import type { PetVoiceState } from '@wbfm/shared/pet';

/** 桌宠字幕气泡：本地短句（摸头/久别）优先于语音中继字幕 */
export function PetSubtitleBubble({
  text,
  voiceState,
  shifted,
  topPx,
}: {
  text: string;
  voiceState: PetVoiceState;
  shifted: boolean;
  /** 真机修复：按伪窗口顶部锚定（迷你尺寸时气泡不再飘在真实大窗顶部） */
  topPx?: number;
}) {
  if (!text.trim()) return null;
  return (
    <div
      className={`pointer-events-none absolute inset-x-0 flex justify-center px-4 ${
        topPx === undefined ? (shifted ? 'top-[18%]' : 'top-[4%]') : ''
      }`}
      style={topPx !== undefined ? { top: topPx } : undefined}
    >
      <div
        className="line-clamp-3 max-w-[85%] break-words rounded-xl border border-border/50 bg-background/85 px-3 py-1.5 text-center text-sm leading-relaxed text-foreground shadow-sm backdrop-blur-sm"
        data-testid="pet-subtitle"
        data-voice-state={voiceState}
      >
        {text}
      </div>
    </div>
  );
}
