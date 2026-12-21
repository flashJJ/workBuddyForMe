// 知识索引受控词表加载与校验（零第三方依赖）。
import fs from 'node:fs';
import path from 'node:path';

export const TAXONOMY_REL = 'docs/knowledge/taxonomy.json';
export const INDEX_REL = 'docs/knowledge/index.json';
export const MAP_REL = 'docs/knowledge/map.md';

const GROUPS = ['categories', 'tags', 'domainTags'];
const VOCAB_STATUSES = new Set(['active', 'deprecated']);
const APPLICABLES = new Set(['category', 'tag', 'both']);

export function taxonomyPath(root) {
  return path.join(root, TAXONOMY_REL);
}

export function loadTaxonomy(root) {
  const file = taxonomyPath(root);
  if (!fs.existsSync(file)) throw new Error(`缺少词表：${TAXONOMY_REL}（先创建或执行 expand）`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`词表 JSON 解析失败：${TAXONOMY_REL}：${error.message}`);
  }
}

function checkGroup(tax, group, errors) {
  const list = tax[group];
  if (!Array.isArray(list) || list.length === 0) {
    errors.push(`taxonomy.${group}: 必须是非空数组`);
    return;
  }
  const seen = new Set();
  list.forEach((item, index) => {
    const where = `taxonomy.${group}[${index}]`;
    for (const field of ['id', 'displayName', 'definition', 'boundary']) {
      if (typeof item?.[field] !== 'string' || !item[field].trim()) errors.push(`${where}: 缺少 ${field}`);
    }
    if (typeof item?.id === 'string') {
      if (seen.has(item.id)) errors.push(`${where}: 重复 id「${item.id}」`);
      seen.add(item.id);
    }
    if (!VOCAB_STATUSES.has(item?.status)) errors.push(`${where}: status 非法（${item?.status}）`);
    if (item?.applicableTo !== undefined && !APPLICABLES.has(item.applicableTo)) {
      errors.push(`${where}: applicableTo 非法（${item.applicableTo}）`);
    }
  });
}

export function validateTaxonomy(tax) {
  const errors = [];
  if (!tax || typeof tax !== 'object' || Array.isArray(tax)) return ['taxonomy: 顶层必须是对象'];
  if (tax.schemaVersion !== '1.0') errors.push(`taxonomy.schemaVersion 必须为 "1.0"（当前 ${tax.schemaVersion}）`);
  if (typeof tax.version !== 'string' || !tax.version.trim()) errors.push('taxonomy.version 必须是非空字符串');
  if (typeof tax.updatedAt !== 'string' || !tax.updatedAt.trim()) errors.push('taxonomy.updatedAt 必须是非空字符串');
  for (const group of GROUPS) checkGroup(tax, group, errors);
  return errors;
}

export function buildVocab(tax) {
  const categories = new Set();
  const tags = new Set();
  const domainTags = new Set();
  for (const item of tax?.categories || []) {
    if (item.status !== 'active') continue;
    const mode = item.applicableTo || 'category';
    if (mode === 'category' || mode === 'both') categories.add(item.id);
    if (mode === 'tag' || mode === 'both') tags.add(item.id);
  }
  for (const item of tax?.tags || []) {
    if (item.status === 'active') tags.add(item.id);
  }
  for (const item of tax?.domainTags || []) {
    if (item.status === 'active') domainTags.add(item.id);
  }
  return { categories, tags, domainTags };
}

export function categoryOrder(tax) {
  return (tax?.categories || []).filter((item) => item.status === 'active').map((item) => item.id);
}
