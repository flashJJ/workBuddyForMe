import { z } from 'zod';
import { SCHEMA_LIMITS } from '../../constants/schema-limits';
import type { SpatialRect } from './spatial/geometry';

/**
 * v2.13 M5：隔离网页会话契约（desktop 主进程控制通道 + core 浏览器工具）。
 * runId 用于「每次任务运行一个独立 session」；域名规则由 core 传入，desktop 在导航 / 重定向时复核。
 */

export const BROWSER_READ_MAX_CHARS = 20000;
export const BROWSER_URL_MAX = 2048;
export const BROWSER_TITLE_MAX = 200;
export const BROWSER_TEXT_MAX = 20000;
export const BROWSER_OBSERVE_MAX_ELEMENTS = 200;
export const BROWSER_OBSERVE_NAME_MAX = 120;
export const BROWSER_OBSERVE_TEXT_MAX = 160;

const runIdSchema = z.string().min(1);
const domainRulesSchema = z.array(z.string().max(SCHEMA_LIMITS.BROWSER_DOMAIN_CHARS)).max(SCHEMA_LIMITS.BROWSER_DOMAIN_RULES);

/* v7.10 R1-5：线缆严格 schema 不补默认值、不剥离未知字段；默认值仅在 desktop-action.ts 唯一来源。 */
export const browserOpenRequestSchema = z.object({
  runId: runIdSchema,
  url: z.string().min(1).max(BROWSER_URL_MAX),
  /** 域名 allow/deny（deny 优先；allow 非空时仅允许命中） */
  allowDomains: domainRulesSchema,
  denyDomains: domainRulesSchema,
}).strict();
export type BrowserOpenRequest = z.infer<typeof browserOpenRequestSchema>;

export const browserReadRequestSchema = z.object({
  runId: runIdSchema,
  maxChars: z.number().int().min(1).max(BROWSER_READ_MAX_CHARS),
}).strict();
export type BrowserReadRequest = z.infer<typeof browserReadRequestSchema>;

export const browserSnapshotRequestSchema = z.object({ runId: runIdSchema }).strict();
export type BrowserSnapshotRequest = z.infer<typeof browserSnapshotRequestSchema>;

export const browserClickRequestSchema = z
  .object({
    runId: runIdSchema,
    selector: z.string().min(1).max(500).optional(),
    text: z.string().min(1).max(500).optional(),
  })
  .strict()
  .refine((value) => value.selector !== undefined || value.text !== undefined, {
    message: 'selector 与 text 至少提供一个',
    path: ['selector'],
  });
export type BrowserClickRequest = z.infer<typeof browserClickRequestSchema>;

export const browserTypeRequestSchema = z
  .object({
    runId: runIdSchema,
    selector: z.string().min(1).max(500).optional(),
    text: z.string().min(1).max(500).optional(),
    value: z.string().min(1).max(4000),
    clear: z.boolean(),
  })
  .strict()
  .refine((input) => input.selector !== undefined || input.text !== undefined, {
    message: 'selector 与 text 至少提供一个',
    path: ['selector'],
  });
export type BrowserTypeRequest = z.infer<typeof browserTypeRequestSchema>;

export const browserCloseRequestSchema = z.object({ runId: runIdSchema }).strict();
export type BrowserCloseRequest = z.infer<typeof browserCloseRequestSchema>;

/** v7.9 Task 4：只读 DOM/ARIA 观察；不改变页面输入、不点击、不导航。 */
export const browserObserveRequestSchema = z.object({
  runId: runIdSchema,
  maxElements: z.number().int().min(1).max(BROWSER_OBSERVE_MAX_ELEMENTS),
}).strict();
export type BrowserObserveRequest = z.infer<typeof browserObserveRequestSchema>;

/* ---------------- 响应 ---------------- */

export type BrowserErrorCode =
  | 'URL_REJECTED'
  | 'NAVIGATION_BLOCKED'
  | 'NO_SESSION'
  | 'LOAD_FAILED'
  | 'OBSERVE_FAILED'
  /** v7.38 P0-4：目标为密码/支付/验证码等敏感字段，拒绝写入 */
  | 'SENSITIVE_FIELD';

export interface BrowserOpenResponse {
  ok: boolean;
  sessionId?: string;
  domain?: string;
  /** 归一化 URL 的 sha256（只回传哈希，不落完整 URL） */
  urlHash?: string;
  title?: string;
  status?: number;
  error?: BrowserErrorCode;
  blockedDomain?: string;
}

export interface BrowserReadResponse {
  ok: boolean;
  domain?: string;
  urlHash?: string;
  title?: string;
  text?: string;
  truncated?: boolean;
  error?: BrowserErrorCode;
}

export interface BrowserSnapshotResponse {
  ok: boolean;
  domain?: string;
  urlHash?: string;
  imageBase64?: string;
  mimeType?: 'image/png';
  width?: number;
  height?: number;
  error?: BrowserErrorCode;
}

export interface BrowserActionResponse {
  ok: boolean;
  matched?: boolean;
  domain?: string;
  urlHash?: string;
  error?: BrowserErrorCode;
}

export interface BrowserCloseResponse {
  ok: boolean;
  error?: BrowserErrorCode;
}

/** v7.9 Task 4：只读元素摘要；rect 为视口 CSS 像素，spatialRect 仅在可可靠映射时给出。 */
export interface BrowserObserveElement {
  elementRef: string;
  role: string;
  name: string;
  textSummary?: string;
  rect: { x: number; y: number; width: number; height: number };
  visible: boolean;
  disabled?: boolean;
  /** v7.38 P0-4：密码/支付/验证码等敏感字段已遮罩（名称固定为 [已遮罩]） */
  masked?: boolean;
  spatialRect?: SpatialRect | null;
}

export interface BrowserObserveResponse {
  ok: boolean;
  domain?: string;
  urlHash?: string;
  /** 顶层文档；iframe 内部暂不伪造为已覆盖 */
  frameId?: string;
  pageGeneration?: number;
  scroll?: { x: number; y: number };
  viewport?: { width: number; height: number; dpr: number; zoom: number };
  elements?: BrowserObserveElement[];
  truncated?: boolean;
  coordinateMapping?: 'screen' | 'dom-only';
  gaps?: { iframes: number; canvases: number; shadowRoots: number };
  error?: BrowserErrorCode;
}

export const BROWSER_BLOCKED_OUTPUT =
  '网页导航被策略拒绝（域名 / 协议 / 私网边界）。请告知用户该目标不在允许范围内。';

export const BROWSER_UNAVAILABLE_OUTPUT =
  '当前为纯 Web 模式（无桌面端运行）或桌面端控制通道未就绪，隔离网页会话不可用。请告知用户：网页能力仅在桌面端运行时提供。';

export const BROWSER_RUN_REQUIRED_OUTPUT =
  '隔离网页会话仅在任务运行中使用（缺少 runId）。请告知用户通过桌面任务或定时 Agent 任务发起网页操作。';
