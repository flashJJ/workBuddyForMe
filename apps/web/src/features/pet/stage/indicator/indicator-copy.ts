/**
 * v7.9 Task 6：目标指示文案契约（从 indicator-contract 拆出守行数门禁）。
 * 纯契约默认使用 zh 词典（与 i18n 单一真源一致）；组件/Hook 经 useI18n 切换 en/zh。
 */
import type { MessageKey, MessageVars } from '@wbfm/shared/i18n';
import { zhCN } from '@wbfm/shared/i18n/zh-CN';

export interface IndicatorCopy {
  promptTitle: string; uncertainPromptTitle: string; ambiguousPromptTitle: string;
  candidatesUnavailableTitle: string;
  confirmLabel: string; reselectLabel: string; cancelLabel: string;
  uncertainHint: string; candidatesUnavailableHint: string;
  overlayLabel: string; uncertainOverlayLabel: string; confirmedOverlayHint: string;
  promptAriaLabel: string;
}

export type IndicatorCopyLookup = (key: MessageKey, vars?: MessageVars) => string;

export const INDICATOR_COPY: IndicatorCopy = { ...zhCN.pet.indicator };

export const INDICATOR_COPY_KEYS: Readonly<Record<keyof IndicatorCopy, MessageKey>> = {
  promptTitle: 'pet.indicator.promptTitle',
  uncertainPromptTitle: 'pet.indicator.uncertainPromptTitle',
  ambiguousPromptTitle: 'pet.indicator.ambiguousPromptTitle',
  candidatesUnavailableTitle: 'pet.indicator.candidatesUnavailableTitle',
  confirmLabel: 'pet.indicator.confirmLabel',
  reselectLabel: 'pet.indicator.reselectLabel',
  cancelLabel: 'pet.indicator.cancelLabel',
  uncertainHint: 'pet.indicator.uncertainHint',
  candidatesUnavailableHint: 'pet.indicator.candidatesUnavailableHint',
  overlayLabel: 'pet.indicator.overlayLabel',
  uncertainOverlayLabel: 'pet.indicator.uncertainOverlayLabel',
  confirmedOverlayHint: 'pet.indicator.confirmedOverlayHint',
  promptAriaLabel: 'pet.indicator.promptAriaLabel',
};

/** 通过任意 t()/翻译器解析当前语言文案；缺键由调用方 translator 兜底。 */
export function resolveIndicatorCopy(t: IndicatorCopyLookup): IndicatorCopy {
  const entries = Object.entries(INDICATOR_COPY_KEYS) as Array<[keyof IndicatorCopy, MessageKey]>;
  const copy = {} as IndicatorCopy;
  for (const [field, key] of entries) copy[field] = t(key);
  return copy;
}
