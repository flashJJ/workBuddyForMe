'use client';

import * as React from 'react';
import type { PetVoiceState } from '@wbfm/shared/pet';
import { PetWorkBubble } from '../../pet-work-bubble';
import { PetSubtitleBubble } from '../pet-subtitle-bubble';
import { resolvePetOverlayScale, type PetStageRect } from '../content-box';
import { resolvePetSubtitle } from '../subtitle';
import type { PetStageWork } from './use-pet-stage-work';

interface PetStageSpeechOverlaysProps {
  quiet: boolean;
  work: PetStageWork;
  reduceMotion: boolean;
  voiceState: PetVoiceState;
  subtitle: string;
  performanceLine: string;
  line: string;
  workVisible: boolean;
  /** 真机修复：伪窗口矩形；气泡锚定+宽度/字号同步随假窗口缩放 */
  pseudoRect: PetStageRect;
  /** 真机修复：顶部预留（开发态剧本按钮占位），避免气泡与小档位剧本按钮重叠 */
  topInset?: number;
}

/** v7.35 M2：从 PetStage 纯搬运外迁的工作气泡与字幕气泡（渲染条件与优先级不变） */
export function PetStageSpeechOverlays({
  quiet, work, reduceMotion, voiceState, subtitle, performanceLine, line, workVisible, pseudoRect, topInset = 0,
}: PetStageSpeechOverlaysProps) {
  const hasBox = pseudoRect.width > 0 && pseudoRect.height > 0;
  const scale = resolvePetOverlayScale(pseudoRect);
  const inset = Math.max(0, Math.round(topInset));
  const workTop = hasBox ? pseudoRect.y + inset + 2 : undefined;
  const subtitleTop = hasBox ? pseudoRect.y + inset + Math.round((workVisible ? 40 : 4) * scale) : undefined;
  return (
    <>
      {!quiet && (
        <PetWorkBubble
          view={work.workView}
          mode={work.workMode}
          enabled={work.workEnabled}
          connected={work.workConnected}
          reduceMotion={reduceMotion}
          topPx={workTop}
          bounds={pseudoRect}
        />
      )}
      {/* 字幕气泡：朗读中优先显示朗读字幕（避免摸头/低语短句与语音内容错位），空闲时本地短句优先；安静模式隐藏 */}
      <PetSubtitleBubble
        text={resolvePetSubtitle({
          quiet,
          performance: performanceLine,
          speaking: voiceState === 'speaking',
          voiceSubtitle: subtitle,
          localLine: line,
        })}
        voiceState={voiceState}
        shifted={workVisible}
        topPx={subtitleTop}
        bounds={pseudoRect}
      />
    </>
  );
}

/** v7.35 M2：从 PetStage 纯搬运外迁的连续输入指示（Live2D/VRM 都可见；安静模式隐藏） */
export function PetStageTypingIndicator({
  typing,
  quiet,
  topPx,
}: {
  typing: boolean;
  quiet: boolean;
  topPx?: number;
}) {
  if (!typing || quiet) return null;
  return (
    <div
      className="pointer-events-none absolute left-1/2 top-24 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-background/85 px-2.5 py-1 shadow-sm"
      style={topPx !== undefined ? { top: topPx } : undefined}
      data-testid="pet-typing-indicator"
      aria-hidden="true"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1 w-1 animate-bounce rounded-full bg-foreground/70 motion-reduce:animate-none"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  );
}
