'use client';

import * as React from 'react';
import type { PetVoiceState } from '@wbfm/shared/pet';
import { useI18n } from '@/lib/i18n/use-i18n';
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
  scale,
}: {
  typing: boolean;
  quiet: boolean;
  topPx?: number;
  /** v7.66：随伪窗口浮层缩放同步字号 */
  scale?: number;
}) {
  const { t } = useI18n();
  if (!typing || quiet) return null;
  const fontSize = Math.max(8.5, Math.round(11 * (scale && scale > 0 ? scale : 1) * 10) / 10);
  return (
    <div
      className="pointer-events-none absolute left-1/2 top-24 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-primary/30 bg-background/92 px-2.5 py-1 shadow-md backdrop-blur-sm"
      style={topPx !== undefined ? { top: topPx, fontSize } : { fontSize }}
      data-testid="pet-typing-indicator"
      aria-hidden="true"
    >
      <span className="flex items-end gap-[2px]">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="w-[3px] animate-bounce rounded-full bg-primary/80 motion-reduce:animate-none"
            style={{ height: 5 + i * 2, animationDelay: `${i * 110}ms` }}
          />
        ))}
      </span>
      <span className="font-medium leading-none text-foreground/85">{t('pet.typing.indicator')}</span>
      <span className="animate-pulse leading-none text-primary/70 motion-reduce:animate-none">✦</span>
    </div>
  );
}
