'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { PetUiRect } from '../hit-proxy';
import { petOverlayPx, resolvePetOverlayScale, type PetStageRect } from '../content-box';
import type { PetProposalView } from './use-pet-proposal';

export interface PetProposalCardProps {
  proposal: PetProposalView;
  onAccept: () => void;
  onDecline: () => void;
  onNext: () => void;
  onDismiss: () => void;
  /** 上报卡片矩形给穿透命中，保证按钮在透明窗里可点击 */
  onRectChange?: (rect: PetUiRect | null) => void;
  /** 真机修复：伪窗口矩形；消息窗宽度/字号/位置随假窗口同步，不再越出假窗口被裁切 */
  bounds?: PetStageRect | null;
}

/** v7.12 桌宠第一人称征询卡：不抢键盘、不挡对话，用户同意后才执行动作 */
export function PetProposalCard({
  proposal,
  onAccept,
  onDecline,
  onNext,
  onDismiss,
  onRectChange,
  bounds,
}: PetProposalCardProps) {
  const { t } = useI18n();
  const cardRef = React.useRef<HTMLDivElement>(null);
  const candidate = proposal.candidate;
  const hasBounds = Boolean(bounds && bounds.width > 0 && bounds.height > 0);
  const scale = resolvePetOverlayScale(bounds);
  const fontSize = hasBounds ? petOverlayPx(12, bounds, 9) : undefined;
  const smallFont = hasBounds ? petOverlayPx(11, bounds, 8.5) : undefined;
  const cardWidth = hasBounds && bounds ? Math.max(96, Math.min(244, bounds.width - Math.round(10 * scale))) : 244;
  const wrapStyle = hasBounds && bounds
    ? {
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: bounds.height,
        paddingBottom: Math.max(6, Math.round(bounds.height * 0.05)),
      }
    : undefined;
  const cardStyle = {
    width: cardWidth,
    ...(fontSize ? { fontSize } : {}),
    ...(hasBounds ? { padding: Math.max(6, Math.round(10 * scale)) } : {}),
    ...(hasBounds && bounds ? { maxHeight: Math.max(80, bounds.height - 12), overflowY: 'auto' as const } : {}),
  };
  const buttonStyle = smallFont ? { fontSize: smallFont } : undefined;

  React.useLayoutEffect(() => {
    if (!onRectChange) return;
    const el = cardRef.current;
    if (!el) return;
    const report = () => {
      const rect = el.getBoundingClientRect();
      onRectChange({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    };
    report();
    return () => onRectChange(null);
  }, [onRectChange, candidate.id, bounds?.x, bounds?.y, bounds?.width, bounds?.height]);

  return (
    <div
      className={`pointer-events-none absolute z-30 flex items-end justify-center ${
        hasBounds ? 'px-1.5' : 'inset-x-0 bottom-[5%] px-2'
      }`}
      style={wrapStyle}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-label={t('pet.proposal.ariaLabel')}
        data-testid="pet-proposal"
        data-action-id={candidate.id}
        className="pointer-events-auto w-[244px] rounded-xl border border-border/70 bg-background/95 p-2.5 text-xs shadow-lg backdrop-blur-sm"
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-1">
          <p className="leading-relaxed text-foreground" data-testid="pet-proposal-question">
            {t(candidate.messageKey, candidate.params)}
          </p>
          <button
            type="button"
            aria-label={t('pet.proposal.dismiss')}
            className="shrink-0 rounded px-1 text-muted-foreground hover:bg-accent"
            onClick={onDismiss}
          >
            ×
          </button>
        </div>
        <div className="mt-2 flex flex-wrap justify-end gap-1">
          <button
            type="button"
            data-testid="pet-proposal-decline"
            className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent"
            style={buttonStyle}
            onClick={onDecline}
          >
            {t('pet.proposal.decline')}
          </button>
          {proposal.hasMore && (
            <button
              type="button"
              data-testid="pet-proposal-next"
              className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent"
              style={buttonStyle}
              onClick={onNext}
            >
              {t('pet.proposal.next')}
            </button>
          )}
          <button
            type="button"
            data-testid="pet-proposal-accept"
            className="rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90"
            style={buttonStyle}
            onClick={onAccept}
          >
            {t('pet.proposal.accept')}
          </button>
        </div>
      </div>
    </div>
  );
}
