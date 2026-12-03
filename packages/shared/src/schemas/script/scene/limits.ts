import { z } from 'zod';

/** 单场最长 10 分钟（超时视为配置错误，防止 at 写错把场景挂死） */
export const BEAT_MAX_MS = 10 * 60 * 1000;

/** 剧本内 id（场景/角色/道具）共用约束 */
export const idSchema = z.string().trim().min(1).max(80);
