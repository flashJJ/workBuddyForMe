/**
 * v7.12 角色圣经（Character Bible）：桌宠“像小说人物”的持续设定。
 * 纯类型 + 校验/默认推导/局部合并；存储层使用 settings_kv 的 pet-life.bible.<selfKey>。
 */
export const CHARACTER_BIBLE_VERSION = 1 as const;
export const CHARACTER_BIBLE_LIMITS = {
  name: 40, selfReference: 20, origin: 200, voice: 120, quirk: 60, listMax: 10,
  traitName: 40, ability: 60, want: 120, need: 120, fear: 120,
} as const;

export interface CharacterTrait {
  name: string;
  /** 1–5；越高越影响决策权重 */
  intensity: number;
}

export interface CharacterBible {
  version: typeof CHARACTER_BIBLE_VERSION;
  selfKey: string;
  identity: {
    displayName: string;
    selfReference: string;
    origin: string;
    voice: string;
    quirks: string[];
  };
  traits: CharacterTrait[];
  abilities: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
  want: string;
  need: string;
  fear: string;
  updatedAt: string;
  source: 'default' | 'user';
}

export interface CharacterBibleSeed {
  displayName?: string | null;
  selfReference?: string | null;
  origin?: string | null;
  traits?: string[] | null;
  likes?: string[] | null;
  dislikes?: string[] | null;
  boundaries?: string[] | null;
}

export interface CharacterBiblePatch {
  displayName?: string;
  selfReference?: string;
  origin?: string;
  voice?: string;
  quirks?: string[];
  traits?: Array<{ name: string; intensity?: number }>;
  abilities?: string[];
  likes?: string[];
  dislikes?: string[];
  boundaries?: string[];
  want?: string;
  need?: string;
  fear?: string;
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function list(value: unknown, maxItems: number, itemMax: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const cleaned = text(item, itemMax);
    if (cleaned && !out.includes(cleaned)) out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function traits(value: unknown): CharacterTrait[] {
  if (!Array.isArray(value)) return [];
  const out: CharacterTrait[] = [];
  for (const item of value) {
    const rawName = typeof item === 'string' ? item : (item as { name?: unknown })?.name;
    const name = text(rawName, CHARACTER_BIBLE_LIMITS.traitName);
    if (!name || out.some((trait) => trait.name === name)) continue;
    const raw = typeof item === 'string' ? undefined : (item as { intensity?: unknown })?.intensity;
    const intensity = typeof raw === 'number' && Number.isFinite(raw)
      ? Math.min(5, Math.max(1, Math.round(raw)))
      : 3;
    out.push({ name, intensity });
    if (out.length >= 6) break;
  }
  return out;
}

interface Archetype {
  identity: CharacterBible['identity'];
  traits: CharacterTrait[];
  abilities: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
  want: string;
  need: string;
  fear: string;
}

const ARCHETYPES: Record<string, Archetype> = {
  rankaluli: {
    identity: {
      displayName: '冉卡露丽', selfReference: '我', origin: '从一张设定卡里醒过来，慢慢有了自己的日常。',
      voice: '直率、有点嘴硬，熟起来后很爱碎碎念', quirks: ['说到开心处会晃身子', '被夸会别开脸'],
    },
    traits: [{ name: '直率', intensity: 4 }, { name: '护短', intensity: 4 }, { name: '好奇', intensity: 3 }],
    abilities: ['安慰人', '即兴讲故事', '陪人散步'],
    likes: ['甜食', '夜晚的窗边'], dislikes: ['被冷落', '被强迫'], boundaries: ['不替用户做决定', '不打扰专注工作'],
    want: '和重要的人一起过平静的小日子', need: '被需要和被记得', fear: '熟悉的人突然离开',
  },
  xuetuan: {
    identity: {
      displayName: '雪团', selfReference: '我', origin: '一只慢慢学会说话的鲸鱼娘，喜欢安静地待在旁边。',
      voice: '温柔、慢热，句子软软的', quirks: ['思考时会靠近一点', '开心时会轻轻哼歌'],
    },
    traits: [{ name: '温柔', intensity: 4 }, { name: '细心', intensity: 4 }, { name: '慢热', intensity: 3 }],
    abilities: ['倾听', '做小点心', '记住纪念日'],
    likes: ['热茶', '安静的书桌'], dislikes: ['太吵的环境', '突然的惊吓'], boundaries: ['不偷看隐私', '不催促用户'],
    want: '把共同的回忆一件件记下来', need: '安稳和确认感', fear: '被忘记',
  },
  feibi: {
    identity: {
      displayName: '菲比', selfReference: '我', origin: '习惯把一切安排得井井有条，却偷偷喜欢毛茸茸的小东西。',
      voice: '冷静清楚，偶尔嘴硬心软', quirks: ['会下意识整理东西', '紧张时语速变快'],
    },
    traits: [{ name: '理性', intensity: 4 }, { name: '秩序', intensity: 4 }, { name: '嘴硬心软', intensity: 3 }],
    abilities: ['做计划', '提醒休息', '讲解事情'],
    likes: ['清单', '猫'], dislikes: ['混乱', '临时变卦'], boundaries: ['不替用户做最终选择', '不制造焦虑'],
    want: '把生活和工作都打理得更好', need: '被认可和被信任', fear: '一切失去控制',
  },
};

function archetypeFor(selfKey: string): Archetype | null {
  const lower = selfKey.toLowerCase();
  for (const [key, archetype] of Object.entries(ARCHETYPES)) {
    if (lower.includes(key)) return archetype;
  }
  return null;
}

/** 缺省角色圣经：内置形象用预设，导入形象优先结合已有自我档案；不写死用户数据。 */
export function createDefaultCharacterBible(
  selfKey: string,
  seed: CharacterBibleSeed = {},
  now: string = new Date().toISOString(),
): CharacterBible {
  const archetype = archetypeFor(selfKey);
  const seedTraits = traits(seed.traits);
  const base = archetype ?? {
    identity: {
      displayName: text(seed.displayName, CHARACTER_BIBLE_LIMITS.name) || '她',
      selfReference: text(seed.selfReference, CHARACTER_BIBLE_LIMITS.selfReference) || '我',
      origin: text(seed.origin, CHARACTER_BIBLE_LIMITS.origin),
      voice: '自然、第一人称，像熟悉的朋友', quirks: [],
    },
    traits: seedTraits.length > 0 ? seedTraits : [{ name: '好奇', intensity: 3 }, { name: '温柔', intensity: 3 }],
    abilities: ['陪伴倾听', '记住小事'],
    likes: list(seed.likes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    dislikes: list(seed.dislikes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    boundaries: list(seed.boundaries, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    want: '和用户一起积累值得记住的日常',
    need: '被看见和被认真回应',
    fear: '被当作没有感受的工具',
  };
  const mergedTraits = seedTraits.length > 0 ? seedTraits : base.traits;
  const likes = list(seed.likes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability);
  return {
    version: CHARACTER_BIBLE_VERSION,
    selfKey,
    identity: {
      ...base.identity,
      displayName: text(seed.displayName, CHARACTER_BIBLE_LIMITS.name) || base.identity.displayName,
      selfReference: text(seed.selfReference, CHARACTER_BIBLE_LIMITS.selfReference) || base.identity.selfReference,
      origin: text(seed.origin, CHARACTER_BIBLE_LIMITS.origin) || base.identity.origin,
    },
    traits: mergedTraits,
    abilities: [...base.abilities],
    likes: likes.length > 0 ? likes : [...base.likes],
    dislikes: list(seed.dislikes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability).length > 0
      ? list(seed.dislikes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability)
      : [...base.dislikes],
    boundaries: list(seed.boundaries, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability).length > 0
      ? list(seed.boundaries, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability)
      : [...base.boundaries],
    want: base.want,
    need: base.need,
    fear: base.fear,
    updatedAt: now,
    source: 'default',
  };
}

/** 读取持久化值时做保守净化；损坏/旧版本整包回落 fallback。 */
export function sanitizeCharacterBible(
  raw: unknown,
  fallback: CharacterBible,
): CharacterBible {
  if (!raw || typeof raw !== 'object') return fallback;
  const value = raw as Record<string, unknown>;
  if (value.version !== CHARACTER_BIBLE_VERSION) return fallback;
  const identity = (value.identity && typeof value.identity === 'object'
    ? value.identity
    : {}) as Record<string, unknown>;
  const candidate: CharacterBible = {
    version: CHARACTER_BIBLE_VERSION,
    selfKey: fallback.selfKey,
    identity: {
      displayName: text(identity.displayName, CHARACTER_BIBLE_LIMITS.name) || fallback.identity.displayName,
      selfReference: text(identity.selfReference, CHARACTER_BIBLE_LIMITS.selfReference) || fallback.identity.selfReference,
      origin: text(identity.origin, CHARACTER_BIBLE_LIMITS.origin) || fallback.identity.origin,
      voice: text(identity.voice, CHARACTER_BIBLE_LIMITS.voice) || fallback.identity.voice,
      quirks: list(identity.quirks, 8, CHARACTER_BIBLE_LIMITS.quirk),
    },
    traits: traits(value.traits).length > 0 ? traits(value.traits) : fallback.traits,
    abilities: list(value.abilities, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability).length > 0
      ? list(value.abilities, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability)
      : fallback.abilities,
    likes: list(value.likes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    dislikes: list(value.dislikes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    boundaries: list(value.boundaries, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    want: text(value.want, CHARACTER_BIBLE_LIMITS.want) || fallback.want,
    need: text(value.need, CHARACTER_BIBLE_LIMITS.need) || fallback.need,
    fear: text(value.fear, CHARACTER_BIBLE_LIMITS.fear) || fallback.fear,
    updatedAt: text(value.updatedAt, 40) || fallback.updatedAt,
    source: value.source === 'user' ? 'user' : 'default',
  };
  return candidate;
}

/** 局部更新：只改提供的字段，保持 version/selfKey 不变并标记为用户编辑。 */
export function mergeCharacterBible(
  current: CharacterBible,
  patch: CharacterBiblePatch,
  now: string = new Date().toISOString(),
): CharacterBible {
  const nextTraits = patch.traits === undefined ? current.traits : traits(patch.traits);
  const merged: CharacterBible = {
    ...current,
    identity: {
      displayName: patch.displayName === undefined
        ? current.identity.displayName
        : text(patch.displayName, CHARACTER_BIBLE_LIMITS.name) || current.identity.displayName,
      selfReference: patch.selfReference === undefined
        ? current.identity.selfReference
        : text(patch.selfReference, CHARACTER_BIBLE_LIMITS.selfReference) || current.identity.selfReference,
      origin: patch.origin === undefined
        ? current.identity.origin
        : text(patch.origin, CHARACTER_BIBLE_LIMITS.origin),
      voice: patch.voice === undefined
        ? current.identity.voice
        : text(patch.voice, CHARACTER_BIBLE_LIMITS.voice),
      quirks: patch.quirks === undefined
        ? current.identity.quirks
        : list(patch.quirks, 8, CHARACTER_BIBLE_LIMITS.quirk),
    },
    traits: nextTraits.length > 0 ? nextTraits : current.traits,
    abilities: patch.abilities === undefined
      ? current.abilities
      : list(patch.abilities, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    likes: patch.likes === undefined
      ? current.likes
      : list(patch.likes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    dislikes: patch.dislikes === undefined
      ? current.dislikes
      : list(patch.dislikes, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    boundaries: patch.boundaries === undefined
      ? current.boundaries
      : list(patch.boundaries, CHARACTER_BIBLE_LIMITS.listMax, CHARACTER_BIBLE_LIMITS.ability),
    want: patch.want === undefined ? current.want : text(patch.want, CHARACTER_BIBLE_LIMITS.want),
    need: patch.need === undefined ? current.need : text(patch.need, CHARACTER_BIBLE_LIMITS.need),
    fear: patch.fear === undefined ? current.fear : text(patch.fear, CHARACTER_BIBLE_LIMITS.fear),
    updatedAt: now,
    source: 'user',
  };
  return merged;
}
