/** 长期记忆域：检索阈值、写入去重、提取上限与遗忘（软归档）策略 */

/**
 * v0.5 长期记忆：
 * - 提问时按用户消息向量检索 MEMORY_TOP_K 条，L2 距离（单位向量）超过
 *   MEMORY_RECALL_MAX_DISTANCE 的丢弃——归一化向量 L2≈sqrt(2-2cos)，
 *   1.05 约等于余弦相似度 0.45。该值按小型本地嵌入模型（qwen3-embedding:0.6b）
 *   在 scripts/eval golden set 上实测校准：短中文问句与其记忆的余弦常在
 *   0.5~0.65 区间，0.78（cos 0.70）会导致几乎零召回；放宽后由 MEMORY_TOP_K
 *   限量、system 提示「无关无需提及」兜底降噪；
 * - 写入去重：与最近邻距离 ≤ MEMORY_DUPLICATE_MAX_DISTANCE（≈cos 0.94）
 *   视为同一记忆，更新合并而非新建；
 * - MEMORY_BLOCK_RESERVE 为注入 system 的记忆块预留空间。
 */
export const MEMORY_TOP_K = 15;
export const MEMORY_RECALL_MAX_DISTANCE = 1.05;
export const MEMORY_DUPLICATE_MAX_DISTANCE = 0.35;
export const MEMORY_BLOCK_RESERVE_TOKENS = 2048;
/** 单次回合提取候选记忆的上限，防止小模型输出失控（v7.13：5 → 25） */
export const MEMORY_EXTRACT_MAX_ITEMS = 25;
/** 重要性取值范围（模型打分） */
export const MEMORY_IMPORTANCE_MIN = 0;
export const MEMORY_IMPORTANCE_MAX = 1;

/**
 * v2.26 P2 遗忘策略（软归档，可在管理页恢复）：
 * decay_score = importance × recency × usage，周任务按年龄分档归档；
 * - recency：按类别半衰期指数衰减（见 MEMORY_HALF_LIFE_DAYS）；
 * - usage：0 次召回 0.3，每次 +0.2，上限 1（常被召回的记忆更抗衰）；
 * - 分档：30 天内不归档；30-90 天 score<0.05；90-180 天 <0.10；180 天以上 <0.20；
 * - 只归档（status=archived）不删除；置顶与 constraint 不参与衰减。
 * 任务借回合成功后机会执行，两次运行至少间隔 MEMORY_DECAY_INTERVAL_DAYS 天；
 * 会话压缩摘要作为情景记忆（event）入库时使用固定重要性。
 */
export const MEMORY_DECAY_INTERVAL_DAYS = 7;
export const MEMORY_DECAY_MIN_AGE_DAYS = 30;
export const MEMORY_DECAY_USAGE_BASE = 0.3;
export const MEMORY_DECAY_USAGE_STEP = 0.2;
export const MEMORY_DECAY_SCAN_LIMIT = 500;
/** 年龄分档阈值（ageDays 落在 [前一档上限, 本档上限) 区间） */
export const MEMORY_DECAY_TIERS = [
  { maxAgeDays: 90, threshold: 0.05 },
  { maxAgeDays: 180, threshold: 0.1 },
  { maxAgeDays: Number.POSITIVE_INFINITY, threshold: 0.2 },
] as const;
export const MEMORY_SUMMARY_IMPORTANCE = 0.6;

/** v2.26 P2 线上计数：召回会话累计次数与零召回次数（meta 表键） */
export const MEMORY_RECALL_TOTAL_META_KEY = 'memory_recall_total';
export const MEMORY_RECALL_ZERO_META_KEY = 'memory_recall_zero';

/**
 * v2.28 P1 审计轮转：
 * - 过期事件按 (action, actor) 聚合后删除原文，计数保留在 memory_event_rollups；
 * - 保留期可选 30 / 90 / 180 天或永久（0），缺省 90 天；
 * - 轮转后最近一次执行时间写入 meta（设置页展示）。
 */
export const MEMORY_EVENT_RETENTION_DAYS = [30, 90, 180, 0] as const;
export const MEMORY_EVENT_RETENTION_DEFAULT_DAYS = 90;
export const MEMORY_EVENT_ROLLUP_META_KEY = 'memory_event_rollup_last_at';

/**
 * v2.26 混合召回与生命周期：
 * - 候选池：向量与 FTS 各取 MEMORY_HYBRID_CANDIDATES 条后融合；
 * - 融合权重：语义 0.55 / 关键词 0.20 / 重要性 0.15 / 新鲜度 0.10；
 *   无嵌入模型时语义权重并入关键词（0.75 / 0.15 / 0.10），保证关键词可召回；
 * - 下限：融合分低于 MEMORY_RECALL_MIN_SCORE 丢弃；
 * - 置顶：constraint/pinned 记忆融合分下限提到 MEMORY_PINNED_MIN_SCORE，
 *   每轮最多注入 MEMORY_PINNED_LIMIT 条；
 * - 新鲜度半衰期：事实/偏好 180 天，事件 60 天，共同经历 365 天，约束不衰减。
 */
export const MEMORY_HYBRID_CANDIDATES = 100;
export const MEMORY_SEMANTIC_WEIGHT = 0.55;
export const MEMORY_LEXICAL_WEIGHT = 0.2;
export const MEMORY_IMPORTANCE_WEIGHT = 0.15;
export const MEMORY_RECENCY_WEIGHT = 0.1;
export const MEMORY_RECALL_MIN_SCORE = 0.5;
export const MEMORY_PINNED_MIN_SCORE = 0.9;
export const MEMORY_PINNED_LIMIT = 15;
/** 实时硬约束写入的重要性下限（不调用 LLM，规则命中即高置信） */
export const MEMORY_CONSTRAINT_MIN_IMPORTANCE = 0.95;

export const MEMORY_HALF_LIFE_DAYS: Record<string, number> = {
  fact: 180,
  preference: 180,
  event: 60,
  relationship: 365,
  // 约束不随时间衰减（极大半衰期等价于 recency≈1）
  constraint: 36500,
};

/**
 * v2.31 记忆关系边与一跳召回：
 * - 只记录可解释的来源关系：同一条助手消息 same_source（权重 0.8）；
 * - 召回在融合排序后取最高分 2 条作种子，对端分数 = 种子分 × 边权；
 * - 邻居最多 2 条且总数仍为 MEMORY_TOP_K，置顶配额不变；
 * - 约束与置顶记忆不建边、不作为邻居（它们已固定注入）。
 */
export const MEMORY_EDGE_SAME_SOURCE_WEIGHT = 0.8;
export const MEMORY_EDGE_CO_TURN_WEIGHT = 0.65;
export const MEMORY_NEIGHBOR_SEED_LIMIT = 10;
export const MEMORY_NEIGHBOR_LIMIT = 10;

/** v2.31 观测：邻居召回累计次数与最近一次整理时间（meta 表键） */
export const MEMORY_NEIGHBOR_META_KEY = 'memory_neighbor_total';
export const MEMORY_CONSOLIDATE_META_KEY = 'memory_consolidate_last_at';
export const MEMORY_CONSOLIDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const MEMORY_CONSOLIDATE_SCAN_LIMIT = 1000;

/**
 * v5.3 虚拟记忆工作区：自由笔记/wiki 的路径、配额、预加载与 dreaming 预算。
 * 路径只允许固定目录；正文存数据库，不落真实文件。
 */
export const MEMORY_WORKSPACE_ROOT = '/memory';
export const MEMORY_WORKSPACE_MAX_FILE_BYTES = 262_144;
export const MEMORY_WORKSPACE_MAX_TOTAL_BYTES = 8_388_608;
export const MEMORY_WORKSPACE_MAX_FILES = 1_000;
export const MEMORY_WORKSPACE_MAX_PATH_LENGTH = 160;
export const MEMORY_WORKSPACE_MAX_DEPTH = 3;
export const MEMORY_WORKSPACE_MAX_TOOL_OUTPUT_BYTES = 32_768;
export const MEMORY_WORKSPACE_DASHBOARD_MAX_LINES = 200;
export const MEMORY_WORKSPACE_DASHBOARD_MAX_BYTES = 25_600;
export const MEMORY_WORKSPACE_DASHBOARD_MAX_TOKENS = 2_000;
export const MEMORY_WORKSPACE_TOC_MAX_ITEMS = 30;
export const MEMORY_WORKSPACE_TOC_MAX_TOKENS = 100;
export const MEMORY_WORKSPACE_RECALL_MAX_ITEMS = 10;
export const MEMORY_WORKSPACE_RECALL_MAX_TOKENS = 2_000;
export const MEMORY_WORKSPACE_SNIPPET_MAX_CHARS = 200;
export const MEMORY_WORKSPACE_REVISION_RETENTION = 200;
export const MEMORY_WORKSPACE_BACKUP_REVISION_LIMIT = 10;
export const MEMORY_WORKSPACE_EVENT_RETENTION = 1_000;
export const MEMORY_WORKSPACE_DREAM_MAX_ACTIONS = 50;
export const MEMORY_WORKSPACE_DREAM_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const MEMORY_WORKSPACE_DREAM_MAX_INPUT_TOKENS = 20_000;
export const MEMORY_WORKSPACE_DREAM_MAX_OUTPUT_TOKENS = 5_000;
export const MEMORY_WORKSPACE_DREAM_TIMEOUT_MS = 60_000;
export const MEMORY_WORKSPACE_DAILY_TOKEN_BUDGET = 200_000;
export const MEMORY_WORKSPACE_T1_REVIEW_HOURS = 24;
export const MEMORY_WORKSPACE_T2_REVIEW_HOURS = 168;
/** v5.4：Markdown 导入单次最多文件数（zip 内同算） */
export const MEMORY_WORKSPACE_IMPORT_MAX_FILES = 200;
export const MEMORY_WORKSPACE_PROMOTE_MIN_CONFIDENCE = 0.8;
export const MEMORY_WORKSPACE_CORRECT_MIN_CONFIDENCE = 0.7;
export const MEMORY_WORKSPACE_DREAM_LAST_AT_META_KEY = 'memory_workspace_dream_last_at';
export const MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY = 'memory_workspace_dream_summary';
export const MEMORY_WORKSPACE_DREAM_DAILY_META_KEY = 'memory_workspace_dream_daily';
export const MEMORY_WORKSPACE_RECALL_TOTAL_META_KEY = 'memory_workspace_recall_total';
export const MEMORY_WORKSPACE_RECALL_HIT_META_KEY = 'memory_workspace_recall_hit';

