// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { createTranslator, enUS, zhCN, type MessageNode } from '@wbfm/shared/i18n';
import {
  TargetConfirmPrompt, TargetHighlightLayer, evaluateIndicatorGate, projectIndicatorGeometry,
  resolveIndicatorCopy, resolveIndicatorPromptPlacement, resolveTargetIndicatorView, useTargetIndicator,
  type IndicatorCandidate, type IndicatorCopy, type TargetIndicatorView,
} from '..';

const BASE_TIME = 1_700_000_000_000;
const viewport = { width: 270, height: 480 };
const context: PetSpatialContext = {
  windowGeneration: 3, x: 100, y: 100, width: 270, height: 480,
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: BASE_TIME,
};
const rect = {
  space: 'dipGlobal' as const, x: 200, y: 250, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: BASE_TIME,
};

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null,
    observedAt: BASE_TIME, expiresAt: BASE_TIME + 5000, ...overrides,
  };
}

function makeSnapshot(overrides: Partial<ApproachStateSnapshot> = {}): ApproachStateSnapshot {
  return {
    phase: 'indicating', epoch: 1, sessionId: 'target-1@4:s1', activityId: 'activity-1:s1',
    target: makeTarget(), plan: null, indication: null, movementId: 'roam-1:s1',
    windowGeneration: 3, lastPosition: null, stopReason: null, intents: [], ...overrides,
  };
}

function makeCandidate(id: string, x: number): IndicatorCandidate {
  return {
    candidateId: id, labelSummary: `候选 ${id}`, confidence: 0.8,
    target: makeTarget({ targetId: `target-${id}`, targetRect: { ...rect, x } }),
  };
}

type ViewInput = {
  snapshot?: ApproachStateSnapshot; candidates?: IndicatorCandidate[]; selectedCandidateId?: string | null;
  copy?: IndicatorCopy;
};

function makeView(input: ViewInput = {}): TargetIndicatorView {
  const view = resolveTargetIndicatorView({
    snapshot: input.snapshot ?? makeSnapshot(), generation: 1, now: BASE_TIME,
    gate: evaluateIndicatorGate({ origin: 'user-request' }),
    candidates: input.candidates, selectedCandidateId: input.selectedCandidateId ?? null,
    ...(input.copy ? { copy: input.copy } : {}),
  });
  if (!view) throw new Error('expected indicator view');
  return view;
}

function geometryFor(view: TargetIndicatorView) {
  return projectIndicatorGeometry({ rect: view.rect, viewport, context });
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(BASE_TIME); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('v7.9 Task 6 TargetHighlightLayer 非拦截边界', () => {
  it('根节点与所有装饰 pointer-events:none，无焦点/可聚焦控件或新窗口', () => {
    const view = makeView();
    const geometry = geometryFor(view);
    expect(geometry?.frame).not.toBeNull();
    const { container } = render(<TargetHighlightLayer view={view} geometry={geometry} />);
    const root = screen.getByTestId('pet-target-highlight-layer');
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(root.getAttribute('data-indicator-session')).toBe(view.sessionKey);
    expect(root.getAttribute('data-indicator-tone')).toBe('confident');
    const all: HTMLElement[] = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))];
    expect(all).toHaveLength(container.querySelectorAll('*').length);
    for (const element of all) expect(element.style.pointerEvents).toBe('none');
    expect(root.querySelectorAll(
      'button, a, input, select, textarea, [tabindex], [autofocus], [contenteditable="true"]',
    )).toHaveLength(0);
    expect(screen.getByTestId('pet-target-highlight-frame')).toBeTruthy();
    expect(screen.getByTestId('pet-target-highlight-leader')).toBeTruthy();
    expect(screen.getByTestId('pet-target-highlight-marker')).toBeTruthy();
    expect(screen.getByTestId('pet-target-highlight-label')).toBeTruthy();
  });

  it('无几何上下文时不伪造框/标记/引线，仅保留不确定范围标签；低置信使用不确定文案', () => {
    const low = makeView({
      snapshot: makeSnapshot({
        target: makeTarget({ confidence: 0.5, actionable: false, verificationState: 'unverified' }),
      }),
    });
    expect(low.tone).toBe('uncertain');
    const { container } = render(<TargetHighlightLayer view={low} geometry={null} />);
    expect(container.querySelector('[data-testid="pet-target-highlight-frame"]')).toBeNull();
    expect(container.querySelector('[data-testid="pet-target-highlight-leader"]')).toBeNull();
    expect(container.querySelector('[data-testid="pet-target-highlight-marker"]')).toBeNull();
    const label = screen.getByTestId('pet-target-highlight-label');
    expect(label.textContent).toBe('可能在这附近');
    expect(label.style.pointerEvents).toBe('none');
  });

  it('边缘标签按安全落位对齐不裁剪；已确认后显示恢复提示且仍 pointer-events:none', () => {
    const view = makeView();
    const geometry = geometryFor(view);
    const { rerender, container } = render(
      <TargetHighlightLayer
        view={view}
        geometry={geometry}
        labelPlacement={{ top: 430, align: 'left' }}
      />,
    );
    const wrap = screen.getByTestId('pet-target-highlight-label-wrap');
    expect(wrap.style.top).toBe('430px');
    expect(wrap.className).toContain('items-start');
    expect(wrap.className).toContain('inset-x-2');
    expect(wrap.style.pointerEvents).toBe('none');
    expect(screen.queryByTestId('pet-target-highlight-confirmed-hint')).toBeNull();
    const confirmed = { ...view, confirmed: true, promptVisible: false };
    rerender(
      <TargetHighlightLayer
        view={confirmed}
        geometry={geometry}
        labelPlacement={{ top: 422, align: 'left' }}
      />,
    );
    const hint = screen.getByTestId('pet-target-highlight-confirmed-hint');
    expect(hint.textContent).toBe('已确认 · 点击别处可取消');
    expect(hint.style.pointerEvents).toBe('none');
    const all: HTMLElement[] = [
      container.firstElementChild as HTMLElement,
      ...Array.from(container.querySelectorAll<HTMLElement>('*')),
    ];
    for (const element of all) expect(element.style.pointerEvents).toBe('none');
  });
});

describe('v7.9 Task 6 TargetConfirmPrompt 最小确认交互', () => {
  it('多义候选列出全部且不自动选第一个；确认需显式选择；按钮不自动聚焦', () => {
    const candidates = [makeCandidate('a', 200), makeCandidate('b', 250)];
    const view = makeView({ candidates });
    const geometry = geometryFor(view);
    const placement = resolveIndicatorPromptPlacement({
      viewport, avoid: geometry?.frame ?? null, candidateCount: view.candidates.length,
    });
    const onSelectCandidate = vi.fn(() => true);
    const onConfirm = vi.fn(() => true);
    const onReselect = vi.fn(() => true);
    const onCancel = vi.fn();
    const props = { view, placement, onSelectCandidate, onConfirm, onReselect, onCancel };
    const { rerender, container } = render(<TargetConfirmPrompt {...props} selectedCandidateId={null} />);
    const root = screen.getByTestId('pet-target-confirm-prompt');
    expect(root.getAttribute('data-pet-indicator-interactive')).toBe('true');
    expect(root.getAttribute('data-indicator-requires-selection')).toBe('true');
    expect(root.style.pointerEvents).toBe('auto');
    expect(root.style.zIndex).toBe('60');
    expect(screen.getByTestId('pet-target-confirm-title').textContent).toBe('可能是指下面哪一个？');
    const candidateA = screen.getByTestId('pet-target-candidate-a');
    const candidateB = screen.getByTestId('pet-target-candidate-b');
    expect(candidateA.getAttribute('data-selected')).toBe('false');
    expect(candidateB.getAttribute('data-selected')).toBe('false');
    expect(candidateA.getAttribute('data-candidate-index')).toBe('1');
    expect(candidateB.getAttribute('data-candidate-index')).toBe('2');
    expect(screen.getByTestId('pet-target-candidate-index-1').textContent).toBe('1');
    expect(screen.getByTestId('pet-target-candidate-index-2').textContent).toBe('2');
    expect(candidateA.textContent).toContain('候选 a');
    expect(candidateA.textContent).toContain('80%');
    const confirm = screen.getByTestId('pet-target-confirm') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(candidateB);
    expect(onSelectCandidate).toHaveBeenCalledWith('b');
    expect(container.querySelector('[autofocus]')).toBeNull();
    for (const button of Array.from(root.querySelectorAll('button'))) {
      expect(button.getAttribute('tabindex')).toBe('-1');
      expect(button.getAttribute('autofocus')).toBeNull();
    }
    rerender(<TargetConfirmPrompt {...props} selectedCandidateId="b" />);
    expect(screen.getByTestId('pet-target-candidate-b').getAttribute('data-selected')).toBe('true');
    const enabledConfirm = screen.getByTestId('pet-target-confirm') as HTMLButtonElement;
    expect(enabledConfirm.disabled).toBe(false);
    fireEvent.click(enabledConfirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('pet-target-reselect'));
    expect(onReselect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('pet-target-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('低置信单目标使用不确定语气；无 placement 或已确认时不渲染', () => {
    const low = makeView({
      snapshot: makeSnapshot({ target: makeTarget({ confidence: 0.4, actionable: false }) }),
    });
    const placement = resolveIndicatorPromptPlacement({ viewport, avoid: null });
    const handlers = {
      selectedCandidateId: null, onSelectCandidate: () => true, onConfirm: () => true,
      onReselect: () => true, onCancel: () => undefined,
    };
    const { rerender, container } = render(
      <TargetConfirmPrompt view={low} placement={placement} {...handlers} />,
    );
    expect(screen.getByTestId('pet-target-confirm-title').textContent).toBe('可能是这个，是吗？');
    expect(screen.getByTestId('pet-target-confirm-hint').textContent).toContain('不确定');
    expect(screen.queryByTestId('pet-target-candidate-list')).toBeNull();
    expect(container.textContent).not.toContain('已识别');
    rerender(<TargetConfirmPrompt view={low} placement={null} {...handlers} />);
    expect(container.firstChild).toBeNull();
    const confirmed = makeView({ snapshot: makeSnapshot(), selectedCandidateId: null });
    rerender(<TargetConfirmPrompt view={{ ...confirmed, confirmed: true, promptVisible: false }} placement={placement} {...handlers} />);
    expect(container.firstChild).toBeNull();
  });

  it('needs_confirmation 空候选：禁止确认、无候选列表、仅提示重选/取消；en 文案可切换', () => {
    const needs = makeSnapshot({
      target: makeTarget({ verificationState: 'needs_confirmation', actionable: false }),
    });
    const view = makeView({ snapshot: needs });
    const placement = resolveIndicatorPromptPlacement({ viewport, avoid: null });
    const handlers = {
      selectedCandidateId: null, onSelectCandidate: () => true, onConfirm: vi.fn(() => true),
      onReselect: vi.fn(() => true), onCancel: vi.fn(),
    };
    const { rerender, container } = render(
      <TargetConfirmPrompt view={view} placement={placement} {...handlers} />,
    );
    const root = screen.getByTestId('pet-target-confirm-prompt');
    expect(root.getAttribute('aria-label')).toBe('目标确认');
    expect(root.getAttribute('data-indicator-candidates-unavailable')).toBe('true');
    expect(screen.getByTestId('pet-target-confirm-title').textContent).toBe('暂时无法列出候选');
    expect(screen.getByTestId('pet-target-confirm-hint').textContent).toContain('未能列出候选');
    expect(screen.queryByTestId('pet-target-candidate-list')).toBeNull();
    const confirm = screen.getByTestId('pet-target-confirm') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('pet-target-reselect'));
    fireEvent.click(screen.getByTestId('pet-target-cancel'));
    expect(handlers.onReselect).toHaveBeenCalledTimes(1);
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(container.firstChild).not.toBeNull();

    const enCopy = resolveIndicatorCopy(createTranslator(enUS as MessageNode, {
      fallbackDict: zhCN as MessageNode,
    }));
    const enView = makeView({ snapshot: needs, copy: enCopy });
    rerender(<TargetConfirmPrompt view={enView} placement={placement} {...handlers} />);
    expect(screen.getByTestId('pet-target-confirm-prompt').getAttribute('aria-label'))
      .toBe('Target confirmation');
    expect(screen.getByTestId('pet-target-confirm-title').textContent).toBe('Candidates unavailable');
    expect(screen.getByTestId('pet-target-confirm-hint').textContent)
      .toBe('Could not list candidates; reselect or cancel');
    expect((screen.getByTestId('pet-target-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('pet-target-reselect').textContent).toBe('Reselect');
    expect(screen.getByTestId('pet-target-cancel').textContent).toBe('Cancel');
  });
});

function IndicatorHarness({
  snapshot,
  onConfirm,
  onCancel,
}: {
  snapshot: ApproachStateSnapshot | null;
  onConfirm: () => void;
  onCancel: (payload: { reason: string }) => void;
}) {
  const indicator = useTargetIndicator({
    snapshot,
    generation: 1,
    spatialContext: context,
    viewport,
    actions: { onConfirm, onCancel },
  });
  return (
    <>
      {indicator.view && (
        <TargetHighlightLayer view={indicator.view} geometry={indicator.geometry} />
      )}
      {indicator.view?.promptVisible && (
        <TargetConfirmPrompt
          view={indicator.view}
          placement={indicator.promptPlacement}
          selectedCandidateId={indicator.selectedCandidateId}
          onSelectCandidate={indicator.selectCandidate}
          onConfirm={indicator.confirm}
          onReselect={indicator.reselect}
          onCancel={() => indicator.cancel('user-cancelled')}
        />
      )}
    </>
  );
}

describe('v7.9 Task 6 PetStage 渲染条件集成（无会话不渲染）', () => {
  it('无会话时无高亮/无确认；有会话时确认隐藏提示保留高亮，取消移除全部', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { container, rerender } = render(
      <IndicatorHarness snapshot={null} onConfirm={onConfirm} onCancel={onCancel} />,
    );
    expect(container.firstChild).toBeNull();

    rerender(<IndicatorHarness snapshot={makeSnapshot()} onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByTestId('pet-target-highlight-layer')).toBeTruthy();
    expect(screen.getByTestId('pet-target-confirm-prompt')).toBeTruthy();

    fireEvent.pointerDown(screen.getByTestId('pet-target-confirm'));
    expect(screen.getByTestId('pet-target-confirm-prompt')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pet-target-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('pet-target-confirm-prompt')).toBeNull();
    expect(screen.getByTestId('pet-target-highlight-layer')).toBeTruthy();

    rerender(<IndicatorHarness snapshot={makeSnapshot({ epoch: 2, sessionId: 'target-1@5:s2' })} onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByTestId('pet-target-confirm-prompt')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pet-target-cancel'));
    expect(onCancel).toHaveBeenCalledWith(expect.objectContaining({ reason: 'user-cancelled' }));
    expect(screen.queryByTestId('pet-target-highlight-layer')).toBeNull();
    expect(screen.queryByTestId('pet-target-confirm-prompt')).toBeNull();
  });
});
