// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import { TargetHighlightLayer } from '../stage/indicator';
import {
  buildObservationHighlight,
  buildObservationPresentation,
} from './observation-presentation';

function scene(overrides: Partial<ObservationSceneSummary> = {}): ObservationSceneSummary {
  return {
    at: 10_000,
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:m4aaa1',
    summary: '用户在报销页面填写金额',
    salience: 'normal',
    sensitive: false,
    targets: [{ label: '金额输入框', confidence: 0.9 }],
    suggestion: { kind: 'guide', text: '需要帮你核对报销字段吗？' },
    displayId: '1',
    geometryVersion: 2,
    ...overrides,
  };
}

describe('observation presentation（v7.67 M4 深度回应表现计划）', () => {
  it('可移动且 roamingAllowed：轻注意→高亮→approach→短气泡→提案卡', () => {
    const plan = buildObservationPresentation(scene(), { roamingAllowed: true });
    expect(plan).toEqual({
      attention: true,
      highlight: true,
      approach: 'approach',
      bubble: '用户在报销页面填写金额',
      proposal: { summary: '用户在报销页面填写金额', suggestionText: '需要帮你核对报销字段吗？' },
    });
  });

  it('不可移动/无目标：原地注视；无建议不生成提案卡；敏感/空场景不表现', () => {
    expect(buildObservationPresentation(scene(), { roamingAllowed: false })?.approach).toBe('gaze');
    const noTarget = buildObservationPresentation(scene({ targets: [] }), { roamingAllowed: true });
    expect(noTarget).toMatchObject({ highlight: false, approach: 'gaze' });
    expect(buildObservationPresentation(scene({ suggestion: { kind: 'none', text: '' } }), { roamingAllowed: false })?.proposal)
      .toBeNull();
    expect(buildObservationPresentation(scene({ sensitive: true }), { roamingAllowed: true })).toBeNull();
    expect(buildObservationPresentation(null, { roamingAllowed: true })).toBeNull();
  });

  it('指向/高亮复用 v7.9 TargetHighlightLayer：仅标签不伪造坐标框，pointer-events none', () => {
    const highlight = buildObservationHighlight(scene(), '看到');
    expect(highlight).not.toBeNull();
    expect(highlight?.geometry).toBeNull();
    expect(highlight?.view.overlayLabel).toBe('看到：金额输入框');
    render(<TargetHighlightLayer view={highlight!.view} geometry={highlight!.geometry} />);
    const layer = screen.getByTestId('pet-target-highlight-layer');
    expect(layer).toHaveClass('pointer-events-none');
    expect(screen.getByTestId('pet-target-highlight-label')).toHaveTextContent('看到：金额输入框');
    expect(screen.queryByTestId('pet-target-highlight-frame')).toBeNull();
    expect(buildObservationHighlight(scene({ targets: [] }), '看到')).toBeNull();
  });
});
