import * as React from 'react';

export interface ChatStageBarProps {
  conversationId: string;
  streaming: boolean;
  draft: string;
  conversationModelId: string | null;
  assistantModelId: string | null;
  defaultModelId: string | null;
  /** 载入任务文本：只写入输入框，不自动发送 */
  onTaskPrepared: (text: string) => void;
}

/** v2.23：<1280px 默认折叠成单行；监听视口变化同步 */
export function useNarrowViewport(): boolean {
const [narrow, setNarrow] = React.useState(
  () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 1279px)').matches,
);
  React.useEffect(() => {
  if (typeof window.matchMedia !== 'function') return;
  const query = window.matchMedia('(max-width: 1279px)');
  const sync = () => setNarrow(query.matches);
  query.addEventListener('change', sync);
  return () => query.removeEventListener('change', sync);
  }, []);
  return narrow;
}

/** 当前会话生效模型文案：显式会话模型优先，否则跟随助手 */
export function resolveEffectiveStageModelLabel(input: {
  followLabel: string;
  models: readonly { id: string; displayName: string; modelId: string }[];
  conversationModelId: string | null;
  assistantModelId: string | null;
  defaultModelId: string | null;
}): string {
  const { followLabel, models, conversationModelId, assistantModelId, defaultModelId } = input;
  const effectiveModelId = conversationModelId ?? assistantModelId ?? defaultModelId;
  const effectiveModel = models.find((model) => model.id === effectiveModelId);
  return conversationModelId
    ? effectiveModel
      ? `${effectiveModel.displayName}（${effectiveModel.modelId}）`
      : conversationModelId
    : `${followLabel}${effectiveModel ? ` · ${effectiveModel.displayName}` : ''}`;
}
