/**
 * v7.35 M5：schema 数组/字段硬编码上限的统一常量为唯一事实源。
 * 独立子路径（constants/schema-limits）供 schema 直接引用，避免反向拉入 constants barrel（C3）。
 * 经 constants/index.ts 再导出，公开面同样可用 `@wbfm/shared/constants` 读取。
 */
export const SCHEMA_LIMITS = {
  /** agent 结果：单条工具调用摘要长度 / 工具调用条数 / 未完成项条数 */
  AGENT_TOOL_CALL_CHARS: 120,
  AGENT_TOOL_CALLS: 100,
  AGENT_UNFINISHED: 20,
  /** branch 产物引用条数 */
  BRANCH_ARTIFACTS: 50,
  /** capability 依赖声明条数 */
  CAPABILITY_DEPENDENCIES: 20,
  /** 上下文智能：事实条数与键长度 / 决策与悬空项条数及单条长度 */
  CONTEXT_FACTS: 20,
  CONTEXT_FACT_KEY_CHARS: 80,
  CONTEXT_DECISIONS: 10,
  CONTEXT_OPEN_LOOPS: 10,
  CONTEXT_ITEM_CHARS: 300,
  /** 上下文摘要：事实与决策条数 */
  CONTEXT_SUMMARY_FACTS: 20,
  CONTEXT_SUMMARY_DECISIONS: 10,
  /** 无人值守策略允许工具条数 */
  FLOW_UNATTENDED_ALLOWED: 50,
  /** 技能权限摘要条数 */
  SKILL_PERMISSIONS: 3,
  /** 隔离网页会话：域名规则条数与单条长度 */
  BROWSER_DOMAIN_RULES: 100,
  BROWSER_DOMAIN_CHARS: 200,
  /** 屏幕感知：启动参数条数与单条长度 */
  COMPUTER_ARGS: 8,
  COMPUTER_ARG_CHARS: 260,
  /** 舞台指令：出镜成员条数 */
  STAGE_CAST_MEMBERS: 5,
  /** 设置：音色收藏条数 */
  VOICE_FAVORITES: 20,
  /** v7.52：设置全局默认知识库条数 */
  GLOBAL_DEFAULT_KNOWLEDGE_BASES: 20,
  /** v7.53：全局默认能力集合条数与作用域覆盖记录上限 */
  GLOBAL_DEFAULT_SKILLS: 50,
  GLOBAL_DEFAULT_TOOLS: 100,
  GLOBAL_DEFAULT_MCP_SERVERS: 20,
  CAPABILITY_SCOPE_RECORDS: 200,
  /** .wbfm-pack 内容上限 */
  PACK_CHARACTER_CARDS: 100,
  PACK_STAGE_SCENES: 50,
  PACK_STAGE_BACKGROUNDS: 20,
  /** 工作事件：条件条数上限 */
  WORK_EVENT_CONDITIONS: 4,
} as const;
