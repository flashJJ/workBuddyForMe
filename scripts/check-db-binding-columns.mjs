#!/usr/bin/env node
/**
 * v7.70 ARC-01：原生 SQL 绑定列扫描门禁。
 *
 * 扫描 dbScan.roots 生产代码的 SQL 字符串字面量，提取绑定类列名（*_model_id / *_assistant_id /
 * *_knowledge_base_id / *_skill_names / *_card_ids，以及 model_id、assistant_id、knowledge_base_id、
 * skill_names、self_key、provider_id 等裸列名），要求每列在 scripts/.reference-registry.json 的
 * dbScan.columns 登记：group 指向 cleanupGroups，或 nonBinding 显式说明非引用列。
 * 未登记列、登记陈旧列（登记后不再出现）、未知 cleanup 组、空理由/同时登记均失败。
 *
 * 用法：
 *   node scripts/check-db-binding-columns.mjs
 *   node scripts/check-db-binding-columns.mjs --list
 *   node scripts/check-db-binding-columns.mjs --self-test
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_REL = 'scripts/.reference-registry.json';
const SQL_LITERAL_RE = /`([^`]*)`|'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g;
const SQL_KEYWORD_RE = /\b(?:SELECT|INSERT|UPDATE|DELETE)\b/i;
/** 绑定类列名候选（宽于登记表，覆盖 *_model_id/_assistant_id/_knowledge_base_id/_skill_names/_card_ids 及裸列名）。 */
const BINDING_COLUMN_RE =
  /\b((?:[a-z][a-z0-9_]*(?:_model_id|_model_ids|_assistant_id|_assistant_ids|_knowledge_base_id|_knowledge_base_ids|_skill_names|_card_ids))|model_id|model_ids|assistant_id|assistant_ids|knowledge_base_id|knowledge_base_ids|skill_names|self_key|provider_id)\b/g;

function isTestFile(file) {
  return /__tests__|\.test\.|\.spec\.|__mocks__/.test(file);
}

function walkTs(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next' || entry.name === 'coverage') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTs(full, acc);
    else if (/\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name) && !isTestFile(full)) acc.push(full);
  }
  return acc;
}

/** 从一段 SQL 文本提取绑定列（去重、按出现顺序）。 */
export function extractBindingColumns(sql) {
  return [...new Set([...sql.matchAll(new RegExp(BINDING_COLUMN_RE.source, 'g'))].map((match) => match[1]))];
}

/** 扫描 roots 下生产文件的 SQL 字符串字面量，返回 { columns: Map<列, Set<文件:行>>, sqlStrings }。 */
export function scanSqlBindingColumns(root, roots) {
  const columns = new Map();
  let sqlStrings = 0;
  for (const relRoot of roots) {
    for (const file of walkTs(path.join(root, relRoot))) {
      const text = fs.readFileSync(file, 'utf8');
      const re = new RegExp(SQL_LITERAL_RE.source, 'g');
      let match;
      while ((match = re.exec(text))) {
        const sql = match[1] ?? match[2] ?? match[3] ?? '';
        if (!SQL_KEYWORD_RE.test(sql)) continue;
        sqlStrings += 1;
        const found = extractBindingColumns(sql);
        if (found.length === 0) continue;
        const line = text.slice(0, match.index).split('\n').length;
        const rel = path.relative(root, file).split(path.sep).join('/');
        for (const column of found) {
          if (!columns.has(column)) columns.set(column, new Set());
          columns.get(column).add(`${rel}:${line}`);
        }
      }
    }
  }
  return { columns, sqlStrings };
}

/** 纯分类校验：found 为 Map<列, Set<位置>>，返回 { errors, boundColumns, exemptColumns }。 */
export function classifyDbBindingColumns(found, dbScan, cleanupGroups) {
  const errors = [];
  const columns = dbScan?.columns;
  if (!columns || typeof columns !== 'object' || Array.isArray(columns)) {
    return { errors: ['registry 缺少 dbScan.columns'], boundColumns: 0, exemptColumns: 0 };
  }
  const hasOwn = (object, key) => Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
  for (const [column, entry] of Object.entries(columns)) {
    const hasGroup = typeof entry?.group === 'string' && entry.group.trim() !== '';
    const hasExempt = typeof entry?.nonBinding === 'string' && entry.nonBinding.trim() !== '';
    if (!hasGroup && !hasExempt) {
      errors.push(`SQL 绑定列 ${column} 须登记 cleanup group 或 nonBinding 理由`);
    } else if (hasGroup && hasExempt) {
      errors.push(`SQL 绑定列 ${column} 不能同时登记 group 与 nonBinding`);
    } else if (hasGroup && !hasOwn(cleanupGroups, entry.group)) {
      errors.push(`SQL 绑定列 ${column} 引用了不存在的 cleanup 组：${entry.group}`);
    }
  }
  for (const [column, locations] of found) {
    if (hasOwn(columns, column)) continue;
    const sample = [...locations].slice(0, 3).join(', ');
    errors.push(`未登记的 SQL 绑定列：${column}（${sample}${locations.size > 3 ? ' 等' : ''}）`);
  }
  for (const column of Object.keys(columns)) {
    if (!found.has(column)) errors.push(`登记陈旧：SQL 绑定列 ${column} 未再出现在原生 SQL 字符串中`);
  }
  const entries = Object.values(columns);
  return {
    errors,
    boundColumns: entries.filter((entry) => typeof entry?.group === 'string' && entry.group.trim() !== '').length,
    exemptColumns: entries.filter((entry) => typeof entry?.nonBinding === 'string' && entry.nonBinding.trim() !== '').length,
  };
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`db-binding-columns 自测失败：${message}`);
  };
  const extracted = extractBindingColumns('INSERT INTO conversations(id, assistant_id, model_id, knowledge_base_id) VALUES (?,?,?,?)');
  check(
    ['assistant_id', 'model_id', 'knowledge_base_id'].every((column) => extracted.includes(column)) && extracted.length === 3,
    `SQL 绑定列提取应只含 3 个绑定列，实际 ${extracted.join(',')}`,
  );
  check(extractBindingColumns('SELECT id, title FROM conversations WHERE id = ?').length === 0, '非绑定列不应命中');
  const cleanupGroups = { assistantReferences: {}, modelReferences: {} };
  const baseDbScan = {
    columns: {
      assistant_id: { group: 'assistantReferences' },
      model_id: { group: 'modelReferences' },
      provider_id: { nonBinding: '主数据归属列' },
    },
  };
  const baseFound = new Map([
    ['assistant_id', new Set(['a:1'])],
    ['model_id', new Set(['a:2'])],
    ['provider_id', new Set(['b:9'])],
  ]);
  check(classifyDbBindingColumns(baseFound, baseDbScan, cleanupGroups).errors.length === 0, '已登记列应通过');
  check(
    classifyDbBindingColumns(
      new Map([...baseFound, ['avatar_model_id', new Set(['c:3'])]]),
      baseDbScan,
      cleanupGroups,
    ).errors.some((error) => error.includes('未登记的 SQL 绑定列：avatar_model_id')),
    '应检出未登记绑定列',
  );
  check(
    classifyDbBindingColumns(baseFound, { columns: { ...baseDbScan.columns, skill_names: { group: 'modelReferences' } } }, cleanupGroups).errors.some((error) =>
      error.includes('登记陈旧：SQL 绑定列 skill_names'),
    ),
    '应检出登记陈旧列',
  );
  check(
    classifyDbBindingColumns(baseFound, { columns: { ...baseDbScan.columns, assistant_id: { group: 'nope' } } }, cleanupGroups).errors.some((error) =>
      error.includes('不存在的 cleanup 组'),
    ),
    '应检出未知 cleanup 组',
  );
  check(
    classifyDbBindingColumns(baseFound, { columns: { ...baseDbScan.columns, provider_id: { nonBinding: '' } } }, cleanupGroups).errors.some((error) =>
      error.includes('须登记 cleanup group 或 nonBinding 理由'),
    ),
    '应检出空 nonBinding 理由',
  );
  check(
    classifyDbBindingColumns(baseFound, { columns: { ...baseDbScan.columns, provider_id: { group: 'modelReferences', nonBinding: 'x' } } }, cleanupGroups).errors.some((error) =>
      error.includes('不能同时登记'),
    ),
    '应检出 group 与 nonBinding 同时登记',
  );
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-db-scan-'));
  try {
    fs.mkdirSync(path.join(tempRoot, 'src', '__tests__'), { recursive: true });
    fs.writeFileSync(
      path.join(tempRoot, 'src', 'sample.ts'),
      "const sql = `INSERT INTO conversations(id, assistant_id, model_id) VALUES (?,?,?)`;\n",
      'utf8',
    );
    fs.writeFileSync(
      path.join(tempRoot, 'src', '__tests__', 'skip.ts'),
      "const sql = `SELECT avatar_model_id FROM settings`;\n",
      'utf8',
    );
    fs.writeFileSync(
      path.join(tempRoot, 'src', 'sample.test.ts'),
      "const sql = `SELECT skill_names FROM assistants`;\n",
      'utf8',
    );
    const scanned = scanSqlBindingColumns(tempRoot, ['src']);
    check(scanned.columns.has('assistant_id') && scanned.columns.has('model_id'), '扫描应命中 assistant_id/model_id');
    check(!scanned.columns.has('avatar_model_id') && !scanned.columns.has('skill_names'), '测试文件应被排除');
    check(scanned.sqlStrings === 1, `SQL 字符串计数应为 1，实际 ${scanned.sqlStrings}`);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  console.log('db-binding-columns 自测通过（提取/未登记/陈旧/未知清理组/nonBinding 校验/测试文件排除）');
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const registryPath = path.join(ROOT, REGISTRY_REL);
  if (!fs.existsSync(registryPath)) {
    console.error(`缺少 ${REGISTRY_REL}；先建立引用字段登记表`);
    process.exit(2);
  }
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const dbScan = registry.dbScan;
  const roots = dbScan?.roots;
  if (!Array.isArray(roots) || roots.length === 0) {
    console.error('registry 缺少 dbScan.roots；请登记扫描根目录');
    process.exit(2);
  }
  const missingRoot = roots.find((relRoot) => !fs.existsSync(path.join(ROOT, relRoot)));
  if (missingRoot) {
    console.error(`dbScan.roots 指向不存在的目录：${missingRoot}`);
    process.exit(2);
  }
  const scanned = scanSqlBindingColumns(ROOT, roots);
  const result = classifyDbBindingColumns(scanned.columns, dbScan, registry.cleanupGroups);
  if (process.argv.includes('--list')) {
    for (const [column, locations] of [...scanned.columns.entries()].sort()) {
      const entry = dbScan.columns?.[column];
      const tag = entry ? (entry.group ? `cleanup:${entry.group}` : 'nonBinding') : 'UNREGISTERED';
      console.log(`${column} :: ${tag} :: hits=${locations.size}（${[...locations].slice(0, 2).join(', ')}）`);
    }
  }
  if (result.errors.length > 0) {
    console.error('db-binding-columns 门禁失败（ARC-01）：原生 SQL 绑定列与登记表不一致');
    for (const error of result.errors) console.error(`  - ${error}`);
    console.error('处理：在 scripts/.reference-registry.json 的 dbScan.columns 登记 cleanup 组或 nonBinding 理由；清理后陈旧登记须移除。');
    process.exit(1);
  }
  console.log(
    `db-binding-columns check: PASS（扫描 SQL 字符串 ${scanned.sqlStrings} 段；绑定列 ${scanned.columns.size} 个均在 dbScan.columns 登记：` +
      `cleanup 组 ${result.boundColumns} / 非绑定豁免 ${result.exemptColumns}；roots ${roots.length}）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
