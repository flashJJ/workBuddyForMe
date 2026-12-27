import type { MessageKey } from '@wbfm/shared/i18n';
import {
  rankLifeActions,
  type CharacterBible,
  type LifeDecisionSignals,
} from '@wbfm/shared/pet-life';

/** v7.12：点击/触碰交互网关的可提议动作目录（第一人称征询，用户同意后才执行） */
export type ProposalActionId =
  | 'scene-play'
  | 'scene-improvise'
  | 'roam-walk'
  | 'theater-open'
  | 'memory-share'
  | 'desire-share'
  | 'chat-invite'
  | 'builtin-eat'
  | 'builtin-fat'
  | 'observation-followup';

export interface ProposalActionMeta {
  id: ProposalActionId;
  weight: number;
  cooldownMs: number;
  declineCooldownMs: number;
  messageKey: MessageKey;
}

/** 权重决定提议顺序；接受/拒绝后各自进入冷却，避免同一动作反复纠缠 */
export const PROPOSAL_ACTION_IDS: readonly ProposalActionId[] = [
  'scene-play',
  'scene-improvise',
  'roam-walk',
  'theater-open',
  'memory-share',
  'desire-share',
  'chat-invite',
  'builtin-eat',
  'builtin-fat',
  'observation-followup',
];

export const PROPOSAL_ACTION_META: Record<ProposalActionId, ProposalActionMeta> = {
  'scene-play': {
    id: 'scene-play', weight: 35, cooldownMs: 120_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askScenePlayPlain',
  },
  'scene-improvise': {
    id: 'scene-improvise', weight: 8, cooldownMs: 300_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askSceneImprovise',
  },
  'roam-walk': {
    id: 'roam-walk', weight: 18, cooldownMs: 120_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askRoam',
  },
  'theater-open': {
    id: 'theater-open', weight: 14, cooldownMs: 300_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askTheater',
  },
  'memory-share': {
    id: 'memory-share', weight: 20, cooldownMs: 180_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askMemory',
  },
  'desire-share': {
    id: 'desire-share', weight: 16, cooldownMs: 180_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askDesire',
  },
  'chat-invite': {
    id: 'chat-invite', weight: 12, cooldownMs: 60_000, declineCooldownMs: 180_000,
    messageKey: 'pet.proposal.askChat',
  },
  'builtin-eat': {
    id: 'builtin-eat', weight: 8, cooldownMs: 120_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askEat',
  },
  'builtin-fat': {
    id: 'builtin-fat', weight: 8, cooldownMs: 120_000, declineCooldownMs: 300_000,
    messageKey: 'pet.proposal.askFat',
  },
  // v7.67 M4：观察建议的只读征询（复用征询卡，不自动操作/不触碰写通道）
  'observation-followup': {
    id: 'observation-followup', weight: 10, cooldownMs: 60_000, declineCooldownMs: 120_000,
    messageKey: 'pet.proposal.askObservation',
  },
};

export interface ProposalSceneInfo {
  id: string;
  title?: string | null;
}

export type ProposalAvailability = Partial<Record<ProposalActionId, boolean>>;

export interface ProposalCandidate {
  id: ProposalActionId;
  messageKey: MessageKey;
  params?: Record<string, string>;
  payload?: Record<string, string>;
  weight: number;
  cooldownMs: number;
  declineCooldownMs: number;
  /** v7.12 Task 4：Life Director 评分与可解释理由（仅按角色圣经/情境排序时附带） */
  lifeScore?: number;
  lifeReasons?: string[];
}

export interface ProposalLifeContext {
  bible: CharacterBible | null;
  signals?: LifeDecisionSignals;
}

/** 把能力可用性转换成候选；scene-play 需要真实可播场景，缺场景时不生成 */
export function buildProposalCandidates(input: {
  availability: ProposalAvailability;
  playableScene?: ProposalSceneInfo | null;
  /** v7.67 M4：观察摘要建议（仅只读征询卡参数，不含原文标题/路径） */
  observation?: { summary: string; suggestionText: string } | null;
}): ProposalCandidate[] {
  const out: ProposalCandidate[] = [];
  for (const id of PROPOSAL_ACTION_IDS) {
    if (input.availability[id] !== true) continue;
    const meta = PROPOSAL_ACTION_META[id];
    if (id === 'observation-followup') {
      const observation = input.observation;
      if (!observation) continue;
      out.push({
        ...meta,
        params: {
          summary: observation.summary.slice(0, 80),
          suggestion: observation.suggestionText.slice(0, 80),
        },
      });
      continue;
    }
    if (id === 'scene-play') {
      const scene = input.playableScene;
      if (!scene) continue;
      const title = scene.title?.trim();
      out.push({
        ...meta,
        messageKey: title ? 'pet.proposal.askScenePlay' : 'pet.proposal.askScenePlayPlain',
        ...(title ? { params: { title } } : {}),
        payload: { sceneId: scene.id },
      });
      continue;
    }
    out.push({ ...meta });
  }
  return out;
}

/** 按权重做无放回随机排序，random 可注入便于测试 */
export function orderProposalCandidates(
  candidates: readonly ProposalCandidate[],
  random: () => number = Math.random,
  life?: ProposalLifeContext | null,
): ProposalCandidate[] {
  if (life) {
    // v7.67 M4：观察建议不属于人生动作目录，不参与 Life Director 排序，追加在排序结果之后
    const lifeCandidates = candidates.filter((candidate) => candidate.id !== 'observation-followup');
    const ranked = rankLifeActions(
      lifeCandidates.map((candidate) => ({
        id: candidate.id as Parameters<typeof rankLifeActions>[0][number]['id'],
        baseWeight: candidate.weight,
      })),
      life.bible,
      life.signals,
    );
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const out: ProposalCandidate[] = [];
    for (const item of ranked) {
      const candidate = byId.get(item.id);
      if (!candidate) continue;
      out.push({
        ...candidate,
        lifeScore: item.score,
        lifeReasons: item.reasons.map((reason) => reason.code),
      });
    }
    out.push(...candidates.filter((candidate) => candidate.id === 'observation-followup'));
    return out;
  }
  const pool = candidates.slice();
  const ordered: ProposalCandidate[] = [];
  while (pool.length > 0) {
    const total = pool.reduce((sum, item) => sum + Math.max(0, item.weight), 0);
    let pick = 0;
    if (total > 0) {
      let roll = random() * total;
      for (let index = 0; index < pool.length; index += 1) {
        roll -= Math.max(0, pool[index]!.weight);
        pick = index;
        if (roll < 0) break;
      }
    }
    ordered.push(pool.splice(pick, 1)[0]!);
  }
  return ordered;
}

/** 过滤仍在接受/拒绝冷却中的动作 */
export function filterAvailableProposalCandidates(
  candidates: readonly ProposalCandidate[],
  availableAt: Readonly<Record<string, number>>,
  now: number,
): ProposalCandidate[] {
  return candidates.filter((candidate) => (availableAt[candidate.id] ?? 0) <= now);
}
