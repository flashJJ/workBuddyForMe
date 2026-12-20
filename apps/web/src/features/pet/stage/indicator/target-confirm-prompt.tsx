'use client';

import * as React from 'react';
import type { TargetIndicatorView } from './indicator-contract';
import type { IndicatorPromptPlacement } from './indicator-geometry';

export interface TargetConfirmPromptProps {
  view: TargetIndicatorView;
  placement: IndicatorPromptPlacement | null;
  selectedCandidateId: string | null;
  onSelectCandidate: (candidateId: string) => boolean;
  onConfirm: () => boolean;
  onReselect: () => boolean;
  onCancel: () => void;
}

const preventFocus = (event: React.MouseEvent) => event.preventDefault();
const ACTION_BUTTON_CLASS = 'pointer-events-auto rounded-md border border-border/70 bg-background/90 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50';

/**
 * v7.9 Task 6：“是这个吗？/重选/取消”最小确认交互（位于 pet 窗口内，不覆盖目标可见框）。
 * 按钮经 PetStage 既有回调转发，不向目标应用发送点击；不自动聚焦、tabIndex=-1，避免抢前台焦点。
 * 多义候选必须由用户显式选中，绝不自动选第一个；低置信/多义使用不确定语气。
 */
export function TargetConfirmPrompt({
  view,
  placement,
  selectedCandidateId,
  onSelectCandidate,
  onConfirm,
  onReselect,
  onCancel,
}: TargetConfirmPromptProps) {
  if (!placement || !view.promptVisible) return null;
  // 空候选不可确认；多候选必须显式选中（优先采用实时 prop，避免父级只更新选择态时受旧 view 影响）。
  const confirmDisabled = view.candidatesUnavailable || (view.requiresSelection && !selectedCandidateId);

  return (
    <div
      data-testid="pet-target-confirm-prompt"
      data-indicator-session={view.sessionKey}
      data-indicator-tone={view.tone}
      data-indicator-requires-selection={view.requiresSelection ? 'true' : 'false'}
      data-indicator-candidates-unavailable={view.candidatesUnavailable ? 'true' : 'false'}
      data-pet-indicator-interactive="true"
      role="group"
      aria-label={view.copy.promptAriaLabel}
      className="pointer-events-auto absolute rounded-xl border border-border/70 bg-background/95 p-2 text-xs text-foreground shadow-md backdrop-blur-sm"
      style={{ left: placement.x, top: placement.y, width: placement.width, pointerEvents: 'auto', zIndex: 60 }}
    >
      <div data-testid="pet-target-confirm-title" className="text-xs font-medium">
        {view.promptTitle}
      </div>
      {view.promptHint && (
        <div data-testid="pet-target-confirm-hint" className="mt-0.5 text-[10px] text-muted-foreground">
          {view.promptHint}
        </div>
      )}
      {view.candidates.length > 0 && (
        <div
          data-testid="pet-target-candidate-list"
          className="mt-1.5 flex max-h-40 flex-col gap-1 overflow-y-auto"
        >
          {view.candidates.map((candidate, index) => {
            const selected = candidate.candidateId === selectedCandidateId;
            return (
              <button
                key={candidate.candidateId}
                type="button"
                tabIndex={-1}
                aria-pressed={selected}
                data-testid={`pet-target-candidate-${candidate.candidateId}`}
                data-selected={selected ? 'true' : 'false'}
                data-candidate-index={index + 1}
                onMouseDown={preventFocus}
                onClick={() => onSelectCandidate(candidate.candidateId)}
                className={`pointer-events-auto rounded-md border px-2 py-1 text-left text-[11px] ${
                  selected ? 'border-primary bg-primary/10 font-medium' : 'border-border/60 bg-background/70'
                }`}
              >
                <span className="flex items-start gap-1.5">
                  <span
                    data-testid={`pet-target-candidate-index-${index + 1}`}
                    aria-hidden="true"
                    className="mt-px inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-medium text-muted-foreground"
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2">{candidate.labelSummary}</span>
                    <span className="ml-1 text-[10px] text-muted-foreground">
                      {Math.round(candidate.confidence * 100)}%
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="button"
          tabIndex={-1}
          data-testid="pet-target-confirm"
          disabled={confirmDisabled}
          onMouseDown={preventFocus}
          onClick={() => onConfirm()}
          className={ACTION_BUTTON_CLASS}
        >
          {view.copy.confirmLabel}
        </button>
        <button
          type="button"
          tabIndex={-1}
          data-testid="pet-target-reselect"
          onMouseDown={preventFocus}
          onClick={() => onReselect()}
          className={ACTION_BUTTON_CLASS}
        >
          {view.copy.reselectLabel}
        </button>
        <button
          type="button"
          tabIndex={-1}
          data-testid="pet-target-cancel"
          onMouseDown={preventFocus}
          onClick={() => onCancel()}
          className={ACTION_BUTTON_CLASS}
        >
          {view.copy.cancelLabel}
        </button>
      </div>
    </div>
  );
}
