// 索引文件读写（零第三方依赖）。
import fs from 'node:fs';
import path from 'node:path';
import { INDEX_REL } from './taxonomy.mjs';

export function indexFile(root) {
  return path.join(root, INDEX_REL);
}

export function loadIndex(root, { allowMissing = false } = {}) {
  const file = indexFile(root);
  if (!fs.existsSync(file)) {
    if (allowMissing) return null;
    throw new Error(`缺少索引：${INDEX_REL}（先执行 expand 或创建索引）`);
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`索引 JSON 解析失败：${INDEX_REL}：${error.message}`);
  }
}

export function sortEntries(entries) {
  return [...entries].sort((a, b) => String(a.path).localeCompare(String(b.path), 'en'));
}

export function saveIndex(root, index) {
  const next = { ...index, entries: sortEntries(index.entries || []) };
  fs.writeFileSync(indexFile(root), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}
