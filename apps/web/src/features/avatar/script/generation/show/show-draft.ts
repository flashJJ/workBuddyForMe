/**
 * v6.1 L5：按 ShowType 生成演出（LLM 只出主题与台词）。
 *
 * 动作编排交给 M4 模板：类型决定 cue 子集（song 才有 sound/prop，dance 才有 sequence），
 * 模型输出只作为模板的台词与主题参数，避免自由发挥动作序列。
 */

import {
  disallowedCueKinds,
  renderShowTemplate,
  ShowTemplateParamError,
  type Scene,
  type ShowType,
} from '@wbfm/shared/schemas';

export interface ShowDraft {
  title: string;
  theme: string;
  lines: string[];
}

export interface ShowDraftInput {
  showType: ShowType;
  cast: readonly string[];
  durationMs: number;
  themeHint?: string;
  todayContext?: string;
  profileContext?: string;
}

const SHOW_NAMES: Readonly<Record<ShowType, string>> = {
  dialogue: '对话剧',
  song: '唱歌',
  dance: '舞蹈',
  skit: '小品',
};

const LINE_RANGE: Readonly<Record<ShowType, string>> = {
  dialogue: '8–12 条日常对话',
  song: '8–10 条短句歌词或心声',
  dance: '4–6 条短句（动作之间有停顿，不需要长台词）',
  skit: '8–12 条对手戏台词',
};

const STYLE_HINT: Readonly<Record<ShowType, string>> = {
  dialogue: '两人或三人在室内闲聊，有起承转，结尾留一点余味。',
  song: '围绕一个主题唱完一段，句子短、有节奏感，可以带一句和声。',
  dance: '台词只做点缀，主要靠动作推进；句子短、情绪明亮。',
  skit: '有明确的小冲突与和解，角色之间要接话，结尾落到一个笑点或暖点。',
};

export function buildShowDraftPrompt(input: ShowDraftInput): { system: string; user: string } {
  const { showType } = input;
  const system = [
    '你是「今晚有戏」的编剧。只输出一个 JSON 对象，不要 Markdown、不要解释。',
    '输出结构：{"title":"短标题","theme":"主题指纹","lines":["台词1","台词2"]}',
    '硬性规则：',
    '1) title ≤ 20 字；theme 是 2–8 字的主题指纹；不要重复标题。',
    `2) lines 需要 ${LINE_RANGE[showType]}，按角色轮流说；每条 ≤ 60 字，说人话：短句，一句一个意思；先接对方的话，再带一点情绪；少用书面词和总结腔，不用「大家好」这类套话。`,
    '3) 只写角色说出口的话：不要写动作说明、括号旁白、舞台指令，也不要提到 AI/模型。',
    `4) 演出类型：${SHOW_NAMES[showType]}。${STYLE_HINT[showType]}`,
    '5) 若提供「今日话题」，可以轻量影射，但不要复述标题或原文；不碰灾难/伤亡/政治/军事/犯罪。',
    '6) 若提供「用户画像」，可以自然称呼、避开忌口；不要编造画像之外的隐私。',
    '7) 所有台词要能被三人以内的小剧场直接演出来，不需要外部道具或场景切换。',
  ].join('\n');

  const user = [
    `参演角色：${input.cast.join('、')}`,
    `目标时长：${Math.round(input.durationMs / 1000)} 秒`,
    `主题提示：${input.themeHint?.trim() || '（自由发挥，写一个生活化的小主题）'}`,
    '今日话题（只作灵感）：',
    input.todayContext ?? '（无）',
    '用户画像（只作背景，不要复述）：',
    input.profileContext ?? '（暂无）',
    '请生成 1 场演出，只输出 JSON。',
  ].join('\n');

  return { system, user };
}

function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error('模型输出不是 JSON');
  }
}

/** 解析并收紧模型输出：标题/主题/台词；issues 非空时 draft=null */
export function parseShowDraft(raw: string, showType: ShowType): {
  draft: ShowDraft | null;
  issues: string[];
} {
  let payload: unknown;
  try {
    payload = extractJson(raw);
  } catch (error) {
    return { draft: null, issues: [error instanceof Error ? error.message : '模型输出不是 JSON'] };
  }
  const record = payload as Record<string, unknown> | null;
  if (!record || typeof record !== 'object') return { draft: null, issues: ['输出必须是对象'] };

  const issues: string[] = [];
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const theme = typeof record.theme === 'string' ? record.theme.trim() : '';
  if (!title || title.length > 20) issues.push('title 需要 1..20 字');
  if (!theme || theme.length > 40) issues.push('theme 需要 1..40 字');

  const linesRaw = Array.isArray(record.lines) ? record.lines : [];
  const lines = linesRaw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
  const limit = showType === 'dance' ? 6 : 12;
  const floor = showType === 'dance' ? 3 : 6;
  if (lines.length < floor || lines.length > limit) {
    issues.push(`${showType} 需要 ${floor}..${limit} 条台词（当前 ${lines.length}）`);
  }
  if (lines.some((line) => line.length > 60)) issues.push('单条台词不能超过 60 字');
  if (new Set(lines).size !== lines.length) issues.push('台词不能重复');

  if (issues.length > 0) return { draft: null, issues };
  return { draft: { title, theme, lines }, issues: [] };
}

/** 默认道具：song 用麦克风，skit 用茶桌 + 茶杯，其余不默认带道具 */
export function defaultShowProps(showType: ShowType): readonly string[] | undefined {
  if (showType === 'song') return ['microphone'];
  if (showType === 'skit') return ['table', 'teacup'];
  return undefined;
}

/** 内置三席里按类型挑参演角色（skit 需要 2 人以上，song/dance 单人即可） */
export function showCastFor(showType: ShowType): readonly string[] {
  switch (showType) {
    case 'song':
      return ['xuetuan'];
    case 'dance':
      return ['feibi'];
    case 'dialogue':
      return ['xuetuan', 'rankaluli'];
    case 'skit':
      return ['xuetuan', 'rankaluli', 'feibi'];
  }
}

/** 目标时长：与内置样例对齐，保证节奏稳定 */
export function showDurationFor(showType: ShowType): number {
  switch (showType) {
    case 'song':
      return 72_000;
    case 'dance':
      return 96_000;
    case 'dialogue':
    case 'skit':
      return 90_000;
  }
}

export interface RenderShowInput {
  showType: ShowType;
  id: string;
  cast: readonly string[];
  durationMs: number;
  seed?: number;
}

/** 模板渲染 + 子集断言；id 必须 gen. 前缀（进入生成队列） */
export function renderShowFromDraft(
  draft: ShowDraft,
  input: RenderShowInput,
): { scene: Scene | null; issues: string[] } {
  const issues: string[] = [];
  if (!input.id.startsWith('gen.')) issues.push('演出 id 必须以 gen. 开头');
  if (issues.length > 0) return { scene: null, issues };

  try {
    const { scene } = renderShowTemplate(input.showType, {
      id: input.id,
      theme: draft.theme,
      cast: input.cast,
      durationMs: input.durationMs,
      lines: draft.lines,
      props: defaultShowProps(input.showType),
      seed: input.seed ?? 1,
    });
    const extra = disallowedCueKinds(scene.beats.map((beat) => beat.cue), input.showType);
    if (extra.length > 0) {
      return { scene: null, issues: [`模板超出演类型子集: ${extra.join(', ')}`] };
    }
    return { scene, issues: [] };
  } catch (error) {
    if (error instanceof ShowTemplateParamError) return { scene: null, issues: error.issues };
    return { scene: null, issues: [error instanceof Error ? error.message : '模板渲染失败'] };
  }
}
