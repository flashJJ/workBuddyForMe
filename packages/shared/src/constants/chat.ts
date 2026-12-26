/** 对话域：分片/RAG 检索、上下文 token 预算、历史压缩与流式超时 */

/** 知识库默认分片参数 */
export const DEFAULT_CHUNK_SIZE = 500;
export const DEFAULT_CHUNK_OVERLAP = 80;
export const MIN_CHUNK_SIZE = 100;
export const MAX_CHUNK_SIZE = 4000;

/** RAG 默认检索条数 */
export const DEFAULT_TOP_K = 4;

/**
 * v0.5 Token 预算（对话历史按预算组装）：
 * 模型未配置 contextWindow 时的兜底上下文预算（v7.13：8192 → 65536）。
 */
export const DEFAULT_CONTEXT_TOKEN_BUDGET = 65536;
/**
 * 预算安全系数：字符粗估与模型真实 tokenizer 存在偏差（中文/JSON/代码普遍低估），
 * 所有区块按 contextWindow×0.9 做硬上限，给真实分词与消息结构留余量。
 */
export const CONTEXT_BUDGET_SAFETY_RATIO = 0.9;
/** RAG 资料块单段值得注入的最小 token 预算；剩余空间小于此值宁可不注入资料 */
export const RAG_CHUNK_MIN_TOKENS = 96;
/**
 * Ollama 运行时默认上下文窗口（num_ctx 默认值；与架构上限无关）。
 * /api/tags 的 details.context_length 是模型训练上限（如 qwen2.5=32768），
 * 不是服务端实际 num_ctx（默认 4096），模型发现时必须用此值，否则会向
 * 4096 窗口发 3 万 token 请求触发 exceed_context_size_error。
 */
export const OLLAMA_DEFAULT_CONTEXT_WINDOW = 4096;
/** 历史条数安全帽：token 预算裁剪之外的极端长会话兜底（v7.13：200 → 1000） */
export const HISTORY_MESSAGE_SAFETY_CAP = 1000;
/**
 * v1.8 M3：上下文条数（用户设置，服务端钳制为准）。
 * 条数裁剪先于 token 预算裁剪：先取最近 N 条，再在窗口内做 token 双保险。
 */
export const DEFAULT_CONTEXT_MESSAGES = 100;
export const CONTEXT_MESSAGES_MIN = 2;
export const CONTEXT_MESSAGES_MAX = 250;
/** v1.8 M3：全局追加提示词长度上限 */
export const GLOBAL_APPEND_PROMPT_MAX = 2000;
/** 为模型回答预留的输出 token（无上次真实 usage 时使用） */
export const OUTPUT_RESERVE_TOKENS = 2048;
/**
 * v4.8.1：输出预留按窗口比例化——小窗口（如本地 4K）下固定 2048 会吃掉一半窗口，
 * 导致原文预算为 0。实际预留 = clamp(窗口 × 15%, 512, 2048)。
 */
export const OUTPUT_RESERVE_RATIO = 0.15;
export const OUTPUT_RESERVE_MIN_TOKENS = 512;
/** 上次 completion 校准预留时的硬上限（占窗口比例），避免长回答吃光历史 */
export const OUTPUT_RESERVE_MAX_WINDOW_RATIO = 0.4;
/**
 * v4.8.1：小窗口阈值。窗口低于该值时按预算退化——
 * 技能提示/技能工具声明可裁剪，摘要退回纯文本（不做结构化抽取与保真重试）。
 */
export const SMALL_CONTEXT_WINDOW_TOKENS = 8192;
/** 裁剪技能块后仍希望留出的最小原文预算 */
export const MIN_HISTORY_BUDGET_TOKENS = 512;

/**
 * 回合后旁路任务（对话摘要压缩 + 长期记忆提取）的整体超时。
 * 这些任务在 done 之后异步执行，不阻塞用户；超时主动中止，防止后台 LLM 调用悬挂。
 */
export const POST_TURN_JOBS_TIMEOUT_MS = 120_000;
/**
 * 流式对话的块间空闲超时：响应头到达后，若该时长内没有任何增量数据则判上游挂起。
 * 连接超时只覆盖首字节，本常量覆盖生成中途卡死（本地模型高负载/长上下文场景）。
 */
export const CHAT_STREAM_IDLE_TIMEOUT_MS = 120_000;

/**
 * v0.5 对话自动压缩（递归摘要）：
 * 历史占用超过历史预算的该比例时触发摘要压缩；
 * 最近逐字消息保留历史预算的该比例（至少保护 COMPACTION_MIN_KEEP_MESSAGES 条）；
 * SUMMARY_BLOCK_RESERVE 为注入 system 的摘要块预留空间。
 */
export const COMPACTION_TRIGGER_RATIO = 0.7;
export const COMPACTION_KEEP_RATIO = 0.5;
export const COMPACTION_MIN_KEEP_MESSAGES = 4;
export const SUMMARY_BLOCK_RESERVE_TOKENS = 512;

/**
 * v2.26 P1 上下文分层预算配额（占安全窗口比例）：
 * 原文 50% / 摘要 25% / 结构化事实 10% / 长期记忆 10%（输出预留 5% 由
 * OUTPUT_RESERVE_TOKENS 统一扣除）。配额是硬上限，不是强制分配，
 * 无内容时其余区块可使用剩余空间。
 */
export const CONTEXT_QUOTA_HISTORY = 0.5;
export const CONTEXT_QUOTA_SUMMARY = 0.25;
export const CONTEXT_QUOTA_FACTS = 0.1;
export const CONTEXT_QUOTA_MEMORY = 0.1;

/**
 * v4.8 对话意图识别：
 * 低于该置信度不改变现有装配策略（只加资源，不减资源，避免误判导致漏检索）。
 */
export const INTENT_LOW_CONFIDENCE = 0.6;
/** 可选小模型分类器超时；超时/未配置时回退纯规则（本地小模型冷启动留余量） */
export const INTENT_CLASSIFIER_TIMEOUT_MS = 2_500;
/** 预判压缩水位：历史估算占可用窗口比例超过该值时，先压缩再请求 */
export const CONTEXT_PREFLIGHT_TRIGGER_RATIO = 0.85;

/** 单会话结构化事实保留上限（按 kind 分组后按更新时间截断；v7.13：30 → 150） */
export const CONVERSATION_FACT_MAX_ITEMS = 150;
/** 工作记忆检查点 TTL（分钟）：任务无推进则自动过期归档 */
export const TASK_CHECKPOINT_TTL_MINUTES = 120;
/** 工作记忆检查点注入 system 的硬限长 */
export const TASK_CHECKPOINT_BLOCK_RESERVE_TOKENS = 384;

/** v7.37：进行中任务只读进度摘要（候选 24）——条数上限 / 最近一步摘要字数 / 注入预算 / 无更新降级 TTL */
export const TASK_PROGRESS_MAX_RUNS = 5;
export const TASK_PROGRESS_SUMMARY_MAX_CHARS = 120;
export const TASK_PROGRESS_BLOCK_RESERVE_TOKENS = 256;
export const TASK_PROGRESS_STALE_MS = 300_000;

/** 外部请求默认超时（ms），SSE 不设短超时 */
export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;
export const CONNECTION_TEST_TIMEOUT_MS = 10_000;

/**
 * 聊天流式请求的连接建立超时（响应头到达前）：
 * 本地大模型冷加载（如 qwen2.5-vl 7B 约 6GB 装载）首字节可能超 60s，
 * 仅在响应头迟迟不到时才触发；连不上/DNS 失败仍会立即报错。
 */
export const CHAT_CONNECT_TIMEOUT_MS = 180_000;
