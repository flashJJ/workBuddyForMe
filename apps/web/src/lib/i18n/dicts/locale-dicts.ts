/**
 * v7.70 ARC-06：应用词典按需加载。
 * - zh-CN（默认/回退）随应用同步加载；
 * - en-US 经 @wbfm/shared/i18n/en-US 动态 import（独立 chunk），检测到英文或切换语言时加载；
 * - 未加载完成前回退 zh-CN（与 SSR 默认一致），加载完成后由 I18nProvider 重渲染。
 */
import type { Language } from '@wbfm/shared/constants';
import type { MessageKey, MessageNode, MessageVars } from '@wbfm/shared/i18n';
import { createTranslator, PLURAL_RULES } from '@wbfm/shared/i18n/runtime';
import { zhCN } from '@wbfm/shared/i18n/zh-CN';

const zhDict = zhCN as MessageNode;
const dicts: Partial<Record<Language, MessageNode>> = { 'zh-CN': zhDict };

export type AppTranslator = (key: MessageKey, vars?: MessageVars) => string;

/** 已加载词典（en-US 未加载前回退 zh-CN） */
export function getLoadedDict(locale: Language): MessageNode {
  return dicts[locale] ?? zhDict;
}

export function isLocaleDictLoaded(locale: Language): boolean {
  return dicts[locale] !== undefined;
}

/** 按需加载语言词典：zh-CN 同步返回；en-US 首次动态 import 并缓存 */
export function preloadLocaleDict(locale: Language): Promise<MessageNode> {
  const cached = dicts[locale];
  if (cached) return Promise.resolve(cached);
  if (locale === 'en-US') {
    return import('@wbfm/shared/i18n/en-US').then((mod) => {
      const loaded = mod.enUS as MessageNode;
      dicts['en-US'] = loaded;
      return loaded;
    });
  }
  return Promise.resolve(zhDict);
}

/** 非 React 场景（SSE 回调/分享文本等）按当前 locale 构建翻译器；en 未加载时回退 zh-CN */
export function createLocaleTranslator(locale: Language): AppTranslator {
  return createTranslator(getLoadedDict(locale), {
    fallbackDict: zhDict,
    pluralRule: PLURAL_RULES[locale],
  });
}
