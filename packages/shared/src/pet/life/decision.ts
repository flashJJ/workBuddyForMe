/**
 * v7.12 Life Director 本地确定性评分（纯函数）。
 * 输入角色圣经 + 轻量情境信号，输出可解释排序；不调用模型，不持久化。
 */
import type { CharacterBible } from './bible';

export const LIFE_ACTION_IDS = [
  'scene-play', 'scene-improvise', 'roam-walk', 'theater-open',
  'memory-share', 'desire-share', 'chat-invite', 'builtin-eat', 'builtin-fat',
] as const;
export type LifeActionId = (typeof LIFE_ACTION_IDS)[number];

export interface LifeDecisionSignals {
  /** 0–3（陌生人→搭档）；缺省 0 */
  relationshipLevel?: number;
  mood?: 'good' | 'normal' | 'low' | string;
  /** 当前章节主题，用于主题词弱匹配 */
  chapterTheme?: string;
  /** 开放伏笔数量；有未收线时优先叙事动作 */
  openThreadCount?: number;
  /** 最近已接受/拒绝的动作，用于重复抑制 */
  recentActionIds?: readonly string[];
  /** 轻量需求缺口（0 满足..1 很缺），不惩罚用户 */
  needs?: { social?: number; curiosity?: number; comfort?: number; energy?: number };
  /** 当前工作信号：忙时避免长时/移动动作 */
  workState?: 'idle' | 'busy' | 'unknown';
  /** 当前小时（0–23），用于夜间收敛 */
  hour?: number;
}

export interface LifeDecisionCandidate {
  id: LifeActionId;
  baseWeight: number;
}

export interface LifeDecisionReason {
  code: string;
  delta: number;
}

export interface LifeDecisionScore {
  id: LifeActionId;
  score: number;
  reasons: LifeDecisionReason[];
}

const ACTION_AFFINITY: Record<LifeActionId, { trait: RegExp; need: keyof NonNullable<LifeDecisionSignals['needs']>; lowEnergyCost: number }> = {
  'scene-play': { trait: /表演|故事|剧场|想象|好奇|温柔/, need: 'curiosity', lowEnergyCost: 0.4 },
  'scene-improvise': { trait: /故事|想象|好奇|创作|表演/, need: 'curiosity', lowEnergyCost: 0.6 },
  'roam-walk': { trait: /好奇|活力|散步|探索|直率/, need: 'curiosity', lowEnergyCost: 0.8 },
  'theater-open': { trait: /表演|剧场|故事|秩序|计划/, need: 'curiosity', lowEnergyCost: 0.5 },
  'memory-share': { trait: /倾听|细心|记忆|温柔|秩序/, need: 'social', lowEnergyCost: 0.2 },
  'desire-share': { trait: /直率|心愿|主动|护短|温柔/, need: 'social', lowEnergyCost: 0.2 },
  'chat-invite': { trait: /倾听|陪伴|安慰|交流|嘴硬心软/, need: 'social', lowEnergyCost: 0.1 },
  'builtin-eat': { trait: /甜食|吃|照顾|做小点心|温柔/, need: 'comfort', lowEnergyCost: 0.2 },
  'builtin-fat': { trait: /嘴硬|俏皮|表达|直率|理性/, need: 'comfort', lowEnergyCost: 0.2 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** 对单个候选动作评分；同一输入和情境完全确定，返回可解释理由。 */
export function scoreLifeAction(
  candidate: LifeDecisionCandidate,
  bible: CharacterBible | null,
  signals: LifeDecisionSignals = {},
): LifeDecisionScore {
  const reasons: LifeDecisionReason[] = [];
  const witness = Math.max(0, candidate.baseWeight) * 0.01;
  let score = witness;
  reasons.push({ code: 'base:weight', delta: round3(witness) });
  if (bible) {
    const affinity = ACTION_AFFINITY[candidate.id];
    const traitText = [
      ...bible.traits.map((trait) => `${trait.name}:${trait.intensity}`),
      ...bible.abilities,
      bible.want,
      bible.need,
    ].join(' ');
    const matches = traitText.match(new RegExp(affinity.trait.source, 'g'))?.length ?? 0;
    if (matches > 0) {
      const delta = Math.min(0.6, 0.12 * matches);
      score += delta;
      reasons.push({ code: 'bible:affinity', delta: round3(delta) });
    }
    const theme = signals.chapterTheme?.trim();
    if (theme && traitText.includes(theme)) {
      score += 0.08;
      reasons.push({ code: 'chapter:theme', delta: 0.08 });
    }
  }
  const level = clamp(signals.relationshipLevel ?? 0, 0, 3);
  if (level >= 2 && (candidate.id === 'memory-share' || candidate.id === 'desire-share' || candidate.id === 'chat-invite')) {
    const delta = 0.04 * level;
    score += delta;
    reasons.push({ code: 'relationship:close', delta: round3(delta) });
  }
  const mood = signals.mood ?? 'normal';
  if (mood === 'low' && (candidate.id === 'memory-share' || candidate.id === 'chat-invite' || candidate.id === 'builtin-eat')) {
    score += 0.12;
    reasons.push({ code: 'mood:comfort', delta: 0.12 });
  }
  if (mood === 'good' && (candidate.id === 'scene-play' || candidate.id === 'theater-open' || candidate.id === 'chat-invite')) {
    score += 0.08;
    reasons.push({ code: 'mood:lively', delta: 0.08 });
  }
  const openThreads = clamp(signals.openThreadCount ?? 0, 0, 5);
  if (openThreads > 0 && (candidate.id === 'memory-share' || candidate.id === 'desire-share' || candidate.id === 'scene-play')) {
    const delta = 0.05 * openThreads;
    score += delta;
    reasons.push({ code: 'thread:open', delta: round3(delta) });
  }
  const need = clamp(signals.needs?.[ACTION_AFFINITY[candidate.id].need] ?? 0, 0, 1);
  if (need > 0) {
    const delta = 0.25 * need;
    score += delta;
    reasons.push({ code: `need:${ACTION_AFFINITY[candidate.id].need}`, delta: round3(delta) });
  }
  const energy = clamp(signals.needs?.energy ?? 1, 0, 1);
  const cost = ACTION_AFFINITY[candidate.id].lowEnergyCost;
  if (energy < 0.35 && cost >= 0.4) {
    const delta = -(0.2 * cost);
    score += delta;
    reasons.push({ code: 'energy:low', delta: round3(delta) });
  }
  if (signals.recentActionIds?.includes(candidate.id)) {
    score -= 0.5;
    reasons.push({ code: 'novelty:recent', delta: -0.5 });
  }
  if (signals.workState === 'busy' && (candidate.id === 'roam-walk' || candidate.id === 'theater-open' || candidate.id === 'scene-play')) {
    score -= 0.25;
    reasons.push({ code: 'work:busy', delta: -0.25 });
  }
  const hour = signals.hour;
  if (typeof hour === 'number' && (hour >= 23 || hour < 6) && (candidate.id === 'roam-walk' || candidate.id === 'theater-open')) {
    score -= 0.15;
    reasons.push({ code: 'hour:late-night', delta: -0.15 });
  }
  return { id: candidate.id, score: round3(score), reasons };
}

/** 对候选排序：分数降序、同分按 id 字典序，保证确定性。 */
export function rankLifeActions(
  candidates: readonly LifeDecisionCandidate[],
  bible: CharacterBible | null,
  signals: LifeDecisionSignals = {},
): LifeDecisionScore[] {
  return candidates
    .map((candidate) => scoreLifeAction(candidate, bible, signals))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
