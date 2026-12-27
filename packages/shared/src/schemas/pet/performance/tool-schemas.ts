/**
 * v6.3 M3：表演工具的 JSON Schema 与描述（MCP tools/list 与内部工具共用）。
 *
 * 与 `tool-inputs.ts` 的 zod 校验保持同源；这里只放模型可见的声明，
 * 避免纯校验模块被长文案撑大。
 */
import { EXPRESSION_TAGS } from '../../emotion/expression';
import {
  CAMERA_PRESETS,
  SCRIPT_PROP_ACTIONS,
  SEQUENCE_INTERRUPT_POLICIES,
} from '../../script/cues/contracts';
import { STAGE_LIGHTING_PRESETS } from '../../script/show';
import { MOTION_REFERENCE_MAX } from '../../media/motion-asset';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  PET_PERFORMANCE_SAY_MAX_DURATION_MS,
  PET_PERFORMANCE_SAY_MIN_DURATION_MS,
} from './constants';
import type { PetPerformToolName } from './tool-inputs';

const directiveSchema: Record<string, unknown> = {
  type: 'object',
  description:
    '单步指令；字段随 kind 变化：say{text,durationMs?,expression?} / expression{tag,holdMs?,intensity?} / motion{id,loop?,fadeMs?} / pose{id,holdMs?} / prop{prop,action,hand?,slot?,position?}（座椅可用 sit 走近入座 / stand 起身） / move{to:{slot}|{x,z},facing?,durationMs?} / camera{preset,target?,durationMs?} / lighting{preset}',
  additionalProperties: true,
};

export const PET_PERFORM_TOOL_INPUT_SCHEMAS: Record<
  PetPerformToolName,
  Record<string, unknown>
> = {
  pet_capabilities: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['motions', 'poses', 'expressions', 'props', 'scenes', 'stage', 'say', 'programs'],
      },
      query: { type: 'string', maxLength: 80 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
      offset: { type: 'integer', minimum: 0, maximum: 1000 },
    },
    additionalProperties: false,
  },
  pet_say: {
    type: 'object',
    properties: {
      text: { type: 'string', minLength: 1, maxLength: PET_PERFORMANCE_SAY_MAX_CHARS },
      durationMs: {
        type: 'integer',
        minimum: PET_PERFORMANCE_SAY_MIN_DURATION_MS,
        maximum: PET_PERFORMANCE_SAY_MAX_DURATION_MS,
      },
      expression: { type: 'string', enum: [...EXPRESSION_TAGS] },
    },
    required: ['text'],
    additionalProperties: false,
  },
  pet_act: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['motion', 'pose', 'expression'] },
      id: { type: 'string', minLength: 1, maxLength: MOTION_REFERENCE_MAX },
      tag: { type: 'string', enum: [...EXPRESSION_TAGS] },
      intensity: { type: 'number', minimum: 0, maximum: 1 },
      holdMs: { type: 'integer', minimum: 0, maximum: PET_PERFORMANCE_MAX_SEQUENCE_MS },
      loop: { type: 'boolean' },
      fadeMs: { type: 'integer', minimum: 0, maximum: 2000 },
    },
    required: ['kind'],
    additionalProperties: false,
    anyOf: [
      {
        if: { properties: { kind: { const: 'pose' } }, required: ['kind'] },
        then: { properties: { id: { type: 'string', minLength: 1, maxLength: 80 } } },
      },
    ],
  },
  pet_prop: {
    type: 'object',
    properties: {
      prop: { type: 'string', minLength: 1, maxLength: 80 },
      action: { type: 'string', enum: [...SCRIPT_PROP_ACTIONS] },
      hand: { type: 'string', enum: ['left', 'right', 'both'] },
      slot: { type: 'string', minLength: 1, maxLength: 80 },
      position: {
        type: 'object',
        properties: { x: { type: 'number' }, z: { type: 'number' } },
        required: ['x', 'z'],
        additionalProperties: false,
      },
    },
    required: ['prop', 'action'],
    additionalProperties: false,
  },
  pet_stage: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['move', 'camera', 'lighting'] },
      to: {
        type: 'object',
        description: 'move 目标：{slot} 或 {x,z}',
        additionalProperties: true,
      },
      facing: {
        description: 'move 朝向：camera 或 {angle}',
      },
      durationMs: { type: 'integer', minimum: 0, maximum: PET_PERFORMANCE_MAX_SEQUENCE_MS },
      preset: {
        type: 'string',
        enum: [...CAMERA_PRESETS, ...STAGE_LIGHTING_PRESETS],
      },
      target: { type: 'string', maxLength: 80 },
    },
    required: ['action'],
    additionalProperties: false,
  },
  pet_perform: {
    type: 'object',
    properties: {
      programId: {
        type: 'string',
        minLength: 1,
        maxLength: 64,
        description: '复用「她的小节目」；与 items/sceneId 三选一',
      },
      sceneId: {
        type: 'string',
        minLength: 1,
        maxLength: 80,
        description: '播放内置场戏（先用 pet_capabilities kind=scenes 查 id）；与 items/programId 三选一',
      },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'integer', minimum: 0, maximum: PET_PERFORMANCE_MAX_SEQUENCE_MS },
            directive: directiveSchema,
          },
          required: ['atMs', 'directive'],
          additionalProperties: false,
        },
      },
      totalMs: { type: 'integer', minimum: 0, maximum: PET_PERFORMANCE_MAX_SEQUENCE_MS },
      interrupt: { type: 'string', enum: [...SEQUENCE_INTERRUPT_POLICIES] },
    },
    additionalProperties: false,
  },
  pet_comfort: {
    type: 'object',
    properties: {
      size: {
        type: 'string',
        enum: ['xxs', 'xs', 'sm', 'md', 'lg'],
        description: '模型在小窗里的取景大小（xxs 迷你 / xs 超小 / sm 小 / md 中 / lg 大）',
      },
      scale: { type: 'number', minimum: 0.6, maximum: 1.5, description: '整体缩放（模型+窗口）0.6–1.5' },
      opacity: { type: 'number', minimum: 0.2, maximum: 1, description: '不透明度 0.2–1' },
      quiet: { type: 'boolean', description: '安静模式（隐藏气泡/字幕/主动说话）' },
    },
    additionalProperties: false,
  },
  pet_config: {
    type: 'object',
    properties: {
      clickThrough: { type: 'boolean', description: '鼠标默认穿透' },
      presenceEnabled: { type: 'boolean', description: '在场信号开关（默认关闭）' },
      presenceSensitivity: { type: 'string', enum: ['low', 'balanced', 'high'], description: '在场灵敏度' },
      typingEnabled: { type: 'boolean', description: '打字增强（需开启在场信号）' },
      scenePropsEnabled: { type: 'boolean', description: '工作态场景道具' },
      privacyMode: { type: 'string', enum: ['off', 'manual', 'auto'], description: '隐私模式' },
      roamingEnabled: { type: 'boolean', description: '底部漫步开关' },
      roamingPausePolicy: { type: 'string', enum: ['conservative', 'standard'], description: '漫游暂停策略' },
      proactiveEnabled: { type: 'boolean', description: '主动说话开关' },
      proactiveIdleSeconds: { type: 'integer', minimum: 30, maximum: 3600, description: '主动说话空闲间隔（秒）' },
    },
    additionalProperties: false,
  },
};

export const PET_PERFORM_TOOL_DESCRIPTIONS: Record<PetPerformToolName, string> = {
  pet_capabilities:
    '查询桌宠当前会什么：动作/姿势/表情/道具/场戏/机位灯光/台词/已有小节目与预算上限。编排前先查清单，避免猜 id；场戏可用 pet_perform({sceneId}) 播放。',
  pet_say: '让桌宠显示一句气泡台词，可附表情；不触发 TTS。',
  pet_act:
    '播放单步动作：motion（动作 id；内置 VRMA 用 vrma: 前缀）/ pose（姿势 id）/ expression（表情标签）。',
  pet_prop:
    '操作道具：attach 拿起、place 放到桌面/槽位、use 使用、detach/put-away 收回、show/hide 场景件；带 seat 能力的椅子可先 show 再 sit（自动走近转身入座）或 stand 起身。',
  pet_stage:
    '舞台单步：move 走位、camera 切机位、lighting 切灯光。注意：camera 只用于舞台机位气氛（桌宠小窗始终按全身完整取景，不会把模型放大）；用户要求“变大/变小/太高/太矮/挡住屏幕”时请改用 pet_comfort 的 size/scale。',
  pet_perform:
    '按时间轴编排一段表演（≤40 步、≤120s）：items[{atMs, directive}]，directive 字段同 pet_act/pet_prop/pet_stage/pet_say；也可用 programId 复用「她的小节目」，或用 sceneId 播放内置场戏（三者互斥）。',
  pet_comfort:
    '调整她自己在桌宠小窗里的大小与舒适设置：size（xxs/xs/sm/md/lg，模型取景大小）、scale（0.6–1.5，整体缩放模型+窗口）、opacity（0.2–1）、quiet（安静模式）；不带参数时读取当前值。用户说“变大/变小/太高/太矮/挡住屏幕/缩一点”一律用本工具，禁止用 pet_stage 的 camera 特写来假装变大。',
  pet_config:
    '读取或修改她的剩余桌宠行为配置：clickThrough（点击穿透）、presenceEnabled/presenceSensitivity/typingEnabled/scenePropsEnabled（陪伴信号与打字增强）、privacyMode（隐私模式）、roamingEnabled/roamingPausePolicy（漫游）、proactiveEnabled/proactiveIdleSeconds（主动说话）；不带参数=读取当前配置，带字段=修改并返回最新值（越界值会被拒绝）。',
};
