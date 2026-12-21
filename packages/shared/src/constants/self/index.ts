/** v5.8 桌宠自我体系（「有自己」）常量：注入预算、抽取上限、反思节奏、表达频次。 */

/** self 块占可用窗口比例上限 */
export const CONTEXT_QUOTA_SELF = 0.05;
/** self 块 token 硬上限（v7.13：320 → 1600） */
export const SELF_BLOCK_MAX_TOKENS = 1600;
/** 注入叙事摘要字符上限（预算裁剪时保留的最小档案） */
export const SELF_NARRATIVE_PROMPT_MAX_CHARS = 120;

/** 来历 / 叙事 / 单条记忆与心愿的字符上限 */
export const SELF_ORIGIN_MAX_CHARS = 300;
export const SELF_NARRATIVE_MAX_CHARS = 240;
export const SELF_REFLECTION_SUMMARY_MAX_CHARS = 200;
export const SELF_MEMORY_MAX_CHARS = 80;
export const SELF_DESIRE_MAX_CHARS = 60;

/** 每回合抽取上限（v7.13：3→24、2→16） */
export const SELF_MEMORY_MAX_PER_TURN = 24;
export const SELF_DESIRE_MAX_PER_TURN = 16;
/** T1 候选有效期（天） */
export const SELF_CANDIDATE_TTL_DAYS = 7;

/** 心愿：同时 open 上限与默认过期天数（v7.13：20 → 100） */
export const SELF_DESIRE_MAX_OPEN = 100;
export const SELF_DESIRE_TTL_DAYS = 14;

/** 自学习：策略上限、EMA 系数、周衰减、置信度边界与退役阈值 */
export const SELF_STRATEGY_MAX_ACTIVE = 60;
export const SELF_STRATEGY_EMA_ALPHA = 0.2;
export const SELF_STRATEGY_WEEKLY_DECAY = 0.9;
export const SELF_STRATEGY_MIN_CONFIDENCE = 0.05;
export const SELF_STRATEGY_MAX_CONFIDENCE = 0.95;
export const SELF_STRATEGY_RETIRE_CONFIDENCE = 0.35;
export const SELF_STRATEGY_RETIRE_TRIALS = 5;

/** 反思：触发门槛、节流、手动手动间隔与版本保留 */
export const SELF_REFLECT_MIN_NEW_MEMORIES = 3;
export const SELF_REFLECT_MIN_HOURS = 20;
export const SELF_REFLECT_MANUAL_COOLDOWN_MINUTES = 60;
export const SELF_REFLECTION_RETENTION = 100;
/** 反思模型调用超时 */
export const SELF_REFLECT_TIMEOUT_MS = 60_000;

/** 自发小动作：待机门槛、最小间隔、每日上限 */
export const SELF_IDLE_SECONDS = 600;
export const SELF_EXPRESSION_MIN_GAP_MINUTES = 20;
export const SELF_EXPRESSION_DAILY_MAX = 48;
export const SELF_EXPRESSION_MIN_INTENSITY = 0.6;

/** 主动发起：忽略后的冷却小时数 */
export const SELF_INITIATIVE_IGNORE_COOLDOWN_HOURS = 24;
export const SELF_INITIATIVE_IGNORE_THRESHOLD = 3;

/** 审计：每 selfKey 保留条数（v7.13：1000 → 10000） */
export const SELF_EVENT_RETENTION = 10_000;

/** 导出格式标识与版本 */
export const SELF_EXPORT_FORMAT = 'wbfm-self-export';
export const SELF_EXPORT_VERSION = 1;

/** v5.9 导入上限与分页 */
export const SELF_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const SELF_IMPORT_MAX_MEMORIES = 500;
export const SELF_IMPORT_MAX_DESIRES = 100;
export const SELF_MEMORY_PAGE_SIZE = 50;

/** v5.9 关系/情绪写入自我记忆 */
export const SELF_RELATION_DAILY_MAX = 5;
export const SELF_RELATION_MIN_INTENSITY = 0.6;
export const SELF_RELATION_IMPORTANCE = 0.7;

/** v5.9 用户可编辑的策略文案上限 */
export const SELF_STRATEGY_STATEMENT_MAX_CHARS = 60;

/** v5.10 纪念日：每个 selfKey 上限（含停用）、标题长度、提前天数 */
export const SELF_DATE_MAX_TOTAL = 100;
export const SELF_DATE_TITLE_MAX_CHARS = 40;
export const SELF_DATE_LEAD_DAYS_MAX = 7;
/** 纪念日提醒独立日额度（v7.13：1 → 5） */
export const SELF_DATE_REMIND_DAILY_MAX = 5;
/** 导入上限（防御异常文件） */
export const SELF_IMPORT_MAX_DATES = 500;

/** v5.10 时间块：最多两行，字符上限（超出截断标题） */
export const SELF_TIME_BLOCK_MAX_LINES = 2;
export const SELF_TIME_BLOCK_MAX_CHARS = 80;
/** 时间块提示「临近的日子」的窗口（天） */
export const SELF_TIME_UPCOMING_DAYS = 7;

/** v5.10 时间线：默认/最大分页与记忆重要度门槛 */
export const SELF_TIMELINE_PAGE_SIZE = 20;
export const SELF_TIMELINE_MAX_LIMIT = 100;
export const SELF_TIMELINE_MEMORY_MIN_IMPORTANCE = 0.6;
export const SELF_TIMELINE_MEMORY_SCAN = 200;

/** v5.10 每周回顾：统计窗口与每周上限 */
export const SELF_REVIEW_WINDOW_DAYS = 7;
export const SELF_REVIEW_WEEKLY_MAX = 5;

/** v5.12 操作者近况：最多列出的会话数、整块字符上限、单条摘要字符上限（v7.13 5×） */
export const OPERATOR_OVERVIEW_MAX_ITEMS = 25;
export const OPERATOR_OVERVIEW_MAX_CHARS = 1500;
export const OPERATOR_OVERVIEW_ITEM_MAX_CHARS = 240;
/** 近况只回看最近多少天内有消息的会话 */
export const OPERATOR_OVERVIEW_WINDOW_DAYS = 30;

/** v5.12 按需细看：扫描条数、命中条数、重合度门槛与字符上限（v7.13 5×） */
export const OPERATOR_SEARCH_SCAN_LIMIT = 3000;
/** v5.14：FTS 候选上限与查询 3-gram 上限（召回从宽，2-gram 重排收窄） */
export const OPERATOR_SEARCH_FTS_LIMIT = 400;
export const OPERATOR_SEARCH_FTS_MAX_TERMS = 120;
export const OPERATOR_SEARCH_MAX_ITEMS = 15;
export const OPERATOR_SEARCH_MIN_OVERLAP = 2;
export const OPERATOR_SEARCH_ITEM_MAX_CHARS = 300;
export const OPERATOR_SEARCH_MAX_CHARS = 1100;
/** 检索回看窗口（天） */
export const OPERATOR_SEARCH_WINDOW_DAYS = 90;
