#!/usr/bin/env node
/**
 * v7.70 ARC-01：shared 契约引用字段覆盖门禁。
 *
 * 扫描 packages/shared/src 下 schemas/types/capability-scope/chat-context/api 的
 * 持久化绑定类引用字段；每个字段必须在 scripts/.reference-registry.json 登记：
 * - cleanup 组：校验清理符号真实导出 + 对应测试文件存在；
 * - derived / runtime / event / request / artifact-manifest：显式非持久化分类与理由；
 * - 新增未登记字段、登记陈旧字段、清理符号/测试缺失 → exit 1。
 *
 * 用法：
 *   node scripts/check-reference-coverage.mjs [--root <dir>] [--list]
 *   node scripts/check-reference-coverage.mjs --self-test
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_REL = 'scripts/.reference-registry.json';
const NON_PERSISTENT = new Set(['derived', 'runtime', 'event', 'request', 'artifact-manifest']);

/** 与 registry 一起演进的窄口径扫描：模型/形象/知识库/技能/助手/卡等绑定字段。 */
const FIELD_RE =
  /^\s*(?:readonly\s+)?(modelId|modelIds|skillNames|knowledgeBaseIds|[A-Za-z][A-Za-z0-9_]*(?:ModelId|ModelIds|AvatarModelId|AssistantId|AssistantIds|KnowledgeBaseId|KnowledgeBaseIds|SkillNames|McpServerId|McpServerIds|ProviderId|ProviderIds|ProjectId|ProjectIds|CardId|CardIds))\s*[?:]/;

function walkTs(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTs(full, acc);
    else if (/\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

/** 返回 Map<字段, 出现文件集合>（按行首属性声明匹配，避免匹配普通代码调用）。 */
export function scanReferenceFields(root, roots) {
  const fields = new Map();
  for (const relRoot of roots) {
    const absRoot = path.join(root, relRoot);
    for (const file of walkTs(absRoot)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const match = FIELD_RE.exec(line);
        if (!match) continue;
        const field = match[1];
        if (!fields.has(field)) fields.set(field, new Set());
        fields.get(field).add(path.relative(root, file).split(path.sep).join('/'));
      }
    }
  }
  return fields;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function exportExists(root, ref) {
  const [relFile, symbol] = ref.split('#');
  if (!relFile || !symbol) return `清理引用格式应为 <path>#<export>：${ref}`;
  const file = path.join(root, relFile);
  if (!fs.existsSync(file)) return `清理文件不存在：${relFile}`;
  const text = fs.readFileSync(file, 'utf8');
  const direct = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${escapeRegExp(symbol)}\\b`);
  const reExport = new RegExp(`export\\s*\\{[^}]*\\b${escapeRegExp(symbol)}\\b[^}]*\\}`);
  if (!direct.test(text) && !reExport.test(text)) return `清理导出不存在：${relFile}#${symbol}`;
  return null;
}

/** 备份归一函数必须真的在恢复流程（backup/restore 非测试源码）中被调用 */
function symbolInvokedInRestore(root, symbol) {
  const dir = path.join(root, 'packages', 'core', 'src', 'backup', 'restore');
  if (!fs.existsSync(dir)) return false;
  const re = new RegExp(`\\b${escapeRegExp(symbol)}\\b`);
  return walkTs(dir).some((file) => re.test(fs.readFileSync(file, 'utf8')));
}

/** 校验 registry 与扫描面；返回 errors / stats，不直接退出（供 self-test 使用）。 */
export function validateReferenceCoverage(root, registry) {
  const errors = [];
  const roots = registry?.scan?.roots;
  if (!Array.isArray(roots) || roots.length === 0) {
    return { errors: ['registry 缺少 scan.roots'], fields: new Map(), cleanupFields: 0, exemptFields: 0 };
  }
  const fields = scanReferenceFields(root, roots);
  const declared = registry.fields ?? {};
  const groups = registry.cleanupGroups ?? {};
  const declaredNames = Object.keys(declared);

  for (const name of declaredNames) {
    if (!fields.has(name)) errors.push(`登记陈旧：字段 ${name} 已不在扫描面中，请移除或更新 registry`);
  }

  let cleanupFields = 0;
  let exemptFields = 0;
  const usedGroups = new Set();
  for (const name of [...fields.keys()].sort()) {
    const entry = declared[name];
    if (!entry) {
      const files = [...fields.get(name)].slice(0, 2).join(', ');
      errors.push(`未登记引用字段：${name}（${files}${fields.get(name).size > 2 ? ' 等' : ''}）`);
      continue;
    }
    if (typeof entry.group === 'string') {
      if (!groups[entry.group]) {
        errors.push(`字段 ${name} 引用了不存在的 cleanup 组：${entry.group}`);
        continue;
      }
      usedGroups.add(entry.group);
      cleanupFields += 1;
      continue;
    }
    if (!NON_PERSISTENT.has(entry.coverage)) {
      errors.push(`字段 ${name} 需要 group 或显式非持久化 coverage（${[...NON_PERSISTENT].join('/')}）`);
      continue;
    }
    if (typeof entry.note !== 'string' || entry.note.trim().length === 0) {
      errors.push(`字段 ${name} 标记为 ${entry.coverage}，但没有登记 note 理由`);
      continue;
    }
    exemptFields += 1;
  }

  for (const [groupName, group] of Object.entries(groups)) {
    if (!usedGroups.has(groupName)) errors.push(`cleanup 组未被任何字段引用：${groupName}`);
    if (!group || typeof group.storage !== 'string' || group.storage.trim().length === 0) {
      errors.push(`cleanup 组 ${groupName} 缺少 storage 说明`);
    }
    const cleanup = Array.isArray(group?.cleanup) ? group.cleanup : [];
    const tests = Array.isArray(group?.tests) ? group.tests : [];
    if (cleanup.length === 0) errors.push(`cleanup 组 ${groupName} 缺少 cleanup 引用`);
    if (tests.length === 0) errors.push(`cleanup 组 ${groupName} 缺少测试路径`);
    for (const ref of cleanup) {
      const message = exportExists(root, ref);
      if (message) errors.push(`cleanup 组 ${groupName}：${message}`);
    }
    for (const testPath of tests) {
      if (typeof testPath !== 'string' || !fs.existsSync(path.join(root, testPath))) {
        errors.push(`cleanup 组 ${groupName}：测试文件不存在：${testPath}`);
      }
    }
    // v7.70 ARC-01：备份归一映射（backup 引用须导出真实存在且在恢复流程被调用；或 backupNote 说明保留理由）
    const backup = Array.isArray(group?.backup) ? group.backup : [];
    const backupNote = typeof group?.backupNote === 'string' ? group.backupNote.trim() : '';
    const backupTests = Array.isArray(group?.backupTests) ? group.backupTests : [];
    if (backup.length === 0 && !backupNote) {
      errors.push(`cleanup 组 ${groupName} 缺少备份归一映射（backup 引用或 backupNote 说明）`);
    }
    if (backup.length > 0 && backupTests.length === 0) {
      errors.push(`cleanup 组 ${groupName} 有 backup 引用但缺少 backupTests`);
    }
    for (const ref of backup) {
      const message = exportExists(root, ref);
      if (message) {
        errors.push(`cleanup 组 ${groupName} 备份归一：${message}`);
        continue;
      }
      const symbol = ref.split('#')[1];
      if (!symbolInvokedInRestore(root, symbol)) {
        errors.push(`cleanup 组 ${groupName} 备份归一函数未被恢复流程调用：${symbol}`);
      }
    }
    for (const testPath of backupTests) {
      if (typeof testPath !== 'string' || !fs.existsSync(path.join(root, testPath))) {
        errors.push(`cleanup 组 ${groupName}：备份归一测试文件不存在：${testPath}`);
      }
    }
  }

  return { errors, fields, cleanupFields, exemptFields };
}

function selfTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-refcov-'));
  const write = (rel, content) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  };
  try {
    write(
      'packages/shared/src/schemas/sample.ts',
      ['export interface Sample {', '  modelId: string;', '  brandNewModelId: string;', '}'].join('\n'),
    );
    write(
      'packages/core/src/services/settings/model-reference-cleanup.ts',
      'export function clearDefaultModelReferences(): void {}\nexport function repairDanglingModelReferences(): void {}\n',
    );
    write('packages/core/src/services/provider/model-reference-cleanup.test.ts', '// fixture\n');
    write(
      'packages/core/src/backup/restore/restore-extracted.ts',
      'import { repairDanglingModelReferences } from "../../services/settings/model-reference-cleanup";\nexport function run() { repairDanglingModelReferences(); }\n',
    );
    write('packages/core/src/backup/restore/restore-model-refs.test.ts', '// fixture\n');
    const base = {
      scan: { roots: ['packages/shared/src/schemas'] },
      cleanupGroups: {
        models: {
          storage: 'settings / plans',
          cleanup: ['packages/core/src/services/settings/model-reference-cleanup.ts#clearDefaultModelReferences'],
          tests: ['packages/core/src/services/provider/model-reference-cleanup.test.ts'],
          backup: ['packages/core/src/services/settings/model-reference-cleanup.ts#repairDanglingModelReferences'],
          backupTests: ['packages/core/src/backup/restore/restore-model-refs.test.ts'],
        },
      },
      fields: {
        modelId: { group: 'models' },
        brandNewModelId: { coverage: 'derived', note: 'fixture derived' },
      },
    };
    const expectError = (registry, patterns) => {
      const result = validateReferenceCoverage(root, registry);
      for (const pattern of patterns) {
        if (!result.errors.some((error) => pattern.test(error))) {
          throw new Error(`self-test 期望错误 ${pattern}，实际：${result.errors.join(' | ') || '(无)'}`);
        }
      }
    };
    const pass = validateReferenceCoverage(root, base);
    if (pass.errors.length > 0) throw new Error(`self-test 基线应通过：${pass.errors.join(' | ')}`);

    const { brandNewModelId: _removed, ...withoutNew } = base.fields;
    expectError({ ...base, fields: withoutNew }, [/未登记引用字段：brandNewModelId/]);
    expectError({ ...base, fields: { ...base.fields, oldModelId: { coverage: 'derived', note: 'stale' } } }, [/登记陈旧：字段 oldModelId/]);
    expectError(
      {
        ...base,
        cleanupGroups: { models: { ...base.cleanupGroups.models, cleanup: ['packages/core/src/services/settings/model-reference-cleanup.ts#missingSymbol'] } },
      },
      [/清理导出不存在/],
    );
    expectError(
      { ...base, cleanupGroups: { models: { ...base.cleanupGroups.models, tests: ['packages/core/src/nope.test.ts'] } } },
      [/测试文件不存在/],
    );
    const { backup: _backup, backupTests: _backupTests, ...groupWithoutBackup } = base.cleanupGroups.models;
    expectError({ ...base, cleanupGroups: { models: groupWithoutBackup } }, [/缺少备份归一映射/]);
    expectError(
      {
        ...base,
        cleanupGroups: {
          models: {
            ...base.cleanupGroups.models,
            backup: ['packages/core/src/services/settings/model-reference-cleanup.ts#missingBackupSymbol'],
          },
        },
      },
      [/备份归一：清理导出不存在/],
    );
    expectError(
      {
        ...base,
        cleanupGroups: {
          models: {
            ...base.cleanupGroups.models,
            backup: ['packages/core/src/services/settings/model-reference-cleanup.ts#clearDefaultModelReferences'],
          },
        },
      },
      [/备份归一函数未被恢复流程调用/],
    );
    expectError(
      {
        ...base,
        cleanupGroups: {
          models: { ...base.cleanupGroups.models, backupTests: ['packages/core/src/nope-backup.test.ts'] },
        },
      },
      [/备份归一测试文件不存在/],
    );
    console.log('reference-coverage self-test 通过（缺失登记/陈旧字段/清理导出/测试路径/备份归一映射）');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : ROOT;
  const registryPath = path.join(root, REGISTRY_REL);
  if (!fs.existsSync(registryPath)) {
    console.error(`缺少 ${REGISTRY_REL}；先建立引用字段登记表`);
    process.exit(2);
  }
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const result = validateReferenceCoverage(root, registry);
  if (process.argv.includes('--list')) {
    for (const name of [...result.fields.keys()].sort()) {
      const entry = registry.fields?.[name];
      console.log(`${name} :: ${entry ? (entry.group ? `cleanup:${entry.group}` : entry.coverage) : 'UNREGISTERED'}`);
    }
  }
  if (result.errors.length > 0) {
    console.error('reference-coverage 门禁失败（ARC-01）：');
    for (const error of result.errors) console.error(`  - ${error}`);
    console.error('处理：在 scripts/.reference-registry.json 登记字段（cleanup 组或显式非持久化分类），并补清理导出/测试。');
    process.exit(1);
  }
  console.log(
    `reference-coverage check: PASS（扫描字段 ${result.fields.size}，cleanup 覆盖 ${result.cleanupFields}，` +
      `非持久化豁免 ${result.exemptFields}，清理导出/测试路径与备份归一映射均存在）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
