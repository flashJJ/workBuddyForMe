/**
 * v7.67 M4：观察场景 → 桌宠深度回应表现计划（轻注意 → 指向/高亮 → 接近/注视 → 短气泡/提案卡）。
 * 只产出只读表现计划：不调用任何写通道/桌面执行器，不自动操作。
 */
import { OBSERVATION_SCENE_TTL_MS, type ObservationSceneSummary } from '@wbfm/shared/schemas';
import { INDICATOR_COPY, type TargetIndicatorView } from '../stage/indicator';

export interface ObservationPresentationProposal {
  summary: string;
  suggestionText: string;
}

export interface ObservationPresentationPlan {
  /** 轻注意：轻微表情反馈（不打断当前表演） */
  attention: true;
  /** 指向/高亮：场景含可定位目标时复用 v7.9 指示层标签（无可靠坐标投影时不画假框） */
  highlight: boolean;
  /** 可移动且 roamingAllowed 时 pet_approach，否则原地注视 */
  approach: 'approach' | 'gaze';
  /** 短气泡文案（已白名单裁剪的摘要） */
  bubble: string;
  /** 可选提案（复用 pet-proposal-card，只读） */
  proposal: ObservationPresentationProposal | null;
}

export function buildObservationPresentation(
  scene: ObservationSceneSummary | null | undefined,
  options: { roamingAllowed: boolean },
): ObservationPresentationPlan | null {
  if (!scene || scene.sensitive) return null;
  const summary = scene.summary.trim();
  if (!summary) return null;
  const hasTarget = scene.targets.some((target) =>
    Boolean(target.label || target.ref || target.rect));
  const suggestion = scene.suggestion;
  const proposal = suggestion && suggestion.kind !== 'none' && suggestion.text.trim()
    ? { summary, suggestionText: suggestion.text.trim() }
    : null;
  return {
    attention: true,
    highlight: hasTarget,
    approach: options.roamingAllowed && hasTarget ? 'approach' : 'gaze',
    bubble: summary,
    proposal,
  };
}

export interface ObservationHighlight {
  view: TargetIndicatorView;
  /** 无可靠 dipGlobal 投影：仅复用 v7.9 高亮层标签，不伪造目标坐标/框 */
  geometry: null;
}

/** 构造复用 TargetHighlightLayer 的只读标签视图（不写桌面、不激活目标窗口）。 */
export function buildObservationHighlight(
  scene: ObservationSceneSummary | null | undefined,
  overlayLabel: string,
): ObservationHighlight | null {
  if (!scene || scene.sensitive) return null;
  const target = scene.targets.find((item) => Boolean(item.label || item.ref || item.rect));
  if (!target) return null;
  const label = typeof target.label === 'string' && target.label.trim()
    ? `${overlayLabel}：${target.label.trim()}`
    : overlayLabel;
  const rect = target.rect
    ? {
      space: 'dipGlobal' as const,
      x: target.rect.x,
      y: target.rect.y,
      width: Math.max(1, target.rect.width),
      height: Math.max(1, target.rect.height),
      displayId: scene.displayId ?? 'unknown',
      geometryVersion: scene.geometryVersion ?? 0,
      scaleFactor: 1,
      observedAt: scene.at,
    }
    : {
      space: 'dipGlobal' as const,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      displayId: scene.displayId ?? 'unknown',
      geometryVersion: scene.geometryVersion ?? 0,
      scaleFactor: 1,
      observedAt: scene.at,
    };
  return {
    geometry: null,
    view: {
      sessionKey: `observation:${scene.fingerprint}:${scene.at}`,
      generation: 0,
      phase: 'indicating',
      targetId: target.ref ?? scene.fingerprint,
      observationGeneration: 0,
      confidence: target.confidence ?? 0.8,
      tone: 'confident',
      requiresSelection: false,
      confirmDisabled: true,
      candidatesUnavailable: false,
      candidates: [],
      selectedCandidateId: null,
      confirmed: false,
      promptVisible: false,
      expiresAt: scene.at + OBSERVATION_SCENE_TTL_MS,
      rect,
      copy: { ...INDICATOR_COPY, overlayLabel: label },
      promptTitle: '',
      promptHint: '',
      overlayLabel: label,
    },
  };
}
