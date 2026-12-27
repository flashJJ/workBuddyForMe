/** v7.67 M2：视觉草案/元数据兜底 → 严格 ObservationSceneSummary。 */
import {
  OBSERVATION_SUMMARY_MAX_LEN,
  OBSERVATION_TARGET_LABEL_MAX_LEN,
  OBSERVATION_TARGET_MAX,
  createObservationFingerprint,
  normalizeObservationText,
  sanitizeObservationSceneSummary,
  type ObservationFallbackInput,
  type ObservationFramePayload,
  type ObservationSceneSummary,
  type ObservationVisionDraft,
} from '@wbfm/shared/schemas';

export interface ObservationSceneBase {
  now: number;
  frame: Pick<ObservationFramePayload, 'displayId' | 'geometryVersion'>;
}

function displayFields(frame: ObservationSceneBase['frame']): {
  displayId?: string;
  geometryVersion?: number;
} {
  return {
    ...(frame.displayId ? { displayId: frame.displayId } : {}),
    ...(frame.geometryVersion !== undefined ? { geometryVersion: frame.geometryVersion } : {}),
  };
}

/** 视觉模型草案 → 场景摘要（白名单裁剪 + strict 校验；失败返回 null）。 */
export function buildVisionScene(input: ObservationSceneBase & {
  draft: ObservationVisionDraft;
  providerKind: 'local' | 'cloud';
}): ObservationSceneSummary | null {
  const { draft } = input;
  const extra = displayFields(input.frame);
  const targets = draft.targets ?? [];
  const summary = normalizeObservationText(draft.summary, OBSERVATION_SUMMARY_MAX_LEN);
  if (!summary) return null;
  const fingerprint = createObservationFingerprint({
    source: 'screenshot',
    summary,
    ...extra,
    targets,
  });
  return sanitizeObservationSceneSummary({
    at: input.now,
    source: 'screenshot',
    provider: input.providerKind,
    fingerprint,
    summary,
    salience: draft.salience,
    sensitive: draft.sensitive === true,
    ...extra,
    targets,
    ...(draft.suggestion ? { suggestion: draft.suggestion } : {}),
  });
}

/** 无视觉模型/云端未授权/超时/畸形输出时的元数据/UIA 兜底（不含窗口标题、URL、路径）。 */
export function buildFallbackScene(input: ObservationSceneBase & {
  fallback?: ObservationFallbackInput;
}): ObservationSceneSummary | null {
  const fallback = input.fallback;
  if (!fallback) return null;
  const appLabel = normalizeObservationText(fallback.appLabel, OBSERVATION_TARGET_LABEL_MAX_LEN);
  const labels = (fallback.elementLabels ?? [])
    .map((item) => normalizeObservationText(item, OBSERVATION_TARGET_LABEL_MAX_LEN))
    .filter((item): item is string => item.length > 0)
    .slice(0, OBSERVATION_TARGET_MAX);
  const summary = appLabel ? `前台应用：${appLabel}` : labels[0] ? `界面元素：${labels[0]}` : '';
  if (!summary) return null;
  const targets = appLabel
    ? [{ label: appLabel }]
    : labels.map((label) => ({ label }));
  const extra = displayFields(input.frame);
  return sanitizeObservationSceneSummary({
    at: input.now,
    source: fallback.source,
    provider: 'none',
    summary,
    salience: 'low',
    sensitive: false,
    ...extra,
    targets,
  });
}
