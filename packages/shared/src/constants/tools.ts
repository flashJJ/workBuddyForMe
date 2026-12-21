/** 工具/MCP/Skill 域：内置工具枚举、MCP 护栏、技能包限制与工具调用安全护栏 */

/** v0.2 内置工具（默认只读）；助手通过 enabledTools 白名单授权（v0.7 新增 screen_snapshot） */
export const TOOL_NAMES = [
  'current_time',
  'knowledge_search',
  'web_search',
  'fetch_webpage',
  'screen_snapshot',
  // v2.17 M4 能力目录（安装为 write，需 HITL）
  'capability_search',
  'capability_install',
  // v2.30 已安装能力清单（只读）
  'capability_list',
  // v2.18 M1 产物文件（write）
  'artifact_write',
  // v2.18 M2 结构化图表（write，渲染后落盘）
  'diagram_render',
  // v0.7 M2 键鼠 / 窗口 / UIA
  'mouse_move',
  'mouse_click',
  'mouse_scroll',
  'keyboard_type',
  'keyboard_press',
  'window_list',
  'uia_list',
  'window_focus',
  'app_launch',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * v2.17：联网搜索 provider 类型；v2.24 增加需 API Key 的 Brave / Tavily。
 * SearXNG 支持自建或公共实例；Brave / Tavily 走官方 API，稳定性更好。
 */
export const SEARCH_PROVIDER_KINDS = ['none', 'searxng', 'brave', 'tavily', 'mock'] as const;
export type SearchProviderKind = (typeof SEARCH_PROVIDER_KINDS)[number];

/** 需要 API Key 的 provider（设置页据此显示密钥输入与保存入口） */
export const SEARCH_KEY_PROVIDERS = ['brave', 'tavily'] as const;
export type SearchKeyProvider = (typeof SEARCH_KEY_PROVIDERS)[number];

export const SEARCH_MAX_RESULTS_MIN = 1;
export const SEARCH_MAX_RESULTS_MAX = 8;
export const SEARCH_MAX_RESULTS_DEFAULT = 5;
export const SEARCH_TIMEOUT_MIN_MS = 1_000;
export const SEARCH_TIMEOUT_MAX_MS = 30_000;
export const SEARCH_TIMEOUT_DEFAULT_MS = 10_000;
export const SEARCH_QUERY_MAX_CHARS = 200;

/**
 * 公共 SearXNG 实例预设（零配置试用）。
 *
 * 是否开放 `format=json` 由实例维护者决定，无法在客户端预判；测试连接失败时
 * 换一个实例，或改用自建。排序按社区常见度，不代表可用性承诺。
 */
export const SEARCH_PUBLIC_INSTANCES = [
  { label: 'searx.be', endpoint: 'https://searx.be' },
  { label: 'priv.au', endpoint: 'https://priv.au' },
  { label: 'searxng.site', endpoint: 'https://searxng.site' },
  { label: 'baresearch.org', endpoint: 'https://baresearch.org' },
  { label: 'search.inetol.net', endpoint: 'https://search.inetol.net' },
] as const;
export type SearchPublicInstance = (typeof SEARCH_PUBLIC_INSTANCES)[number];

/**
 * v0.6 MCP（Model Context Protocol）：
 * - 助手 enabledTools 从固定枚举放宽为字符串（内置名或 mcp:<server>:<tool>）；
 * - 服务器名即命名空间，必须标识符安全（工具名要回传给模型的 function-calling，
 *   需满足 [a-zA-Z0-9_-] 约束）；
 * - transport 本期实现 stdio，http（Streamable HTTP）为 M2 预留。
 */
export const MCP_TRANSPORTS = ['stdio', 'http'] as const;
export type McpTransport = (typeof MCP_TRANSPORTS)[number];

/** 连接状态（设置页可视）：disconnected=未启动；connecting=握手中 */
export const MCP_SERVER_STATUSES = ['disconnected', 'connecting', 'connected', 'error'] as const;
export type McpServerStatus = (typeof MCP_SERVER_STATUSES)[number];

export const MCP_SERVER_NAME_MAX = 40;
export const MCP_SERVER_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
/** MCP 工具原始名（协议未强制，登记为标识符安全，注册时把非法字符替换为 _） */
export const MCP_TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
/** 助手 enabledTools 合法值：内置名（无冒号）或完整 mcp:<server>:<tool> */
export const QUALIFIED_TOOL_NAME_PATTERN =
  /^(?:[a-zA-Z0-9_-]{1,64}|mcp:[a-zA-Z0-9_-]{1,64}:[a-zA-Z0-9_-]{1,64})$/;
/**
 * 助手 enabledTools 上限：需容纳全部内置工具（19）+ 至少一个 MCP 服务器（50）并留余量。
 * 旧上限 20 在启用 MCP 后会把后勾选的工具静默截断（B-61）。
 */
export const ASSISTANT_ENABLED_TOOLS_MAX = 128;
/**
 * 助手「技能（能力包）」选择上限与「关联知识库」上限：schema、表单提交体、UI 共用，
 * 避免只在一层写死导致勾选被静默丢弃（B-62，同 B-61 的失效模式）。
 */
export const ASSISTANT_SKILL_NAMES_MAX = 20;
export const ASSISTANT_KNOWLEDGE_BASES_MAX = 10;

/** v4.19：助手级备用模型链上限（顺序即切换顺序）；v4.20 由 3 放宽到 5；v7.13 放宽到 25 */
export const ASSISTANT_FALLBACK_MODELS_MAX = 25;

/**
 * v0.6 M3 本地技能包（声明式 Skill）：
 * 技能 = 数据根 skills/<name>/ 文件夹 + skill.json manifest；
 * name 唯一且标识符安全（亦作文件夹名与 API 引用键）。
 */
export const SKILL_MANIFEST_FILENAME = 'skill.json';
export const SKILL_NAME_MAX = 40;
export const SKILL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
export const SKILL_DESCRIPTION_MAX = 500;
export const SKILL_VERSION_MAX = 40;
/** v2.14：技能版本快照自动保留数量（永不删除启用中的版本） */
export const SKILL_VERSION_KEEP = 5;
/** v2.14：单个技能目录快照体积上限（50 MB），超限跳过快照并记录健康问题 */
export const SKILL_VERSION_MAX_BYTES = 50 * 1024 * 1024;
/** 单段提示词模板长度上限（防失控注入撑爆上下文预算） */
export const SKILL_PROMPT_TEMPLATE_MAX = 4000;
export const SKILL_MAX_PROMPT_TEMPLATES = 10;
/** 单技能预绑定工具数上限（与助手 enabledTools 同样的选择准确率考量） */
export const SKILL_MAX_TOOLS = 20;
export const SKILL_MAX_EXAMPLES = 10;

/** stdio initialize 握手超时（npx 首次下载包可能需要 30s 以上，放宽到 60s） */
export const MCP_CONNECT_TIMEOUT_MS = 60_000;
/** tools/list 超时 */
export const MCP_LIST_TIMEOUT_MS = 10_000;
/** MCP 工具调用默认超时（覆盖内置 TOOL_TIMEOUT_MS；v7.13：60s → 120s） */
export const MCP_CALL_TIMEOUT_MS = 120_000;
/** v7.10 Task 5：MCP 取消通知后等待服务端确认的有界宽限（超时后写调用记 outcome_unknown） */
export const MCP_CANCEL_GRACE_MS = 500;
/** stdio 子进程优雅退出等待（超时后强杀） */
export const MCP_EXIT_GRACE_MS = 3_000;
/** 单服务器工具数上限（防御异常服务器刷爆工具列表） */
export const MCP_MAX_TOOLS_PER_SERVER = 50;

/** v2.18：Agent 产物文件（复用 attachments 表，不改 schema） */
export const ARTIFACT_FORMATS = ['html', 'svg', 'md'] as const;
export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number];

/** 单文件上限 2 MB（与产物工具参数校验一致） */
export const ARTIFACT_MAX_BYTES = 2 * 1024 * 1024;
/** v2.30：单轮产物数量上限（超出不落盘，按回合重置） */
export const ARTIFACT_MAX_PER_TURN = 6;
/** v2.30：单轮产物总大小上限（8 MB，超出不落盘） */
export const ARTIFACT_TURN_MAX_BYTES = 8 * 1024 * 1024;
export const ARTIFACT_TITLE_MAX = 80;
export const ARTIFACT_FILENAME_MAX = 120;

export const ARTIFACT_MIME_BY_FORMAT: Record<ArtifactFormat, string> = {
  html: 'text/html',
  svg: 'image/svg+xml',
  md: 'text/markdown',
};

export const ARTIFACT_EXTENSION_BY_FORMAT: Record<ArtifactFormat, string> = {
  html: 'html',
  svg: 'svg',
  md: 'md',
};

/** 工具调用安全护栏常量（v7.13 分类放大：轮数 8×、熔断阈值 5×、超时 2×） */
export const MAX_TOOL_ROUNDS = 40;
export const TOOL_TIMEOUT_MS = 30_000;
/** v0.6 M4：熔断——连续失败超过此值后自动停用工具（v7.13：3 → 15） */
export const TOOL_BREAKER_FAILURE_THRESHOLD = 15;
/** v0.6 M4：熔断冷却时间（5 分钟后半开重试） */
export const TOOL_BREAKER_COOLDOWN_MS = 5 * 60_000;
/**
 * 网页抓取单页字节上限：默认 8MB（GitHub/文档站常见 0.5–1.5MB，
 * 部分文档站可达数 MB；原 200KB 会把正常页面误判为失败），设置页可按 KB 覆盖。
 */
export const WEB_FETCH_MAX_BYTES_DEFAULT = 8 * 1024 * 1024;
export const WEB_FETCH_MAX_BYTES_MIN = 200 * 1024;
export const WEB_FETCH_MAX_BYTES_MAX = 16 * 1024 * 1024;

/**
 * v4.11 联网检索深度：工具结果预算按模型窗口比例缩放，档位决定比例与页数上限。
 * 不再使用固定字符数当闸门——那与模型容量、真实 token 成本脱钩。
 */
export const RESEARCH_DEPTH_MODES = ['frugal', 'standard', 'deep'] as const;
export type ResearchDepth = (typeof RESEARCH_DEPTH_MODES)[number];
export const RESEARCH_DEPTH_DEFAULT: ResearchDepth = 'standard';

export interface ResearchDepthPreset {
  /** 工具结果总预算占可用窗口（contextWindow × 0.9）的比例 */
  toolResultRatio: number;
  maxWebSearch: number;
  maxFetch: number;
  /** 单页输出字符上限（首块） */
  perPageChars: number;
}

export const RESEARCH_DEPTH_PRESETS: Record<ResearchDepth, ResearchDepthPreset> = {
  // v7.13：检索次数 5×、单页字符 2×（窗口占比保持不变）
  frugal: { toolResultRatio: 0.08, maxWebSearch: 10, maxFetch: 15, perPageChars: 16_000 },
  standard: { toolResultRatio: 0.15, maxWebSearch: 20, maxFetch: 30, perPageChars: 24_000 },
  deep: { toolResultRatio: 0.3, maxWebSearch: 40, maxFetch: 60, perPageChars: 32_000 },
};

/** 工具结果 token 预算绝对上限：1M 窗口下也不无限放大成本（v7.13：200k → 1M） */
export const TOOL_RESULT_TOKEN_CAP = 1_000_000;
/** 硬保险丝倍数：累计超过预算 ×3 才拒绝新的联网调用（防护 MCP 巨量输出） */
export const TOOL_RESULT_HARD_MULTIPLIER = 3;

/** 回合级网页缓存上限：单页字符数与页数（LRU；v7.13：20 万→100 万字符、12→60 页） */
export const WEB_PAGE_CACHE_MAX_CHARS = 1_000_000;
export const WEB_PAGE_CACHE_MAX_PAGES = 60;
/** 分层抓取首块默认字符数（未配置档位时） */
export const WEB_FETCH_FIRST_CHUNK_CHARS = 8_000;

/* ---------------- v5.1 文件边界与快照 ---------------- */

/** 用户可追加的授权根上限（默认根另计） */
export const WORKSPACE_ROOTS_MAX = 8;
/** 单文件内容快照上限：20 MiB */
export const FILE_SNAPSHOT_MAX_BYTES = 20 * 1024 * 1024;
/** 快照库总配额：512 MiB */
export const FILE_SNAPSHOT_QUOTA_BYTES = 512 * 1024 * 1024;
/** 快照保留天数 */
export const FILE_SNAPSHOT_RETENTION_DAYS = 30;
/** 一次回滚最多处理的文件数 */
export const FILE_ROLLBACK_PATHS_MAX = 200;
/** 快照清理批大小 */
export const FILE_SNAPSHOT_CLEANUP_BATCH = 200;
/** 快照设置默认值（设置页与 schema 共用） */
export const FILE_SNAPSHOT_DEFAULTS = {
  enabled: true,
  maxBytes: FILE_SNAPSHOT_MAX_BYTES,
  quotaBytes: FILE_SNAPSHOT_QUOTA_BYTES,
  retentionDays: FILE_SNAPSHOT_RETENTION_DAYS,
} as const;

/* ---------------- v5.2 工具宿主沙箱 ---------------- */

export const SANDBOX_PROTOCOL_VERSION = 1;
export const SANDBOX_HOST_IDLE_MS = 600_000;
export const SANDBOX_TASK_TIMEOUT_MS = 900_000;
export const SANDBOX_SHUTDOWN_GRACE_MS = 5_000;
export const SANDBOX_RESTART_LIMIT = 3;
export const SANDBOX_RESTART_WINDOW_MS = 60_000;
export const SANDBOX_MAX_MESSAGE_BYTES = 1_048_576;
export const SANDBOX_MODES = ['sandbox', 'app_layer', 'off'] as const;
export const SANDBOX_EFFECTIVE_MODES = [
  'appcontainer',
  'low_integrity',
  'app_layer',
] as const;
export const SANDBOX_DEFAULTS = {
  mode: 'sandbox',
  network: true,
  hostIdleMs: SANDBOX_HOST_IDLE_MS,
} as const;

/** v7.19：桌面动作 / 能力内容包的用户可选上限（schema、提交体与 UI 引用同一常量） */
export const DESKTOP_ACTION_APP_LAUNCH_ARGS_MAX = 8;
export const DESKTOP_ACTION_APP_LAUNCH_ARG_MAX_CHARS = 260;
export const DESKTOP_ACTION_DOMAIN_RULES_MAX = 100;
export const DESKTOP_ACTION_DOMAIN_RULE_MAX_CHARS = 200;
export const CONTENT_PACK_MAX_REQUIRES = 20;
