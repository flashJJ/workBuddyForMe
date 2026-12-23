#!/usr/bin/env node
/**
 * v7.14 能力清单门禁（全局统一管控变更守卫）。
 *
 * 校验 packages/shared/src/capabilities 的单一真源与真实设置/schema 对齐：
 * 1. 清单引用的所有设置字段必须存在于 DEFAULT_SETTINGS / settingsUpdateSchema /
 *    DEFAULT_VOICE_SETTINGS / petVoiceSettingsShape；
 * 2. 能力/包/修复动作无悬空引用，id 与类型定义列表一致且唯一；
 * 3. packTargets 只允许写能力自身拥有的字段（enabledBy ∪ managedFields）；
 * 4. 设置 key 别名目标必须存在；
 * 5. 解析失败/清单为空直接失败，防止格式漂移导致门禁静默失效。
 *
 * 用法：node scripts/check-capability-manifest.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = join(ROOT, 'packages', 'shared', 'src');

function read(relPath) {
  // Windows 检出可能为 CRLF；统一换行后再按 '\n' 解析，避免门禁在 Windows runner 上误报。
  return readFileSync(join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function extractArrayStrings(source, startMarker, endMarker = '] as const') {
  const start = source.indexOf(startMarker);
  if (start < 0) return [];
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (end < 0) return [];
  const body = source.slice(start + startMarker.length, end);
  return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function extractBlock(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  if (start < 0) return '';
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (end < 0) return '';
  return source.slice(start + startMarker.length, end);
}

function extractObjectKeys(block) {
  const keys = new Set();
  for (const match of block.matchAll(/(?:^|[\s,{])([A-Za-z_][\w]*)\s*:/gm)) keys.add(match[1]);
  return keys;
}

function extractKeyBindings(block) {
  const keys = [];
  for (const match of block.matchAll(/\b(app|voice)Key\(\s*'([\w]+)'\s*\)/g)) {
    keys.push({ domain: match[1], key: match[2] });
  }
  return keys;
}

function extractTargetBindings(block) {
  const keys = [];
  for (const match of block.matchAll(/\btarget\(\s*(app|voice)Key\(\s*'([\w]+)'\s*\)/g)) {
    keys.push({ domain: match[1], key: match[2] });
  }
  return keys;
}

function loadSettingKeys() {
  const defaultsSource = read('packages/core/src/services/settings/settings-defaults.ts');
  const appDefaultsBlock = extractBlock(defaultsSource, 'export const DEFAULT_SETTINGS', '\n};');
  const settingsSchemaSource = read('packages/shared/src/schemas/ops/settings.ts');
  const settingsUpdateBlock = extractBlock(
    settingsSchemaSource,
    'export const settingsUpdateSchema',
    'export type SettingsUpdateInput',
  );
  const appKeys = new Set([...extractObjectKeys(appDefaultsBlock), ...extractObjectKeys(settingsUpdateBlock)]);

  const voiceSource = read('packages/shared/src/schemas/media/voice.ts');
  const voiceDefaultsBlock = extractBlock(voiceSource, 'export const DEFAULT_VOICE_SETTINGS', '\n};');
  const voiceUpdateBlock = extractBlock(voiceSource, 'export const voiceSettingsUpdateSchema', '.strict();');
  const petSource = read('packages/shared/src/schemas/media/voice/pet.ts');
  const petShapeBlock = extractBlock(petSource, 'petVoiceSettingsShape', '} as const');
  const voiceKeys = new Set([
    ...extractObjectKeys(voiceDefaultsBlock),
    ...extractObjectKeys(voiceUpdateBlock),
    ...extractObjectKeys(petShapeBlock),
  ]);

  return { appKeys, voiceKeys };
}

function loadTypeLists() {
  const typesSource = read('packages/shared/src/capabilities/types.ts');
  return {
    capabilityIds: extractArrayStrings(typesSource, 'export const CAPABILITY_IDS = [', '] as const'),
    packIds: extractArrayStrings(typesSource, 'export const CAPABILITY_PACK_IDS = [', '] as const'),
    fixActionIds: extractArrayStrings(typesSource, 'export const FIX_ACTION_IDS = [', '] as const'),
  };
}

function loadCapabilities() {
  const files = [
    'packages/shared/src/capabilities/definitions-core.ts',
    'packages/shared/src/capabilities/definitions-life.ts',
  ];
  const capabilities = [];
  for (const rel of files) {
    const source = read(rel);
    const chunks = source.split('defineCapability({').slice(1);
    for (const chunk of chunks) {
      const endIndex = chunk.indexOf('\n  }),');
      const block = endIndex >= 0 ? chunk.slice(0, endIndex) : chunk;
      const idMatch = block.match(/\bid:\s*'([\w-]+)'/);
      if (!idMatch) continue;
      const targetsIndex = block.indexOf('packTargets:');
      const ownedPart = targetsIndex >= 0 ? block.slice(0, targetsIndex) : block;
      const targetPart = targetsIndex >= 0 ? block.slice(targetsIndex) : '';
      const enabledByBlock = extractBlock(block, 'enabledBy:', 'managedFields:') || extractBlock(block, 'enabledBy:', 'packTargets:') || block;
      const ruleMatch = enabledByBlock.match(/mode:\s*'(all|any)'/);
      const fieldsBlock = extractBlock(block, 'enabledBy:', 'managedFields:') || extractBlock(block, 'enabledBy:', 'packTargets:');
      const dependsMatch = block.match(/dependsOn:\s*\[([^\]]*)\]/);
      const fixMatch = block.match(/fixActions:\s*\[([^\]]*)\]/);
      const actionsTargetMatch = block.match(/optional:\s*(true|false)/);
      capabilities.push({
        id: idMatch[1],
        optional: actionsTargetMatch ? actionsTargetMatch[1] === 'true' : false,
        hasEnabledBy: Boolean(ruleMatch),
        enableMode: ruleMatch ? ruleMatch[1] : null,
        owned: extractKeyBindings(ownedPart),
        enabledFields: extractKeyBindings(fieldsBlock),
        targets: extractTargetBindings(targetPart),
        dependsOn: dependsMatch
          ? [...dependsMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
          : [],
        fixActions: fixMatch
          ? [...fixMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
          : [],
      });
    }
  }
  return capabilities;
}

function loadPacks() {
  const source = read('packages/shared/src/capabilities/packs.ts');
  const block = extractBlock(source, 'export const CAPABILITY_PACKS', '\n];');
  const packs = [];
  for (const chunk of block.split('{\n').slice(1)) {
    const idMatch = chunk.match(/\bid:\s*'([\w-]+)'/);
    const versionMatch = chunk.match(/\bversion:\s*(\d+)/);
    const includesMatch = chunk.match(/includes:\s*\[([^\]]*)\]/);
    if (!idMatch) continue;
    packs.push({
      id: idMatch[1],
      version: versionMatch ? Number(versionMatch[1]) : NaN,
      includes: includesMatch
        ? [...includesMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
        : [],
    });
  }
  return packs;
}

function loadFixActions() {
  const source = read('packages/shared/src/capabilities/fix-actions.ts');
  const block = extractBlock(source, 'export const FIX_ACTIONS', '\n];');
  const actions = [];
  for (const chunk of block.split('{\n').slice(1)) {
    const idMatch = chunk.match(/\bid:\s*'([\w-]+)'/);
    const targetsMatch = chunk.match(/targets:\s*\[([^\]]*)\]/);
    if (!idMatch) continue;
    actions.push({
      id: idMatch[1],
      targets: targetsMatch
        ? [...targetsMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
        : [],
    });
  }
  return actions;
}

function loadAliases() {
  const source = read('packages/shared/src/capabilities/setting-keys.ts');
  const block = extractBlock(source, 'export const SETTING_KEY_ALIASES', '\n};');
  const aliases = [];
  for (const match of block.matchAll(
    /'((?:app|voice):[\w]+)'\s*:\s*\{\s*domain:\s*'(app|voice)',\s*key:\s*'([\w]+)'\s*\}/g,
  )) {
    aliases.push({ alias: match[1], domain: match[2], key: match[3] });
  }
  return aliases;
}

function main() {
  const errors = [];
  const { appKeys, voiceKeys } = loadSettingKeys();
  const { capabilityIds, packIds, fixActionIds } = loadTypeLists();
  const capabilities = loadCapabilities();
  const packs = loadPacks();
  const fixActions = loadFixActions();
  const aliases = loadAliases();

  if (appKeys.size < 30) errors.push('未解析到足够的 AppSettings 默认键（settings-defaults/settings schema 格式可能已变化）');
  if (voiceKeys.size < 20) errors.push('未解析到足够的 VoiceSettings 默认键（voice schema 格式可能已变化）');
  if (capabilities.length < 10) errors.push(`能力清单解析数量异常：${capabilities.length}`);
  if (packs.length < 3) errors.push(`傻瓜包解析数量异常：${packs.length}`);
  if (fixActions.length < 5) errors.push(`修复动作解析数量异常：${fixActions.length}`);

  const hasKey = (binding) =>
    binding.domain === 'app' ? appKeys.has(binding.key) : voiceKeys.has(binding.key);
  const capabilitySet = new Set(capabilityIds);
  const packSet = new Set(packIds);
  const actionSet = new Set(fixActionIds);
  const definedIds = new Set();

  for (const capability of capabilities) {
    if (!capabilitySet.has(capability.id)) errors.push(`能力 ${capability.id} 未登记在 CAPABILITY_IDS`);
    if (definedIds.has(capability.id)) errors.push(`能力 ${capability.id} 重复定义`);
    definedIds.add(capability.id);

    const ownedSet = new Set(capability.owned.map((item) => `${item.domain}:${item.key}`));
    for (const binding of capability.owned) {
      if (!hasKey(binding)) {
        errors.push(`能力 ${capability.id} 引用了不存在的设置字段：${binding.domain}:${binding.key}`);
      }
    }
    if (capability.hasEnabledBy && capability.enabledFields.length === 0) {
      errors.push(`能力 ${capability.id} 的 enabledBy 未声明任何字段`);
    }
    if (capability.hasEnabledBy && !['all', 'any'].includes(capability.enableMode ?? '')) {
      errors.push(`能力 ${capability.id} 的 enabledBy.mode 必须是 all 或 any`);
    }
    for (const target of capability.targets) {
      if (!hasKey(target)) {
        errors.push(`能力 ${capability.id} packTargets 引用了不存在的设置字段：${target.domain}:${target.key}`);
      }
      if (!ownedSet.has(`${target.domain}:${target.key}`)) {
        errors.push(`能力 ${capability.id} packTargets 写入未登记字段：${target.domain}:${target.key}`);
      }
    }
    for (const dep of capability.dependsOn) {
      if (!capabilitySet.has(dep)) errors.push(`能力 ${capability.id} dependsOn 悬空引用：${dep}`);
    }
    for (const action of capability.fixActions) {
      if (!actionSet.has(action)) errors.push(`能力 ${capability.id} fixActions 悬空引用：${action}`);
    }
  }

  for (const id of capabilityIds) {
    if (!definedIds.has(id)) errors.push(`CAPABILITY_IDS 中的能力缺少定义：${id}`);
  }

  for (const pack of packs) {
    if (!packSet.has(pack.id)) errors.push(`傻瓜包 ${pack.id} 未登记在 CAPABILITY_PACK_IDS`);
    if (!Number.isInteger(pack.version) || pack.version <= 0) {
      errors.push(`傻瓜包 ${pack.id} version 必须为正整数`);
    }
    if (pack.includes.length === 0) errors.push(`傻瓜包 ${pack.id} includes 为空`);
    for (const included of pack.includes) {
      if (!capabilitySet.has(included)) errors.push(`傻瓜包 ${pack.id} includes 悬空引用：${included}`);
    }
  }
  for (const id of packIds) {
    if (!packs.some((pack) => pack.id === id)) errors.push(`CAPABILITY_PACK_IDS 中的包缺少定义：${id}`);
  }

  const actionMap = new Map(fixActions.map((action) => [action.id, action]));
  for (const action of fixActions) {
    if (!actionSet.has(action.id)) errors.push(`修复动作 ${action.id} 未登记在 FIX_ACTION_IDS`);
    if (action.targets.length === 0) errors.push(`修复动作 ${action.id} 缺少 targets`);
    for (const target of action.targets) {
      if (!capabilitySet.has(target)) errors.push(`修复动作 ${action.id} targets 悬空引用：${target}`);
    }
  }
  for (const id of fixActionIds) {
    if (!actionMap.has(id)) errors.push(`FIX_ACTION_IDS 中的动作缺少定义：${id}`);
  }
  for (const capability of capabilities) {
    for (const actionId of capability.fixActions) {
      const action = actionMap.get(actionId);
      if (action && !action.targets.includes(capability.id)) {
        errors.push(`能力 ${capability.id} 声明的修复动作 ${actionId} 未把该能力列入 targets`);
      }
    }
    for (const action of fixActions) {
      if (action.targets.includes(capability.id) && !capability.fixActions.includes(action.id)) {
        errors.push(`修复动作 ${action.id} 列入能力 ${capability.id}，但能力未声明该动作`);
      }
    }
  }

  for (const alias of aliases) {
    if (!hasKey({ domain: alias.domain, key: alias.key })) {
      errors.push(`设置别名 ${alias.alias} 目标不存在：${alias.domain}:${alias.key}`);
    }
  }

  if (errors.length > 0) {
    console.error(`\n能力清单门禁失败（${errors.length} 项）：`);
    for (const error of errors) console.error(`  - ${error}`);
    console.error('\n处理：同步更新 packages/shared/src/capabilities（含版本/别名）与默认设置后再提交。');
    process.exit(1);
  }

  console.log(
    `能力清单门禁通过：${capabilities.length} 个能力 / ${packs.length} 个傻瓜包 / ${fixActions.length} 个修复动作 / ${aliases.length} 条别名；设置字段与 schema/defaults 对齐。`,
  );
}

main();
