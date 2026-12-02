/**
 * v6.3 M4：私聊回合的助手投影（纯函数）。
 *
 * 私聊只保留桌宠表演工具；不绑知识库、不跑技能/流程、不召回工作记忆。
 * 通过克隆助手实现，不改库里的助手配置，也不影响工作台会话。
 */
import { PET_CHAT_ALLOWED_TOOLS } from '@wbfm/shared/schemas';
import type { Assistant } from '@wbfm/shared/types';

/** 私聊技能白名单占位：不匹配任何已启用技能，等价于关闭技能 */
const PET_CHAT_SKILL_SENTINEL = '__pet_chat__';

export function toPetChatAssistant(assistant: Assistant): Assistant {
  return {
    ...assistant,
    enabledTools: [...PET_CHAT_ALLOWED_TOOLS],
    knowledgeBaseIds: [],
    retrieveAlways: false,
    memoryEnabled: false,
    skillNames: [PET_CHAT_SKILL_SENTINEL],
    stagePlan: null,
  };
}
