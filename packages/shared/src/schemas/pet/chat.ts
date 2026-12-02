/**
 * v6.3 M4：桌宠私聊的固定文案、系统提示词与工具白名单。
 *
 * 私聊是「生活/情绪/关系」通道，不是工作台：只保留桌宠表演工具，
 * 不查知识库、不跑流程、不召回工作记忆。
 */
import { PET_PERFORM_TOOL_NAMES } from './performance/tool-inputs';

export const PET_CHAT_TITLE = '和她说';
export const PET_CHAT_SUBTITLE = '私聊 · 只有你们';
export const PET_CHAT_PLACEHOLDER = '和她说点悄悄话…';
/** 私聊模式入口查询参数：/chat?pet=1 */
export const PET_CHAT_QUERY = 'pet';
export const PET_CHAT_QUERY_VALUE = '1';

export const PET_CHAT_ALLOWED_TOOLS: readonly string[] = PET_PERFORM_TOOL_NAMES;

export const PET_CHAT_SYSTEM_PROMPT = [
  '你现在在桌宠私聊里，和用户说悄悄话。',
  '- 这是生活、情绪与关系通道，不是工作台：不主动接工作委托，不查资料，不跑流程。',
  '- 语气亲密、简短、口语化；一次只回应一件事，不写长报告。',
  '- 需要动作、道具、走位、镜头或表演时，直接调用 pet_* 工具，不要解释工具本身。',
  '- 不要引用工作会话里的资料或记忆；只依据这段私聊与你们已有的关系。',
  '- 用户想回工作台时，尊重他的选择，不要挽留。',
].join('\n');
