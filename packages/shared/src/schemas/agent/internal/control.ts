/**
 * v7.10 Task 0：内部受信任通道常量（唯一来源，供 desktop / core / web 共用）。
 * 注意：凭证本身只在运行时从进程环境读入内存闭包，严禁写入磁盘、日志或 renderer。
 */
/** desktop main 每进程生成/托管 fork 注入；core 启动阶段读入闭包后立即从 env 删除 */
export const INTERNAL_CONTROL_TOKEN_ENV = 'WBFM_INTERNAL_CONTROL_TOKEN';
/** 内部端点请求头名；独立于公开 WBFM_TOKEN 与 computer Bearer */
export const INTERNAL_CONTROL_TOKEN_HEADER = 'x-wbfm-internal-token';
/** desktop main → core：RouteTicket 在线核销端点 */
export const INTERNAL_ACTION_TICKET_REDEEM_PATH = '/api/internal/v1/action-tickets/redeem';
/** core → desktop：运行终态隔离会话清理端点（仅 main 内部，不在公开 ROUTES） */
export const INTERNAL_BROWSER_SESSION_CLOSE_PATH = '/internal/browser-sessions/close';
/** 内部端点请求体大小上限（§8.1：≤16 KiB） */
export const INTERNAL_CONTROL_MAX_BODY_BYTES = 16 * 1024;
/** 内部凭证最小长度（desktop main randomBytes(32) → hex 64） */
export const INTERNAL_CONTROL_TOKEN_MIN_LENGTH = 32;
