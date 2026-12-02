/** 桌宠域契约：命令/聊天语义键、模型 id 归一与 v6.3 表演能力契约 */
export {
  PET_CHAT_PROMPT_KEYS,
  PET_CHAT_REQUEST_CHANNEL,
  PET_QUICK_ACTIONS,
  isPetChatPromptKey,
} from './commands';
export type { PetChatPromptKey, PetQuickAction } from './commands';
export { normalizeAvatarModelId } from './model';
/** v6.3 M4：私聊标题/提示词/工具白名单 */
export * from './chat';
export * from './performance';
export * from './capabilities';
