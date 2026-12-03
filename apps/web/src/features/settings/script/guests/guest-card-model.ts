/**
 * v6.15 M2：客串角色卡编辑器纯函数。
 *
 * 表单草稿 → `GuestCard`：先做形状校验（guestCardSchema），再用统一校验器
 * `validatePerformanceRefs` 检查形象是否已登记；错误按 `guest:*` 汇总，不抛异常。
 */

import {
  guestCardSchema,
  KOKORO_VOICE_OPTIONS,
  validatePerformanceRefs,
  type GuestCard,
  type GuestPackPayload,
} from '@wbfm/shared/schemas';

export interface GuestCardDraft {
  id: string;
  model: string;
  name: string;
  /** Kokoro 说话人索引（字符串输入；空表示跟随形象） */
  voiceSid: string;
  /** 入场目标尺寸（字符串输入；空表示默认 1.0） */
  scaleTo: string;
}

export const EMPTY_GUEST_DRAFT: GuestCardDraft = {
  id: '',
  model: '',
  name: '',
  voiceSid: '',
  scaleTo: '',
};

export interface GuestCardBuildInput {
  draft: GuestCardDraft;
  /** 已登记形象 id（与加载期校验同一份目录） */
  models: readonly string[];
  /** 已存在的客串 id（内容包 + 本稿） */
  existingIds?: readonly string[];
}

export type GuestCardBuildResult =
  | { ok: true; card: GuestCard }
  | { ok: false; errors: string[] };

function voiceNameFor(sid: number): string | undefined {
  return KOKORO_VOICE_OPTIONS.find((option) => option.sid === sid)?.voice;
}

export function buildGuestCard(input: GuestCardBuildInput): GuestCardBuildResult {
  const errors: string[] = [];
  const id = input.draft.id.trim();
  if (!id) errors.push('guest:id:required');
  else if (input.existingIds?.includes(id)) errors.push(`guest:id:duplicate:${id}`);

  const model = input.draft.model.trim();
  if (!model) errors.push('guest:model:required');

  const voiceSid = input.draft.voiceSid.trim();
  let speakerSid: number | undefined;
  if (voiceSid) {
    const parsed = Number(voiceSid);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 200) {
      errors.push(`guest:voice:invalid:${voiceSid}`);
    } else {
      speakerSid = parsed;
    }
  }

  const scaleTo = input.draft.scaleTo.trim();
  let scaleTarget: number | undefined;
  if (scaleTo) {
    const parsed = Number(scaleTo);
    if (!Number.isFinite(parsed) || parsed < 0.6 || parsed > 1.8) {
      errors.push(`guest:scale:invalid:${scaleTo}`);
    } else {
      scaleTarget = parsed;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const name = input.draft.name.trim();
  const voiceName = speakerSid === undefined ? undefined : voiceNameFor(speakerSid);
  const card: GuestCard = {
    id,
    model,
    ...(name ? { name } : {}),
    ...(speakerSid !== undefined
      ? { voice: { speakerSid, ...(voiceName ? { voice: voiceName } : {}) } }
      : {}),
    ...(scaleTarget !== undefined ? { scale: { to: scaleTarget } } : {}),
  };

  const shape = guestCardSchema.safeParse(card);
  if (!shape.success) {
    return {
      ok: false,
      errors: shape.error.issues.map((issue) => `guest:field:${issue.path.join('.') || 'root'}`),
    };
  }

  const problems = validatePerformanceRefs(
    { guests: [shape.data] },
    { props: {}, sceneSets: [], guests: [], models: input.models },
  );
  if (problems.length > 0) {
    return { ok: false, errors: problems.map((item) => `guest:${item.id}:${item.reason}`) };
  }
  return { ok: true, card: shape.data };
}

/** 导出用的 guests.json 草案（安装仍走内容包） */
export function buildGuestPack(
  cards: readonly GuestCard[],
  name = 'guests',
  description = '',
): GuestPackPayload {
  return {
    name,
    description,
    guests: cards.map((card) => ({ ...card })),
  };
}
