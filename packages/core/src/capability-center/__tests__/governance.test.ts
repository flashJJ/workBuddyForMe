import { describe, expect, it } from 'vitest';
import {
  CAPABILITIES,
  CAPABILITY_PACKS,
  FIX_ACTIONS,
  SETTING_KEY_ALIASES,
  buildPackPatch,
  getCapabilitySpec,
  getFixActionSpec,
  getPackSpec,
  settingFieldId,
  type SettingBinding,
} from '@wbfm/shared/capabilities';
import {
  DEFAULT_VOICE_SETTINGS,
  settingsUpdateSchema,
  voiceSettingsUpdateSchema,
} from '@wbfm/shared/schemas';
import { DEFAULT_SETTINGS } from '../../services/settings/settings-defaults';

const APP_KEYS = new Set([
  ...Object.keys(DEFAULT_SETTINGS),
  ...Object.keys(settingsUpdateSchema.shape),
]);
const VOICE_KEYS = new Set([
  ...Object.keys(DEFAULT_VOICE_SETTINGS),
  ...Object.keys(voiceSettingsUpdateSchema.shape),
]);

function hasSetting(binding: SettingBinding): boolean {
  return binding.domain === 'app' ? APP_KEYS.has(binding.key) : VOICE_KEYS.has(binding.key);
}

describe('v7.14 能力清单治理（与真实设置/schema 对齐）', () => {
  it('清单 id 唯一，依赖/包/修复动作无悬空引用', () => {
    const ids = CAPABILITIES.map((spec) => spec.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const spec of CAPABILITIES) {
      for (const dep of spec.dependsOn) expect(getCapabilitySpec(dep), `${spec.id}.dependsOn`).toBeTruthy();
      for (const packId of Object.keys(spec.packTargets ?? {})) {
        expect(getPackSpec(packId), `${spec.id}.packTargets.${packId}`).toBeTruthy();
      }
      for (const action of spec.fixActions) {
        const actionSpec = getFixActionSpec(action);
        expect(actionSpec, `${spec.id}.fixActions.${action}`).toBeTruthy();
        expect(actionSpec!.targets).toContain(spec.id);
      }
    }
    for (const pack of CAPABILITY_PACKS) {
      for (const capabilityId of pack.includes) {
        expect(getCapabilitySpec(capabilityId), `pack ${pack.id}`).toBeTruthy();
      }
    }
    for (const action of FIX_ACTIONS) {
      for (const target of action.targets) {
        const spec = getCapabilitySpec(target);
        expect(spec, `fix ${action.id}.targets.${target}`).toBeTruthy();
        expect(spec!.fixActions).toContain(action.id);
      }
    }
  });

  it('清单引用的所有设置字段都存在于当前 DEFAULT_SETTINGS / DEFAULT_VOICE_SETTINGS', () => {
    for (const spec of CAPABILITIES) {
      const bindings: SettingBinding[] = [
        ...(spec.enabledBy?.fields ?? []),
        ...(spec.managedFields ?? []),
        ...Object.values(spec.packTargets ?? {}).flatMap((targets) =>
          (targets ?? []).map((item) => item.setting),
        ),
      ];
      for (const binding of bindings) {
        expect(hasSetting(binding), `${spec.id} -> ${settingFieldId(binding)} 不在默认设置中`).toBe(true);
      }
    }
  });

  it('packTargets 只能写能力自身拥有的字段（enabledBy ∪ managedFields）', () => {
    for (const spec of CAPABILITIES) {
      const owned = new Set(
        [...(spec.enabledBy?.fields ?? []), ...(spec.managedFields ?? [])].map(settingFieldId),
      );
      for (const [packId, targets] of Object.entries(spec.packTargets ?? {})) {
        for (const item of targets ?? []) {
          expect(
            owned.has(settingFieldId(item.setting)),
            `${spec.id}.packTargets.${packId} 写了未登记字段 ${settingFieldId(item.setting)}`,
          ).toBe(true);
        }
      }
    }
  });

  it('别名目标 key 必须存在', () => {
    for (const [alias, binding] of Object.entries(SETTING_KEY_ALIASES)) {
      expect(alias.includes(':'), `别名 ${alias} 需带 domain 前缀`).toBe(true);
      expect(hasSetting(binding), `别名 ${alias} 目标不存在`).toBe(true);
    }
  });

  it('傻瓜包版本与 patch 字段归属可核算', () => {
    for (const pack of CAPABILITY_PACKS) {
      expect(Number.isInteger(pack.version) && pack.version > 0).toBe(true);
      const patch = buildPackPatch(pack.id);
      expect(patch.version).toBe(pack.version);
      for (const field of patch.fields) {
        const spec = getCapabilitySpec(field.capabilityId)!;
        expect(pack.includes).toContain(field.capabilityId);
        const owned = new Set(
          [...(spec.enabledBy?.fields ?? []), ...(spec.managedFields ?? [])].map(settingFieldId),
        );
        expect(owned.has(settingFieldId(field))).toBe(true);
      }
    }
    const companion = buildPackPatch('desktop-companion');
    expect('petEnabled' in companion.app).toBe(false);
    expect(companion.voice).toMatchObject({
      ttsEnabled: true,
      ttsEngine: 'edge',
      avatarEnabled: true,
      petEnabled: true,
    });
  });
});
