import { getCapabilitySpec } from './manifest';
import { resolveSettingBinding, settingFieldId } from './setting-keys';
import type {
  CapabilityPackId,
  CapabilityPackSpec,
  CapabilityPacksState,
  PackPatch,
  PackPatchField,
  PackUpgradeStatus,
} from './types';

/**
 * v7.14：傻瓜包定义。包不散写原始字段名，而是通过能力定义里的 packTargets 聚合生成 patch；
 * 字段改名/默认值调整只改能力映射一处，并由门禁与契约测试锁定。
 */
export const CAPABILITY_PACKS: readonly CapabilityPackSpec[] = [
  {
    id: 'desktop-companion',
    version: 1,
    labelKey: 'capabilityCenter.packs.desktopCompanion.label',
    descriptionKey: 'capabilityCenter.packs.desktopCompanion.description',
    includes: ['chat', 'avatar', 'pet', 'tts', 'asr', 'memory', 'self', 'script', 'proactive'],
    defaultRecommended: true,
    upgradeStrategy: 'fill-missing',
  },
  {
    id: 'offline-voice',
    version: 1,
    labelKey: 'capabilityCenter.packs.offlineVoice.label',
    descriptionKey: 'capabilityCenter.packs.offlineVoice.description',
    includes: ['tts', 'asr'],
    upgradeStrategy: 'fill-missing',
  },
  {
    id: 'workbench',
    version: 1,
    labelKey: 'capabilityCenter.packs.workbench.label',
    descriptionKey: 'capabilityCenter.packs.workbench.description',
    includes: ['embedding', 'search', 'mcp'],
    upgradeStrategy: 'fill-missing',
  },
];

const PACK_MAP = new Map<string, CapabilityPackSpec>(CAPABILITY_PACKS.map((pack) => [pack.id, pack]));

export function getPackSpec(id: string): CapabilityPackSpec | undefined {
  return PACK_MAP.get(id);
}

/** 按能力清单生成某包的确定性 patch（同一字段重复目标值必须一致，否则视为清单冲突） */
export function buildPackPatch(packId: CapabilityPackId): PackPatch {
  const pack = PACK_MAP.get(packId);
  if (!pack) throw new Error(`未知傻瓜包：${packId}`);
  const fields: PackPatchField[] = [];
  const seen = new Map<string, PackPatchField>();
  for (const capabilityId of pack.includes) {
    const spec = getCapabilitySpec(capabilityId);
    if (!spec) throw new Error(`傻瓜包 ${packId} 引用了未知能力：${capabilityId}`);
    const targets = spec.packTargets?.[packId] ?? [];
    for (const item of targets) {
      const binding = resolveSettingBinding(item.setting);
      const fieldId = settingFieldId(binding);
      const existing = seen.get(fieldId);
      if (existing) {
        if (existing.value !== item.value) {
          throw new Error(
            `傻瓜包 ${packId} 的字段 ${fieldId} 存在冲突目标值（${String(existing.value)} vs ${String(item.value)}）`,
          );
        }
        continue;
      }
      const field: PackPatchField = {
        domain: binding.domain,
        key: binding.key,
        value: item.value,
        capabilityId,
      };
      seen.set(fieldId, field);
      fields.push(field);
    }
  }
  const app: Record<string, unknown> = {};
  const voice: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.domain === 'app') app[field.key] = field.value;
    else voice[field.key] = field.value;
  }
  return { packId, version: pack.version, fields, app, voice };
}

export function emptyPacksState(): CapabilityPacksState {
  return { version: 1, applied: {} };
}

export function isPackApplied(state: CapabilityPacksState, packId: CapabilityPackId): boolean {
  return Boolean(state.applied[packId]);
}

/** 已应用版本落后于清单版本的包（可选升级提示；从不静默覆盖用户开关） */
export function getPackUpgrades(state: CapabilityPacksState): PackUpgradeStatus[] {
  const upgrades: PackUpgradeStatus[] = [];
  for (const pack of CAPABILITY_PACKS) {
    const record = state.applied[pack.id];
    if (record && record.version < pack.version) {
      upgrades.push({ packId: pack.id, fromVersion: record.version, toVersion: pack.version });
    }
  }
  return upgrades;
}
