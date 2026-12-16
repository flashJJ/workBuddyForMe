/**
 * 桌宠共享类型（v1.0 起；v5.6 从 pet.ts 抽出，避免 bridge 反向导入 barrel）。
 * 仅类型与两个 IPC 上限常量，无运行时依赖。
 */
import type { MotionMood } from '../schemas/media/motion-asset';
import type { InteractionEvent } from '../schemas/interaction/interaction-events';
import { z } from 'zod';

export const petSpatialContextSchema = z.object({
  windowGeneration: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  x: z.number().finite(), y: z.number().finite(),
  width: z.number().finite().positive().max(4096),
  height: z.number().finite().positive().max(4096),
  displayId: z.string().trim().min(1).max(160),
  geometryVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  scaleFactor: z.number().finite().positive().max(8),
  observedAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type PetSpatialContext = z.infer<typeof petSpatialContextSchema>;
export type PetSpatialContextResult = PetSpatialContext | null;
export const PET_SPATIAL_CONTEXT_CHANNEL = 'pet:get-spatial-context';

/** 桌宠表现状态机（与语音状态机取值对齐） */
export type PetVoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * 主窗 → 桌宠的表现事件（经主进程 pet-manager 单窗转发）。
 * - level：TTS 播放电平 0~1，仅播放期由音频线程回调驱动（约 30Hz），idle 不发；
 * - subtitle：当前朗读句（已剥表情标签、调用方限长）；
 * - expression：8 个规范表情标签之一；
 * - relationship：v2.2 状态快照（展示关系等级 0–3 + 情绪档位），驱动桌宠交互门控与待机动作挑选；
 * - interaction：v2.3 P2-2 归一化交互事件（感知/系统信号/关系变化）中继，由桌宠侧 Resolver
 *   按动画图配置决定是否表演（缺省无内置条目 → 不表演）；
 * - conversation：切换会话/重置，桌宠清空字幕与表情。
 */
export type PetPerformanceEvent =
  | { kind: 'level'; value: number }
  | { kind: 'state'; state: PetVoiceState }
  | { kind: 'subtitle'; text: string }
  | { kind: 'expression'; tag: string }
  | { kind: 'relationship'; level: number; mood: MotionMood }
  | { kind: 'interaction'; event: InteractionEvent }
  | { kind: 'conversation' };

/** 命中轮廓多边形（归一化窗口坐标 0..1，原点左上，顺时针；ui = dev 面板等非模型交互区） */
export interface PetHitPolygon {
  id: 'head' | 'body' | 'tail' | 'ui';
  points: Array<[number, number]>;
}

/**
 * v3.0 P0：渲染层上报的模型命中轮廓。
 *
 * 主进程把归一化点乘当前窗口 bounds 后做射线法判定，替代固定比例矩形，
 * 让角色两侧/头顶的透明区不再「空气可点」。上报时机：模型加载、窗口尺寸变化、换模型。
 */
export interface PetHitProxy {
  version: 1;
  polygons: PetHitPolygon[];
}

/** 单次上报的多边形数量/点数上限（IPC 安全边界） */
export const PET_HIT_PROXY_MAX_POLYGONS = 4;
export const PET_HIT_PROXY_MAX_POINTS = 32;

/** 桌宠窗上报的伴身设置（右键菜单勾选态；主进程只缓存） */
export interface PetCompanionSettings { muted: boolean; proactive: boolean }

/** 主进程按 webContents 判定的窗口角色；URL 被测试导航改写后仍保持真实身份 */
export type AppWindowRole = 'main' | 'pet' | 'pet-chat' | 'stage' | 'unknown';
