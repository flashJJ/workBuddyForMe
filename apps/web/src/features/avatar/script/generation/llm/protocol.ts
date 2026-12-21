import type { ScriptPrimitiveCatalog } from '../../validation/registry';
import { GENERATED_SCENE_TRIGGERS } from '../constants';

/**
 * P8.3：剧本生成提示词。
 *
 * 只暴露「可安全组合」的原语目录（预设/动作/行为/表情/视线/台词池/道具/场景组/客串），
 * 让模型在受限 schema 内编排；输出由 parseGeneratedScene 再校验一次（fail-closed）。
 * v6.13 M3：所有 id（含客串模型）都从注册表目录生成，提示词不再手写白名单。
 */

export interface ScriptGenerationPromptInput {
  primitives: ScriptPrimitiveCatalog;
  /** 本次指定/抽中的触发键 */
  trigger: string;
  /** 可用触发键全集（提示模型只能从这里选一个） */
  triggers?: readonly string[];
  /** P8.4：未收悬念/进行中的线/已用主题与梗 */
  storyContext?: string;
  /** P8.6：今日时事/热点标题（只作灵感，不复述原文） */
  todayContext?: string;
  /** M3：用户画像（称呼/忌口/作息/共同经历） */
  profileContext?: string;
  context?: {
    hour?: number;
    relationshipLevel?: string;
    mood?: string;
  };
}

function list(values: readonly string[]): string {
  return values.join(', ');
}

/** v6.13 M3：可用原语整段由目录生成，新增注册项无需改提示词 */
function primitiveSection(primitives: ScriptPrimitiveCatalog): string[] {
  const cards = primitives.guests.length
    ? primitives.guests
        .map((guest) => `${guest.id}(${guest.model}${guest.name ? `/${guest.name}` : ''})`)
        .join(', ')
    : '（无已登记角色卡）';
  return [
    '可用原语（由注册表自动生成，id 必须与表内完全一致）：',
    `  pose 预设: ${list(primitives.posePresets)}`,
    `  gesture: ${list(primitives.gestures)}`,
    `  motion: ${list(primitives.motions)}`,
    `  behavior: ${list(primitives.behaviors)}`,
    `  expression: ${list(primitives.expressions)}`,
    `  look: ${list(primitives.lookTargets)}`,
    `  line 台词池: ${list(primitives.linePools)}`,
    `  prop: ${primitives.props.map((prop) => `${prop.id}(${prop.kind})`).join(', ')}`,
    `  scene 场景组: ${list(primitives.scenes)}`,
    `  guest 角色卡: ${cards}`,
    `  guest 可用模型: ${list(primitives.guestModels)}`,
    `  director 镜头: ${list(primitives.director.cameraPresets)}`,
    `  director 曲目: ${list(primitives.director.bgmTracks)}`,
  ];
}

export function buildScriptGenerationPrompt(input: ScriptGenerationPromptInput): {
  system: string;
  user: string;
} {
  const { primitives, trigger } = input;
  const triggers = input.triggers ?? GENERATED_SCENE_TRIGGERS;
  const system = [
    '你是桌宠剧本编排器。只输出一个 JSON 对象，不要 Markdown、不要解释。',
    '输出结构：',
    '{"story":{"title":"短标题","theme":"主题指纹","tags":["梗1","梗2"],"cliffhanger":"本场留下的悬念（可省略）","resolves":"收掉的旧悬念（可省略，与 cliffhanger 二选一）"},"scene":{"id":"gen.<小写英文短横线>","schemaVersion":2,"triggers":["<一个触发键>"],"priority":2,"cooldownMs":180000,"interrupt":"all","beats":[{"at":0,"cue":{"kind":"..."}}]}}',
    '硬性规则：',
    '1) id 必须以 gen. 开头；triggers 恰好一个，且只能取：' + list(triggers) + '。',
    '2) priority 只能是 1 或 2；cooldownMs 在 120000..1800000；interrupt 固定 "all"。',
    '3) beats 按 at 升序，8..80 条；最后一条 at 必须落在 60000..180000（1–3 分钟）；同一时刻最多一条 body（pose/gesture/motion/behavior）和一条 prop。',
    '4) 至少 3 条 line（台词池），相邻台词间隔 10–30 秒；台词池要轮换，同一个池最多连用 2 次；可用 wait 制造 2–5 秒停顿；可选 2..6 条 expression/look/gesture；不要使用 speak/branch/sound/effect/move/emit。',
    '5) 道具必须成对：attach 后要有更晚的 detach，show 后要有更晚的 hide；不要重复 attach/show。场景组 scene 同样成对：show 后要有更晚的 hide。',
    '5.1) 可选客串（最多 2 个）：在 scene.guests 声明 {id,model,name}，并在 cast 里用 "guest:<id>" 引用，且 guests 与 cast 必须一一对应；model 只能取：' +
      list(primitives.guestModels) +
      '；entranceAt 必须早于 exitAt，且都在最后一条 beat 之前；没有客串剧情就不要写 guests。',
    '6) 只允许以下 cue 形状（id 必须与可用原语完全一致，behavior./motion. 前缀不能省）：',
    '   {"kind":"pose","preset":"<预设>"}',
    '   {"kind":"gesture","gesture":"<手势>","intensity":0..1}',
    '   {"kind":"motion","motion":"<motion id>"}',
    '   {"kind":"behavior","behavior":"<behavior id>"}',
    '   {"kind":"prop","prop":"<道具>","action":"attach|detach|show|hide"}',
    '   {"kind":"scene","scene":"<场景组>","action":"show|hide"}',
    '   {"kind":"scale","to":0.8..1.4,"durationMs":600..2000}（可选，用于情绪放大/回忆/惊吓；演完自动回落）',
    '   {"kind":"expression","tag":"<表情>","holdMs":0..60000}',
    '   {"kind":"look","target":"<视线目标>","weight":0..1}',
    '   {"kind":"line","pool":"<台词池>"}',
    '   {"kind":"wait","ms":500..5000}',
    '7) 不要使用带状态的 pose（sleep/wake/face-away/face-front/sit-*）或 behavior.idle/sleep/wake/face-away/lifted/land；不要使用 motion:<file>。',
    '8) 剧情要有起承转：先注意用户（look/expression）→ 一个动作或行为 → 用 3–6 句台词分阶段推进（开场、过程、收尾）→ 结束；整体 60–150 秒，允许 2–4 段停顿；台词池要按语气接得上，像真人在聊天，别硬凑。',
    '9) story.title ≤ 20 字，像随口说的话，短句、具体，不写口号或总结腔；theme 是 2–8 字的主题指纹；tags 2–4 个短标签；cliffhanger/resolves ≤ 40 字，二选一。',
    '10) 若上下文里有未收悬念，优先续接并在 story.resolves 原样引用；否则留下新的 story.cliffhanger 让下一场接着演。',
    '11) 不要与「最近主题」重复，也不要复用「已用梗标签」；最近 2 场用过的道具不要再用（用 story.resolves 收线时可以沿用）。',
    '12) 若上下文提示线索「已连续 n 场」，到上限那场必须用 story.resolves 收线，且不要再给同一线索留新悬念；最近几场是同一母题（如茶/饮水）时必须换题材。',
    '13) 若提供「今日时事」，选一条生活/科技/娱乐/节庆类话题做轻量影射（角色看到新闻后的日常反应）；不要复述标题或原文，不碰灾难/伤亡/政治/军事/犯罪等沉重话题，没有合适话题就忽略。',
    '14) 若提供「用户画像」，可以自然称呼用户、避开忌口、尊重作息与共同经历；不要编造画像之外的隐私，也不要在台词里直接复述条目。',
    '15) 可选 story.moods（good/normal/low，最多 2 个）与 story.hours（[{from,to}]，最多 1 段）作为弱偏好；不确定就省略，非法值会被丢弃，不影响本场校验。',
    '16) 可选导演轨道 scene.director（镜头/缩放/音乐/节奏，不占 beats 额度；同一效果不要既写 beats 又写 director）：' +
      `{"tempo":"${primitives.director.tempos.join('|')}","camera":[{"at":0,"preset":"<镜头>","target":"actor:<id>|prop:<id>（close 必填）"}],"scale":[{"at":0,"actor":"actor:<id>","to":${primitives.director.scale.min}..${primitives.director.scale.max},"durationMs":${primitives.director.scale.minDurationMs}..${primitives.director.scale.maxDurationMs}}],"audio":[{"at":0,"sound":"<曲目>","volume":0..1}]}`,
    '16.1) 导演轨道约束：at 升序且不超过最后一条 beat；camera 相邻切换至少 800ms（tempo=calm 至少 1600ms）、最多 8 次；camera.target / scale.actor 必须来自 cast；' +
      'audio 只允许：' +
      list(primitives.director.bgmTracks) +
      '（showType=dialogue/dance 不要写 audio）。',
    '16.2) 建议每场 2–5 个镜头（开场 wide/medium → 关键台词 close → 收尾 medium/wide）；tempo 与剧情匹配：日常 normal、抒情 calm、欢快 lively。',
    '17) 可选多幕 scene.acts（2–3 幕，只有剧情确实换地点/时间段时才用）：' +
      '[{"id":"act.opening","at":0,"scene":"<场景组>","guests":["<客串 id>"]}]；' +
      '首幕 at=0、按 at 升序且不超过最后一条 beat；scene 只能取场景组目录，guests 必须已在 scene.guests 声明；' +
      '进入新幕会清掉上一幕的动作/道具/缩放并换景，同一效果不要再写 scene cue。',
    ...primitiveSection(primitives),
  ].join('\n');

  const ctx = input.context ?? {};
  const user = [
    `触发键：${trigger}`,
    `时间：${ctx.hour ?? 12} 点；关系：${ctx.relationshipLevel ?? 'partner'}；心情：${ctx.mood ?? 'normal'}`,
    '今日时事（只作灵感，不要复述标题/原文）：',
    input.todayContext ?? '（今天没有可用话题，按日常主题写）',
    '用户画像（只作背景，不要直接复述）：',
    input.profileContext ?? '（暂无可用画像，按普通用户处理）',
    '当前剧情上下文：',
    input.storyContext ?? '（暂无历史剧情，可以开一条新线）',
    '请生成 1 条 60–150 秒（8–40 条 beat）的日常小剧本，只输出 JSON。',
  ].join('\n');

  return { system, user };
}
