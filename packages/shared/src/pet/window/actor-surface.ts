/**
 * v7.71 U6-1：跨窗演员上下文与互斥表（共享纯契约）。
 *
 * 声明 stage（会议/剧场/协作/自由舞台）、pet（桌面常驻）、main-chat、pet-chat
 * 四个窗口表面的共存/互斥边界、语音出口范围与状态轴归属；窗口生命周期与
 * 语音租约仍由主进程现有管理器执行，不新增第二套会话运行时。
 */
import type { VoiceWindowRole } from './voice-outlet';

export const ACTOR_SURFACES = ['stage', 'pet', 'main-chat', 'pet-chat'] as const;
export type ActorSurface = (typeof ACTOR_SURFACES)[number];

/**
 * 四个独立状态轴：focus 只决定镜头，speaker 只决定当前发言者，
 * speech 只决定字幕/口型准入，attention 只决定看哪里；任一轴不得推导其他轴。
 */
export const ACTOR_STATE_AXES = ['focus', 'speaker', 'speech', 'attention'] as const;
export type ActorStateAxis = (typeof ACTOR_STATE_AXES)[number];

export interface ActorSurfaceBoundary {
  /** 该表面允许拥有的状态轴；未列出的轴不得由该表面设置或推导。 */
  axes: readonly ActorStateAxis[];
  /** 是否参与主进程语音出口租约（全应用同一时刻仅一个 owner）。 */
  voiceOutlet: boolean;
  /** 是否只读接收其他窗口经主进程中继的演员表现（桌宠为瘦终端）。 */
  relayTarget: boolean;
}

export const ACTOR_SURFACE_BOUNDARIES: Record<ActorSurface, ActorSurfaceBoundary> = {
  stage: { axes: ['focus', 'speaker', 'speech'], voiceOutlet: true, relayTarget: false },
  pet: { axes: ['speaker', 'speech', 'attention'], voiceOutlet: false, relayTarget: true },
  'main-chat': { axes: ['speaker', 'speech'], voiceOutlet: true, relayTarget: false },
  'pet-chat': { axes: ['speaker', 'speech'], voiceOutlet: true, relayTarget: false },
};

/** 语音窗口角色 → 演员表面；pet（桌宠窗）不参与语音出口。 */
export const VOICE_ROLE_TO_ACTOR_SURFACE: Record<VoiceWindowRole, ActorSurface> = {
  main: 'main-chat',
  'pet-chat': 'pet-chat',
  stage: 'stage',
};

export function surfaceForVoiceRole(role: VoiceWindowRole): ActorSurface {
  return VOICE_ROLE_TO_ACTOR_SURFACE[role];
}

export type SurfaceWindowRelation = 'exclusive' | 'coexist';

/**
 * 两表面窗口能否同时打开：
 * - stage ↔ pet 互斥（开舞台关桌宠并记住模型，关舞台按需恢复；反向开桌宠关舞台且不恢复）；
 * - 其余表面允许共存，语音/中继由各自通道约束。
 */
export function surfaceWindowRelation(a: ActorSurface, b: ActorSurface): SurfaceWindowRelation {
  if (a === b) return 'coexist';
  const exclusive = (a === 'stage' && b === 'pet') || (a === 'pet' && b === 'stage');
  return exclusive ? 'exclusive' : 'coexist';
}

/** 两表面是否共享同一个语音出口租约（窗口可共存但不得同时出声/抢麦）。 */
export function surfacesShareVoiceOutlet(a: ActorSurface, b: ActorSurface): boolean {
  return (
    a !== b &&
    ACTOR_SURFACE_BOUNDARIES[a].voiceOutlet &&
    ACTOR_SURFACE_BOUNDARIES[b].voiceOutlet
  );
}

/** 状态轴归属校验：跨窗实现只能操作该表面声明的轴。 */
export function surfaceOwnsAxis(surface: ActorSurface, axis: ActorStateAxis): boolean {
  return ACTOR_SURFACE_BOUNDARIES[surface].axes.includes(axis);
}
