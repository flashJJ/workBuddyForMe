/**
 * @wbfm/shared/i18n/runtime：i18n 运行时（不含 zh/en 词典）。
 * v7.70 ARC-06：客户端默认同步加载 zh-CN 词典；en-US 通过 @wbfm/shared/i18n/en-US
 * 动态 import 按需加载，避免根 layout 静态打包双语词典。
 */
export type {
  DeepPartialMessages,
  MessageKeyPaths,
  MessageNode,
  MessageVars,
  MissingContext,
  MissingReason,
  PluralForm,
  PluralRule,
} from './types';
export { PLURAL_RULES } from './plural-rules';
export { createTranslator, lookup, translate, type TranslateOptions } from './t';
export {
  encodeSystemMessage,
  parseSystemMessage,
  renderEmbeddedMessages,
  type SystemMessageRef,
} from './system-message';
