import type { ModelCapability } from '@wbfm/shared/constants';
import type { MessageKey } from '@wbfm/shared/i18n';

export const CAPABILITY_LABEL_KEYS: Record<ModelCapability, MessageKey> = {
  chat: 'settingsProviders.models.capabilityChat',
  embedding: 'settingsProviders.models.capabilityEmbedding',
  vision: 'settingsProviders.models.capabilityVision',
};

/** 上下文长度展示：1024 的整数倍显示为 K，否则按千分位原值 */
export function formatContext(tokens: number | null): string | null {
  if (!tokens || tokens <= 0) return null;
  return tokens % 1024 === 0 ? `${tokens / 1024}K` : tokens.toLocaleString('en-US');
}

export interface AddFormState {
  modelId: string;
  displayName: string;
  contextWindow: string;
  capabilities: ModelCapability[];
}

export const EMPTY_FORM: AddFormState = {
  modelId: '',
  displayName: '',
  contextWindow: '',
  capabilities: ['chat'],
};
