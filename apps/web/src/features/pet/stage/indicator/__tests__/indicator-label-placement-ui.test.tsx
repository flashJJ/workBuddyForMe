// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  TargetHighlightLayer, evaluateIndicatorGate, projectIndicatorGeometry, resolveTargetIndicatorView,
  type TargetIndicatorView,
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
const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: { ...rect }, approachAnchor: null, observedAt: BASE_TIME, expiresAt: BASE_TIME + 5000,
};
const snapshot: ApproachStateSnapshot = {
  phase: 'indicating', epoch: 1, sessionId: 'target-1@4:s1', activityId: 'activity-1:s1',
  target, plan: null, indication: null, movementId: 'roam-1:s1',
  windowGeneration: 3, lastPosition: null, stopReason: null, intents: [],
};

function makeView(): TargetIndicatorView {
  const view = resolveTargetIndicatorView({
    snapshot, generation: 1, now: BASE_TIME,
    gate: evaluateIndicatorGate({ origin: 'user-request' }), candidates: [], selectedCandidateId: null,
  });
  if (!view) throw new Error('expected indicator view');
  return view;
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(BASE_TIME); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('v7.9 Task 6 T6-4 高亮层标签安全落位与确认恢复提示', () => {
  it('边缘标签按安全落位对齐不裁剪；已确认后显示恢复提示且仍 pointer-events:none', () => {
    const view = makeView();
    const geometry = projectIndicatorGeometry({ rect: view.rect, viewport, context });
    const { rerender, container } = render(
      <TargetHighlightLayer view={view} geometry={geometry} labelPlacement={{ top: 430, align: 'left' }} />,
    );
    const wrap = screen.getByTestId('pet-target-highlight-label-wrap');
    expect(wrap.style.top).toBe('430px');
    expect(wrap.className).toContain('items-start');
    expect(wrap.className).toContain('inset-x-2');
    expect(wrap.style.pointerEvents).toBe('none');
    expect(screen.queryByTestId('pet-target-highlight-confirmed-hint')).toBeNull();
    const confirmed = { ...view, confirmed: true, promptVisible: false };
    rerender(
      <TargetHighlightLayer view={confirmed} geometry={geometry} labelPlacement={{ top: 422, align: 'left' }} />,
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
