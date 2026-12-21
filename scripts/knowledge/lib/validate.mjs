// 索引与覆盖契约校验（v7.15 契约 + v7.16 生命周期）。
import fs from 'node:fs';
import path from 'node:path';
import { EXCLUDED_PATHS, scanDocs, sha256Of } from './infer.mjs';
import { buildVocab, validateTaxonomy } from './taxonomy.mjs';

const KINDS = new Set(['plan', 'spec', 'tasks', 'roadmap', 'wiki', 'film', 'evidence', 'doc']);
const STATUSES = new Set(['active', 'delivered', 'historical', 'archived', 'deprecated', 'template']);
const REQUIRED = ['id', 'kind', 'path', 'title', 'category', 'tags', 'summary', 'status', 'sourceHash'];
const PLACEHOLDER = /^(待补|todo|tbd)$/i;

export function evaluate(root, tax, index) {
  const errors = [...validateTaxonomy(tax)];
  const stats = { entries: 0, covered: 0 };
  if (!index || typeof index !== 'object' || Array.isArray(index)) {
    errors.push('index: 顶层必须是对象');
    return { errors, stats };
  }
  if (index.schemaVersion !== '1.0') errors.push(`index: schemaVersion 必须为 "1.0"（当前 ${index.schemaVersion}）`);
  if (index.taxonomyVersion !== tax?.version) {
    errors.push(`index: taxonomyVersion 与词表不一致（index=${index.taxonomyVersion} taxonomy=${tax?.version}）`);
  }
  if (!Array.isArray(index.entries)) {
    errors.push('index: entries 必须是数组');
    return { errors, stats };
  }
  const vocab = buildVocab(tax || {});
  const entries = index.entries;
  stats.entries = entries.length;
  const seenIds = new Map();
  const seenPaths = new Map();

  entries.forEach((entry, position) => {
    const where = `entry[${entry?.id || position}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`field: ${where} 必须是对象`);
      return;
    }
    for (const key of REQUIRED) {
      if (entry[key] === undefined || entry[key] === null || entry[key] === '') {
        errors.push(`field: ${where} 缺少 ${key}`);
      }
    }
    if (!KINDS.has(entry.kind)) errors.push(`kind: ${where} kind 非法（${entry.kind}）`);
    if (!STATUSES.has(entry.status)) errors.push(`status: ${where} status 非法（${entry.status}）`);
    if (typeof entry.summary === 'string') {
      const summary = entry.summary.trim();
      if (summary && (summary.length < 8 || summary.length > 400)) {
        errors.push(`summary: ${where} 摘要长度须为 8–400（当前 ${summary.length}）`);
      }
      if (PLACEHOLDER.test(summary)) errors.push(`summary_placeholder: ${where} 摘要为占位内容，需人工补写`);
    }
    if (entry.category !== undefined && !vocab.categories.has(entry.category)) {
      errors.push(`vocab: ${where} category 未登记或已废弃（${entry.category}）`);
    }
    if (!Array.isArray(entry.tags) || entry.tags.length === 0) {
      errors.push(`vocab: ${where} tags 必须是非空数组`);
    } else {
      if (new Set(entry.tags).size !== entry.tags.length) errors.push(`vocab: ${where} tags 有重复项`);
      for (const tag of entry.tags) {
        if (!vocab.tags.has(tag)) errors.push(`vocab: ${where} tag 未登记或已废弃（${tag}）`);
      }
    }
    if (entry.domainTags !== undefined) {
      if (!Array.isArray(entry.domainTags)) {
        errors.push(`vocab: ${where} domainTags 必须是数组`);
      } else {
        for (const tag of entry.domainTags) {
          if (!vocab.domainTags.has(tag)) errors.push(`vocab: ${where} domainTag 未登记（${tag}）`);
        }
      }
    }
    if (typeof entry.id === 'string') {
      if (seenIds.has(entry.id)) errors.push(`duplicate_id: ${where} id 重复（${entry.id}）`);
      seenIds.set(entry.id, position);
    }
    if (typeof entry.path !== 'string') return;
    if (seenPaths.has(entry.path)) errors.push(`duplicate_path: ${where} path 重复（${entry.path}）`);
    seenPaths.set(entry.path, position);
    if (entry.path.includes('..') || path.isAbsolute(entry.path) || entry.path.includes('\\')) {
      errors.push(`path: ${where} path 必须是仓库相对正斜杠路径（${entry.path}）`);
      return;
    }
    if (EXCLUDED_PATHS.has(entry.path)) {
      errors.push(`excluded: ${where} 生成物不得入索引（${entry.path}）`);
      return;
    }
    if (!entry.path.startsWith('docs/')) {
      errors.push(`path: ${where} path 越出覆盖根 docs/（${entry.path}）`);
      return;
    }
    if (entry.path.startsWith('docs/plan/archive/') && entry.status !== 'archived' && !entry.statusNote) {
      errors.push(`status: ${where} 归档目录条目须为 archived 或提供 statusNote（${entry.path}）`);
    }
    if (/^docs\/plan\/v[^/]+\/readme\.md$/i.test(entry.path) && ['deprecated', 'template'].includes(entry.status)) {
      errors.push(`status: ${where} 新版本计划 README 不得标为 ${entry.status}`);
    }
    const file = path.join(root, entry.path);
    if (!fs.existsSync(file)) {
      errors.push(`path: ${where} 文件不存在（${entry.path}）`);
      return;
    }
    if (typeof entry.sourceHash === 'string' && !/^sha256:[0-9a-f]{64}$/.test(entry.sourceHash)) {
      errors.push(`hash_stale: ${where} sourceHash 格式非法（${entry.sourceHash}）`);
      return;
    }
    const actual = `sha256:${sha256Of(fs.readFileSync(file, 'utf8'))}`;
    if (entry.sourceHash !== actual) {
      errors.push(`hash_stale: ${where} sourceHash 与当前内容不一致（${entry.path}），请执行 refresh 并复核摘要`);
    }
  });

  let covered = [];
  try {
    covered = scanDocs(root);
  } catch {
    covered = [];
  }
  stats.covered = covered.length;
  for (const rel of covered) {
    if (!seenPaths.has(rel)) errors.push(`missing: ${rel} 缺少索引条目`);
  }
  return { errors, stats };
}
