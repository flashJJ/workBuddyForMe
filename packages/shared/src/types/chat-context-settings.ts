import type { AssistantCapabilityScopeOverrides, ProjectCapabilityScopeRule } from '../capability-scope';

/**
 * v4.8：对话上下文智能调控设置字段（单独成文件，避免 domain.ts 超行）。
 * 默认值见 core settings-service。
 */
export interface ChatContextSettingsFields {
  /** 装配前预判压缩（历史超 85% 水位先压缩；缺省 true） */
  contextPreflightCompactEnabled?: boolean;
  /** 小模型意图识别（缺省 false；关闭时纯规则零额外调用） */
  intentClassifierEnabled?: boolean;
  /** 意图识别模型（null=跟随默认对话模型） */
  intentClassifierModelId?: string | null;
  /** v4.20：长会话分块/虚拟化渲染（缺省 true；关闭后与 v4.19 一致） */
  chatVirtualizationEnabled?: boolean;
  /** v7.52：全局默认知识库（settings KV；上下文并集基座，助手空数组默认继承；读时钳制去重） */
  globalDefaultKnowledgeBaseIds?: string[];
  /** v7.53：全局默认技能集合（空=全部全局已启用技能；仅 inherit 作用域使用） */
  globalDefaultSkillNames?: string[];
  /** v7.53：全局默认工具集合（内置/流程/MCP 限定名；仅 inherit 作用域使用） */
  globalDefaultToolNames?: string[];
  /** v7.53：全局默认 MCP 服务器名集合（连接后其工具进入默认） */
  globalDefaultMcpServerNames?: string[];
  /** v7.53：助手能力作用域三态覆盖（按助手 ID；缺省按字段兼容映射） */
  assistantCapabilityScopes?: Record<string, AssistantCapabilityScopeOverrides>;
  /** v7.53：项目能力收紧（按项目 ID；只收紧不扩权） */
  projectCapabilityScopes?: Record<string, ProjectCapabilityScopeRule>;
}
