import { createHash } from 'node:crypto';
import { canonicalJson } from '@wbfm/shared/schemas';

/**
 * v7.36-22 会话能力视图（纯模块）：助手能力配置 × 会话类型 × 会话附加能力
 * → 允许工具集 + 来源说明 + 稳定来源指纹。
 *
 * 不变量：形象 / 声线 / 桌宠外观 / 语气 / 角色卡 / 提示词等展示层字段不进入输入与计算；
 * 同一助手只切换展示层前后，allowedTools 与 sourceFingerprint 完全一致。
 * 本模块不依赖 DB / 运行时服务 / React，只输出「允许发现的工具集」；
 * 策略 deny、permissionMode、HITL 审批与桌面票据仍由门控链路独立实时执行。
 */

export const CAPABILITY_SESSION_TYPES = ['chat', 'task', 'meeting', 'collab'] as const;
export type CapabilitySession = (typeof CAPABILITY_SESSION_TYPES)[number];

/** 工具来源：助手显式白名单 / 运行时隐式注入 / 会话类型附加 */
export type CapabilityToolOrigin = 'assistant' | 'implicit' | 'session';

export interface CapabilityToolEntry {
  name: string;
  origin: CapabilityToolOrigin;
  /** 稳定来源说明（不含提示词/参数/密钥） */
  reason: string;
}

/** 助手能力源（只含能力字段；展示层不得混入） */
export interface AssistantCapabilityConfig {
  id: string | null;
  enabledTools: readonly string[];
  memoryEnabled: boolean;
}

/** 聊天运行时隐式能力输入（由运行时 deps 派生，纯布尔/名称列表） */
export interface CapabilityRuntimeInputs {
  /** 已发布流程工具名（按声明顺序） */
  flowTools?: readonly string[];
  /** 记忆工作区工具可用 */
  memoryWorkspace?: boolean;
  /** 桌宠表演桥可用 */
  pet?: boolean;
}

/** 会话类型显式附加能力（task 内置桌面 / meeting 只读工具 / collab 子域展开） */
export interface CapabilitySessionTool {
  name: string;
  reason: string;
}

export interface CompileCapabilityViewInput {
  session: CapabilitySession;
  assistant?: AssistantCapabilityConfig | null;
  /** chat：是否注入已发布流程工具（缺省 true；轻量回合/私聊可关） */
  includeFlows?: boolean;
  /** chat：运行时隐式能力 */
  runtime?: CapabilityRuntimeInputs;
  /** 会话类型附加能力 */
  sessionTools?: readonly CapabilitySessionTool[];
  /** collab：父运行能力快照；提供时子工具必须落在父快照内（child ⊆ parent） */
  parentAllowedTools?: readonly string[] | null;
  /** 安全上下文：仅进入来源指纹，不改变 allowedTools */
  permissionMode?: string | null;
  policyLimitedTools?: readonly string[];
  /** chat：助手显式工具可解析性门（与运行时 resolveTool 同源；缺省全部可解析） */
  isResolvable?: (name: string) => boolean;
}

export interface SessionCapabilityView {
  session: CapabilitySession;
  assistantId: string | null;
  allowedTools: string[];
  entries: CapabilityToolEntry[];
  /** collab：落在父快照之外被拒绝的子工具名 */
  deniedTools: string[];
  /** sha256(规范化输入 + 允许工具集)，不含提示词/参数/密钥 */
  sourceFingerprint: string;
}

/** 任务模式内置桌面能力（与 task-launcher 既有基线同序同项） */
export const TASK_COMPUTER_BUILTIN_TOOLS = [
  'screen_snapshot',
  'mouse_move',
  'mouse_click',
  'mouse_scroll',
  'keyboard_type',
  'keyboard_press',
  'window_list',
  'window_focus',
  'app_launch',
  'uia_list',
  'browser_open',
  'browser_read',
  'browser_snapshot',
  'browser_observe',
  'browser_click',
  'browser_type',
  'browser_close',
  'desktop_observe',
] as const;

/** 记忆工作区工具注入顺序（与 memoryTools 数组一致，测试锁定） */
export const CHAT_MEMORY_TOOLS = [
  'memory_list',
  'memory_read',
  'memory_search',
  'memory_write',
  'memory_append',
  'memory_link',
  'memory_history',
  'memory_delete',
  'memory_restore',
  'memory_propose_change',
] as const;

/** 桌宠表演工具注入顺序（与 PET_PERFORM_TOOLS 数组一致，测试锁定） */
export const CHAT_PET_TOOLS = [
  'pet_capabilities',
  'pet_say',
  'pet_act',
  'pet_prop',
  'pet_stage',
  'pet_perform',
  'pet_approach',
] as const;

/** 协作 desktop 工具域展开清单（与 executor-adapter DESKTOP_BUILTIN_TOOLS 同序同项） */
export const COLLAB_DESKTOP_SCOPE_TOOLS = [
  'screen_snapshot',
  'mouse_move',
  'mouse_click',
  'mouse_scroll',
  'keyboard_type',
  'keyboard_press',
  'window_list',
  'window_focus',
  'app_launch',
  'uia_list',
] as const;

/** 从助手视图只抽取能力字段（展示字段一律丢弃，避免误入指纹/计算） */
export function assistantCapabilityOf(assistant: {
  id?: string | null;
  enabledTools?: readonly string[] | null;
  memoryEnabled?: boolean | null;
}): AssistantCapabilityConfig {
  return {
    id: assistant.id ?? null,
    enabledTools: Array.isArray(assistant.enabledTools) ? [...assistant.enabledTools] : [],
    memoryEnabled: Boolean(assistant.memoryEnabled),
  };
}

/** 编译会话能力视图（纯函数，确定性输出） */
export function compileSessionCapabilityView(input: CompileCapabilityViewInput): SessionCapabilityView {
  const assistant = input.assistant ?? null;
  const entries: CapabilityToolEntry[] = [];
  const deniedTools: string[] = [];
  const seen = new Set<string>();
  const add = (name: string, origin: CapabilityToolOrigin, reason: string): void => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    entries.push({ name, origin, reason });
  };
  const chatNonEmpty = input.session === 'chat' && Boolean(assistant) && assistant!.enabledTools.length > 0;

  if (input.session === 'chat') {
    if (assistant && assistant.enabledTools.length === 0) {
      // 空白名单旧边界：仅记忆助手额外获得只读故事回忆（不注入流程/工作区/桌宠）
      if (assistant.memoryEnabled) add('story_recall', 'implicit', 'memory:story_recall');
    } else if (assistant) {
      const resolvable = input.isResolvable ?? (() => true);
      for (const name of assistant.enabledTools) {
        if (resolvable(name)) add(name, 'assistant', 'assistant:enabledTools');
      }
      if (input.includeFlows !== false) {
        for (const name of input.runtime?.flowTools ?? []) add(name, 'implicit', 'flow:published');
      }
      if (seen.has('fetch_webpage')) add('read_fetched', 'implicit', 'fetch_webpage:read_fetched');
      if (assistant.memoryEnabled) {
        add('story_recall', 'implicit', 'memory:story_recall');
        if (input.runtime?.memoryWorkspace) {
          for (const name of CHAT_MEMORY_TOOLS) add(name, 'implicit', 'memory:workspace');
        }
      }
      if (input.runtime?.pet) {
        for (const name of CHAT_PET_TOOLS) add(name, 'implicit', 'pet:performance');
        add('desktop_observe', 'implicit', 'pet:desktop_observe');
      }
    }
  } else if (input.session === 'task') {
    if (assistant) for (const name of assistant.enabledTools) add(name, 'assistant', 'assistant:enabledTools');
    for (const name of TASK_COMPUTER_BUILTIN_TOOLS) add(name, 'session', 'task:computer_builtin');
    for (const tool of input.sessionTools ?? []) add(tool.name, 'session', tool.reason);
  } else if (input.session === 'meeting') {
    // 首批只锁定现状：会议仅用会议上下文显式授权的只读工具，不继承助手白名单
    for (const tool of input.sessionTools ?? []) add(tool.name, 'session', tool.reason);
  } else {
    const parent = input.parentAllowedTools ? new Set(input.parentAllowedTools) : null;
    const denied = new Set<string>();
    for (const tool of input.sessionTools ?? []) {
      if (parent && !parent.has(tool.name)) {
        if (!denied.has(tool.name)) {
          denied.add(tool.name);
          deniedTools.push(tool.name);
        }
        continue;
      }
      add(tool.name, 'session', tool.reason);
    }
  }

  const allowedTools = entries.map((entry) => entry.name);
  // 规范化输入：只取影响有效能力集的字段 + 安全上下文；展示层字段不参与
  const material = {
    version: 1,
    session: input.session,
    assistantId: assistant?.id ?? null,
    assistantEnabledTools: assistant ? [...assistant.enabledTools] : [],
    memoryEnabled: assistant?.memoryEnabled ?? false,
    includeFlows: input.session === 'chat' ? input.includeFlows !== false : null,
    flowTools:
      chatNonEmpty && input.includeFlows !== false ? [...(input.runtime?.flowTools ?? [])] : [],
    memoryWorkspace:
      chatNonEmpty && Boolean(assistant!.memoryEnabled) && Boolean(input.runtime?.memoryWorkspace),
    pet: chatNonEmpty && Boolean(input.runtime?.pet),
    sessionTools: (input.sessionTools ?? []).map((tool) => tool.name),
    parentAllowedTools: input.parentAllowedTools ? [...input.parentAllowedTools] : null,
    permissionMode: input.permissionMode ?? null,
    policyLimitedTools: [...(input.policyLimitedTools ?? [])],
    allowedTools,
  };
  const sourceFingerprint = createHash('sha256').update(canonicalJson(material)).digest('hex');
  return {
    session: input.session,
    assistantId: assistant?.id ?? null,
    allowedTools,
    entries,
    deniedTools,
    sourceFingerprint,
  };
}

/** 模型不支持工具/无可用工具时的空能力视图（可与真实视图同构比较） */
export function emptySessionCapabilityView(session: CapabilitySession): SessionCapabilityView {
  return compileSessionCapabilityView({ session, assistant: null, includeFlows: false });
}
