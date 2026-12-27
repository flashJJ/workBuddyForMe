import { createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { SUPPORTED_AVATAR_MODEL_IDS, voiceSettingsUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { createVrmAvatarService } from '../../../services/media/vrm-avatar-service';
import { buildVoiceProfilesView } from '../../../voice/character/profiles-service';
import { patchVoiceSettings, readVoiceSettings } from '../../../voice/voice-settings';
import { diffFields, fromError, parseWith, str, type Args } from '../automation/shared';

/** v7.62：声音卡与 VRM 形象只读/切换（从 pet.ts 拆出守行数门禁） */

export function runVoiceProfileListRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const repo = createSettingsRepository(deps.db);
  const view = buildVoiceProfilesView(repo, readVoiceSettings(repo));
  return { ok: true, commandId, card: 'list', data: view };
}

export function runVrmListRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const items = createVrmAvatarService(deps.db)
    .list()
    .map((avatar) => ({
      id: avatar.id,
      name: avatar.name,
      fileRef: avatar.fileRef,
      avatarModelId: `vrm:${avatar.fileRef}`,
      voiceSid: avatar.voiceSid,
      byteLength: avatar.byteLength,
      createdAt: avatar.createdAt,
    }));
  return { ok: true, commandId, card: 'list', data: { items, total: items.length } };
}

function resolveAvatarModelId(deps: ServiceDeps, args: Args): string {
  const raw = (str(args, 'avatarModelId') ?? '').trim();
  if (!raw) throw ApiError.validation('avatarModelId 不能为空');
  const builtin = (SUPPORTED_AVATAR_MODEL_IDS as readonly string[]).includes(raw);
  if (!builtin) {
    const imported = createVrmAvatarService(deps.db)
      .list()
      .some((avatar) => `vrm:${avatar.fileRef}` === raw);
    if (!imported) throw ApiError.validation(`形象不存在或未导入：${raw}`);
  }
  return parseWith(voiceSettingsUpdateSchema, { avatarModelId: raw }).avatarModelId!;
}

export function previewVrmActivate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const avatarModelId = resolveAvatarModelId(deps, args);
    const before = readVoiceSettings(createSettingsRepository(deps.db)).avatarModelId;
    const changes = diffFields({ avatarModelId: before }, { avatarModelId }, ['avatarModelId']);
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'avatar',
        summary: changes.length > 0 ? `将切换当前形象：${before} → ${avatarModelId}` : '当前已是该形象（执行将不修改任何内容）',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runVrmActivate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const avatarModelId = resolveAvatarModelId(deps, args);
    const updated = patchVoiceSettings(createSettingsRepository(deps.db), { avatarModelId });
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        avatarModelId: updated.avatarModelId,
        avatarEnabled: updated.avatarEnabled,
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
