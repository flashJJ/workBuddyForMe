import { createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import {
  petPublicPerformanceCommandSchema,
  voiceSettingsUpdateSchema,
} from '@wbfm/shared/schemas';
import type { AppSettings } from '@wbfm/shared/types';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { createSettingsService } from '../../../services/settings';
import { patchVoiceSettings, readVoiceSettings } from '../../../voice/voice-settings';
import { bool, diffFields, fail, fromError, num, parseWith, str, type Args } from '../automation/shared';

/** v7.62：pet.* 自操控 + 形象/声音卡（桌宠表演复用 deps.pet 桥；设置复用 voice/app 存储） */

function readFail(commandId: string, reason: string, nextActions: string[], card: WbfmOpsResult['card']): WbfmOpsResult {
  return { ok: false, commandId, reason, nextActions, card };
}

const BRIDGE_NEXT = ['桌宠桥仅桌面端注入；浏览器单跑或通道不可用时不可表演，可先调用 wbfm_explain 并传 commandId="pet.status" 查看 bridgeAvailable'];

function petVoiceView(deps: ServiceDeps) {
  const voice = readVoiceSettings(createSettingsRepository(deps.db));
  return {
    petEnabled: voice.petEnabled,
    avatarEnabled: voice.avatarEnabled,
    avatarModelId: voice.avatarModelId,
    avatarChibi: voice.avatarChibi,
    petSize: voice.petSize,
    petScale: voice.petScale,
    petOpacity: voice.petOpacity,
    petQuietMode: voice.petQuietMode,
    petClickThrough: voice.petClickThrough,
    petPresenceEnabled: voice.petPresenceEnabled,
    petPresenceSensitivity: voice.petPresenceSensitivity,
    petTypingEnabled: voice.petTypingEnabled,
    petScenePropsEnabled: voice.petScenePropsEnabled,
    petPrivacyMode: voice.petPrivacyMode,
    petRoamingEnabled: voice.petRoamingEnabled,
    petRoamingScope: voice.petRoamingScope,
    petRoamingPausePolicy: voice.petRoamingPausePolicy,
    proactiveEnabled: voice.proactiveEnabled,
    proactiveIdleSeconds: voice.proactiveIdleSeconds,
  };
}

export function describePetStatus(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const app = createSettingsService(deps).get() as AppSettings;
  return {
    ok: true,
    commandId,
    card: 'describe',
    data: {
      pet: petVoiceView(deps),
      work: {
        workBubbleMode: app.workBubbleMode ?? 'auto',
        workSignalEnabled: app.workSignalEnabled ?? true,
        workReduceMotion: app.workReduceMotion ?? false,
        workIdlePacing: app.workIdlePacing ?? 'standard',
      },
      bridgeAvailable: Boolean(deps.pet),
    },
  };
}

export function runPetCapabilitiesRead(deps: ServiceDeps, commandId: string): Promise<WbfmOpsResult> {
  if (!deps.pet) return Promise.resolve(readFail(commandId, 'pet_bridge_unavailable', BRIDGE_NEXT, 'list'));
  const bridge = deps.pet;
  return (async () => {
    try {
      const manifest = await bridge.capabilities();
      return {
        ok: true,
        commandId,
        card: 'list',
        data: {
          version: manifest.version,
          digest: manifest.digest,
          rig: manifest.rig ?? null,
          motions: manifest.motions.map((item) => item.id),
          poses: manifest.poses,
          expressions: manifest.expressions,
          props: manifest.props.map((item) => item.id),
          scenes: manifest.scenes.map((item) => item.id),
          say: manifest.say,
          stage: manifest.stage,
          limits: manifest.limits,
        },
      };
    } catch (error) {
      return { ...fromError(commandId, error), card: 'list' };
    }
  })();
}

function buildSayCommand(args: Args) {
  const tts = bool(args, 'tts');
  const expression = str(args, 'expression');
  const durationMs = num(args, 'durationMs');
  return parseWith(petPublicPerformanceCommandSchema, {
    kind: 'say',
    text: str(args, 'text') ?? '',
    ...(tts !== undefined ? { tts } : {}),
    ...(expression ? { expression } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  });
}

export function previewPetSay(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const command = buildSayCommand(args);
    if (command.kind !== 'say') throw ApiError.validation('仅支持 say 指令');
    const preview = command.text.length > 60 ? `${command.text.slice(0, 60)}…` : command.text;
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'say',
        entity: 'pet',
        summary: `将让桌宠说：「${preview}」${command.tts ? '（含 TTS 朗读）' : '（仅气泡字幕）'}`,
        effects: {
          kind: 'say',
          text: command.text,
          tts: command.tts ?? false,
          expression: command.expression ?? null,
          bridgeAvailable: Boolean(deps.pet),
        },
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export async function runPetSay(deps: ServiceDeps, commandId: string, args: Args): Promise<WbfmOpsResult> {
  if (!deps.pet) return fail(commandId, 'pet_bridge_unavailable', BRIDGE_NEXT);
  try {
    const command = buildSayCommand(args);
    const receipt = await deps.pet.perform(command);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { performed: true, receipt, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function buildActCommand(args: Args) {
  const motionId = str(args, 'motionId')?.trim();
  const sceneId = str(args, 'sceneId')?.trim();
  const poseId = str(args, 'poseId')?.trim();
  const expression = str(args, 'expression')?.trim();
  const candidates = [
    motionId ? { kind: 'motion' as const, id: motionId } : null,
    sceneId ? { kind: 'scene' as const, sceneId } : null,
    poseId ? { kind: 'pose' as const, id: poseId } : null,
    expression ? { kind: 'expression' as const, tag: expression } : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);
  if (candidates.length === 0) {
    throw ApiError.validation('motionId / sceneId / poseId / expression 至少提供一个');
  }
  if (candidates.length > 1) {
    throw ApiError.validation('motionId / sceneId / poseId / expression 只能提供一个');
  }
  return parseWith(petPublicPerformanceCommandSchema, candidates[0]);
}

function actSummary(command: ReturnType<typeof buildActCommand>): string {
  if (command.kind === 'motion') return `将让桌宠播放动作 ${command.id}`;
  if (command.kind === 'scene') return 'sceneId' in command ? `将让桌宠演出场戏 ${command.sceneId}` : '将让桌宠演出内联场戏';
  if (command.kind === 'pose') return `将让桌宠摆出姿势 ${command.id}`;
  if (command.kind === 'expression') return `将让桌宠切换表情 ${command.tag}`;
  return '将让桌宠执行一次表演';
}

export function previewPetAct(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const command = buildActCommand(args);
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'perform',
        entity: 'pet',
        summary: actSummary(command),
        effects: { command, bridgeAvailable: Boolean(deps.pet) },
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export async function runPetAct(deps: ServiceDeps, commandId: string, args: Args): Promise<WbfmOpsResult> {
  if (!deps.pet) return fail(commandId, 'pet_bridge_unavailable', BRIDGE_NEXT);
  try {
    const command = buildActCommand(args);
    const receipt = await deps.pet.perform(command);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { performed: true, receipt, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewPetStop(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  if (!deps.pet?.stop) return fail(commandId, 'pet_bridge_unavailable', BRIDGE_NEXT);
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: { action: 'stop', entity: 'pet', summary: '将停止桌宠当前表演', risk: 'write' },
  };
}

export async function runPetStop(deps: ServiceDeps, commandId: string): Promise<WbfmOpsResult> {
  if (!deps.pet?.stop) return fail(commandId, 'pet_bridge_unavailable', BRIDGE_NEXT);
  try {
    await deps.pet.stop();
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { stopped: true, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

const COMFORT_KEYS = ['petScale', 'petOpacity', 'petQuietMode', 'petSize'] as const;

function buildComfortPatch(args: Args) {
  const patch: Record<string, unknown> = {};
  for (const key of COMFORT_KEYS) if (args[key] !== undefined) patch[key] = args[key];
  return parseWith(voiceSettingsUpdateSchema, patch) as Record<string, unknown>;
}

export function previewPetComfort(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const patch = buildComfortPatch(args);
    const voice = readVoiceSettings(createSettingsRepository(deps.db)) as unknown as Record<string, unknown>;
    const before: Record<string, unknown> = {};
    for (const key of COMFORT_KEYS) before[key] = voice[key];
    const changes = diffFields(before, { ...before, ...patch }, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'pet_comfort',
        summary: changes.length > 0 ? `将调整桌宠舒适度：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runPetComfort(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const patch = buildComfortPatch(args);
    const updated = patchVoiceSettings(createSettingsRepository(deps.db), patch as never);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        comfort: {
          petScale: updated.petScale,
          petOpacity: updated.petOpacity,
          petQuietMode: updated.petQuietMode,
          petSize: updated.petSize,
        },
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
