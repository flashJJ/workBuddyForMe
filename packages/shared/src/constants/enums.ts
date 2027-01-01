/** 跨模块共享枚举：协议、能力、消息/文档/OCR 状态、主题等 */

export const PROVIDER_PROTOCOLS = ['openai-compatible', 'ollama'] as const;
export type ProviderProtocol = (typeof PROVIDER_PROTOCOLS)[number];

/** v4.3 M5：provider 协议级能力元数据；只读展示，不参与模型路由 */
export const PROVIDER_CAPABILITY_KEYS = ['stream', 'tools', 'vision', 'embedding'] as const;
export type ProviderCapabilityKey = (typeof PROVIDER_CAPABILITY_KEYS)[number];

export const PROVIDER_PROTOCOL_CAPABILITIES: Record<
  ProviderProtocol,
  Record<ProviderCapabilityKey, boolean>
> = {
  'openai-compatible': { stream: true, tools: true, vision: true, embedding: true },
  ollama: { stream: true, tools: true, vision: true, embedding: true },
};

/** v4.3 M5：工具权限分级（与 shared/types 的 PermissionLevel 同源） */
export const PERMISSION_LEVELS = ['read', 'write', 'danger'] as const;

/** vision = 图片视觉理解（v0.3）；chat/embedding/vision 可叠加在同一模型上 */
export const MODEL_CAPABILITIES = ['chat', 'embedding', 'vision'] as const;
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

export const MESSAGE_ROLES = ['system', 'user', 'assistant', 'tool'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export const MESSAGE_STATUSES = ['streaming', 'completed', 'error', 'stopped'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** v0.5 P1-2：助手消息用户反馈 */
export const MESSAGE_FEEDBACKS = ['up', 'down'] as const;
export type MessageFeedback = (typeof MESSAGE_FEEDBACKS)[number];

/** v0.4：partial = OCR 部分成功（超时/超页只识别了部分页面，文本可检索但不完整） */
export const DOCUMENT_STATUSES = ['pending', 'processing', 'indexed', 'failed', 'partial'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** v0.4 OCR 状态：null=非扫描件未走 OCR；running=识别中；done=完成；failed=失败；skipped=检测为扫描件但无可用引擎 */
export const OCR_STATUSES = ['running', 'done', 'failed', 'skipped'] as const;
export type OcrStatus = (typeof OCR_STATUSES)[number];

/** v0.4 OCR 引擎：vision=视觉模型逐页识别；tesseract=WASM 离线兜底 */
export const OCR_ENGINES = ['vision', 'tesseract'] as const;
export type OcrEngine = (typeof OCR_ENGINES)[number];

/** v0.3 文档来源：本地上传 / 网页剪藏 */
export const DOCUMENT_SOURCES = ['upload', 'webpage'] as const;
export type DocumentSource = (typeof DOCUMENT_SOURCES)[number];

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

/**
 * v1.8 命名主题（data-theme）。stellar 为品牌默认，亮/暗跟随上方 THEMES 三态；
 * 其余三套自带明暗归属（见 web 主题注册表）。
 */
export const THEME_IDS = ['stellar', 'nocturne-gold', 'moonwhite', 'sakura'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const DEFAULT_THEME_ID: ThemeId = 'stellar';

/** v1.2 国际化语言（核心路径双语；次要面板可回退） */
export const LANGUAGES = ['zh-CN', 'en-US'] as const;
export type Language = (typeof LANGUAGES)[number];

/** v2.21：会话/运行事件日志作用域（branch 事件以 branchId 为 scopeId，供 RunGraph 分支车道投影；v7.70 ARC-04 迁至 shared，database 兼容 re-export） */
export const SESSION_EVENT_SCOPES = ['chat', 'task', 'flow', 'agent', 'meeting', 'branch'] as const;
export type SessionEventScope = (typeof SESSION_EVENT_SCOPES)[number];
