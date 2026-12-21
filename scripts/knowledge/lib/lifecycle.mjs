// 生命周期变更：expand（幂等补缺口）与 refresh（重算哈希）。
import fs from 'node:fs';
import path from 'node:path';
import { inferEntry, scanDocs, sha256Of } from './infer.mjs';
import { loadIndex, saveIndex } from './index-store.mjs';
import { buildVocab, categoryOrder } from './taxonomy.mjs';

export function expandIndex(root, tax) {
  const vocab = buildVocab(tax);
  const order = categoryOrder(tax);
  const existing = loadIndex(root, { allowMissing: true }) || {
    schemaVersion: '1.0',
    taxonomyVersion: tax.version,
    generatedAt: new Date().toISOString(),
    entries: [],
  };
  if (!Array.isArray(existing.entries)) throw new Error('index: entries 必须是数组');
  const byPath = new Map(existing.entries.map((entry) => [entry.path, entry]));
  const covered = scanDocs(root);
  let added = 0;
  for (const rel of covered) {
    if (byPath.has(rel)) continue;
    const entry = inferEntry(root, rel, tax, vocab, order);
    existing.entries.push(entry);
    byPath.set(rel, entry);
    added += 1;
  }
  if (added === 0) return { added: 0, changed: false, entries: existing.entries.length };
  existing.taxonomyVersion = tax.version;
  existing.generatedAt = new Date().toISOString();
  saveIndex(root, existing);
  return { added, changed: true, entries: existing.entries.length };
}

export function refreshIndex(root) {
  const index = loadIndex(root);
  if (!Array.isArray(index.entries)) throw new Error('index: entries 必须是数组');
  let changed = 0;
  const orphans = [];
  for (const entry of index.entries) {
    const typeError = typeof entry?.path !== 'string' || !entry.path || entry.path.includes('..') || path.isAbsolute(entry.path);
    if (typeError) continue;
    const file = path.join(root, entry.path);
    if (!fs.existsSync(file)) {
      orphans.push(entry.path);
      continue;
    }
    const hash = `sha256:${sha256Of(fs.readFileSync(file, 'utf8'))}`;
    if (entry.sourceHash !== hash) {
      entry.sourceHash = hash;
      changed += 1;
    }
  }
  if (changed > 0) {
    index.generatedAt = new Date().toISOString();
    saveIndex(root, index);
  }
  return { changed, orphans };
}
