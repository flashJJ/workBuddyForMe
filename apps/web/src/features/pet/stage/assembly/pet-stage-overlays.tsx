'use client';

import * as React from 'react';
import type { PetVoiceState } from '@wbfm/shared/pet';
import { PetWorkBubble } from '../../pet-work-bubble';
import { PetSubtitleBubble } from '../pet-subtitle-bubble';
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
  /** 伪窗口顶部 Y（真实窗口坐标）；提供时工作/字幕气泡锚在伪窗口内 */
  anchorTopPx?: number;
}

/** v7.35 M2：从 PetStage 纯搬运外迁的工作气泡与字幕气泡（渲染条件与优先级不变） */
export function PetStageSpeechOverlays({
  quiet, work, reduceMotion, voiceState, subtitle, performanceLine, line, workVisible, anchorTopPx,
}: PetStageSpeechOverlaysProps) {
  const workTop = anchorTopPx !== undefined ? anchorTopPx + 2 : undefined;
  const subtitleTop = anchorTopPx !== undefined ? anchorTopPx + (workVisible ? 40 : 4) : undefined;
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
