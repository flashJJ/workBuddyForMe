#!/usr/bin/env node
/**
 * 显式 VRMA 台账统计与再分发/审批门禁。
 *
 * 只读传入的 JSON 文件，或显式目录第一层的 *.json；无默认扫描路径。
 * 退出码：0 已完成统计（允许存在 invalid/gap）；2 参数、IO 或 JSON 输入无效。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_TARGET = 100;
const SHA256_RE = /^[0-9a-f]{64}$/;
const WRAPPER_KEYS = ['assets', 'items', 'entries', 'rows'];
const ENTRY_RECORD = Symbol('vrmaLedgerEntry');
const USAGE = `用法：node scripts/avatar/vrma-ledger.mjs <ledger.json|目录> [--target=100]

只读取显式指定的 JSON 文件，或指定目录第一层的 *.json；不会在未传参时扫描用户目录。
统计 JSON 输出到 stdout，错误和用法输出到 stderr。退出码 0 表示完成统计，2 表示输入无效。`;

const YES_LICENSE_IDS = new Set([
  'cc0',
  'cc0-1.0',
  'cc0-1.0-universal',
  'public-domain',
  'cc-by-3.0',
  'cc-by-4.0',
  'cc-by-sa-3.0',
  'cc-by-sa-4.0',
  'mit',
  'apache-2.0',
  'bsd-2-clause',
  'bsd-3-clause',
]);
const YES_VALUES = new Set(['yes', 'y', 'true', 'allowed', 'redistribution-yes']);
const NO_VALUES = new Set(['no', 'n', 'false', 'prohibited', 'not-allowed', 'redistribution-no', 'all-rights-reserved']);
const UNKNOWN_VALUES = new Set(['unknown', 'unconfirmed', 'pending', 'unclear', 'not-confirmed']);

export class LedgerInputError extends Error {}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function firstText(...values) {
  for (const value of values) {
    const result = text(value);
    if (result) return result;
  }
  return '';
}

function token(value) {
  return text(value).toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
}

function hasOwn(object, key) {
  return isRecord(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function booleanValue(value) {
  if (typeof value === 'boolean') return value;
  const normalized = token(value);
  if (['true', 'yes', 'y', '1'].includes(normalized)) return true;
  if (['false', 'no', 'n', '0'].includes(normalized)) return false;
  return undefined;
}

function normalizeTarget(value) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new LedgerInputError('--target 必须是大于等于 1 的整数');
  }
  return number;
}

export function parseCliArgs(argv) {
  let inputPath = '';
  let target = DEFAULT_TARGET;
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      help = true;
    } else if (argument.startsWith('--target=')) {
      target = normalizeTarget(argument.slice('--target='.length));
    } else if (argument === '--target') {
      index += 1;
      if (index >= argv.length) throw new LedgerInputError('--target 缺少数值');
      target = normalizeTarget(argv[index]);
    } else if (argument.startsWith('-')) {
      throw new LedgerInputError(`未知参数：${argument}`);
    } else if (inputPath) {
      throw new LedgerInputError('一次只能传入一个 ledger JSON 路径或目录');
    } else {
      inputPath = argument;
    }
  }
  if (!help && !inputPath) throw new LedgerInputError('缺少显式 ledger JSON 路径或目录');
  return { inputPath, target, help };
}

export function extractEntries(document) {
  if (Array.isArray(document)) return document;
  if (!isRecord(document)) {
    throw new LedgerInputError('ledger 顶层必须是条目数组或包含 assets/items/entries/rows 数组的对象');
  }
  const present = WRAPPER_KEYS.filter((key) => hasOwn(document, key));
  if (present.length === 0) {
    throw new LedgerInputError('ledger 缺少 assets/items/entries/rows 条目数组');
  }
  if (present.length > 1) {
    throw new LedgerInputError(`ledger 同时包含多个候选数组：${present.join(', ')}；请拆分后分别传入`);
  }
  const [key] = present;
  if (!Array.isArray(document[key])) throw new LedgerInputError(`ledger.${key} 必须是数组`);
  return document[key];
}

function normalizeHashValue(value) {
  const normalized = text(value).replace(/^sha-?256:/i, '').toLowerCase();
  return SHA256_RE.test(normalized) ? normalized : '';
}

function readHash(entry) {
  if (!isRecord(entry)) return { hash: '', reasons: ['entry-not-object'] };
  const declarations = [];
  const reasons = [];
  const add = (value, algorithm = '') => {
    if (value === undefined || value === null || text(value) === '') return;
    if (algorithm && !/^sha-?256$/i.test(algorithm)) {
      reasons.push('unsupported-checksum-algorithm');
      return;
    }
    declarations.push(value);
  };

  if (hasOwn(entry, 'sha256')) add(entry.sha256);
  if (hasOwn(entry, 'checksum')) {
    const checksum = entry.checksum;
    if (isRecord(checksum)) {
      const algorithm = firstText(checksum.algorithm, checksum.alg);
      const value = checksum.sha256 ?? checksum.value ?? checksum.hash ?? checksum.digest;
      add(value, algorithm);
    } else {
      add(checksum);
    }
  }
  if (declarations.length === 0 && reasons.length === 0) reasons.push('missing-sha256');

  const normalized = new Set();
  for (const declaration of declarations) {
    const hash = normalizeHashValue(declaration);
    if (!hash) {
      reasons.push('invalid-sha256');
    } else {
      normalized.add(hash);
    }
  }
  if (normalized.size > 1) reasons.push('conflicting-sha256');
  if (reasons.length > 0 || normalized.size !== 1) {
    return { hash: '', reasons: [...new Set(reasons.length ? reasons : ['missing-sha256'])] };
  }
  return { hash: [...normalized][0], reasons: [] };
}

function readSource(entry) {
  if (!isRecord(entry)) {
    return { source: '', sourceId: '', sourceUrl: '', author: '', sourceKey: '', complete: false, reasons: ['entry-not-object'] };
  }
  const nested = isRecord(entry.source) ? entry.source : {};
  const source = firstText(
    entry.sourceName,
    entry.provider,
    typeof entry.source === 'string' ? entry.source : '',
    nested.name,
    nested.source,
  );
  const sourceId = firstText(entry.sourceId, entry.clipId, entry.id, nested.sourceId, nested.id, nested.clipId);
  const sourceUrl = firstText(entry.sourceUrl, entry.sourceURL, nested.sourceUrl, nested.url);
  const author = firstText(entry.author, entry.artist, nested.author, nested.artist);
  const reasons = [];
  if (!source) reasons.push('missing-source');
  if (!sourceId) reasons.push('missing-source-id');
  if (!sourceUrl) reasons.push('missing-source-url');
  if (sourceUrl) {
    try {
      const url = new URL(sourceUrl);
      if (!['http:', 'https:'].includes(url.protocol)) reasons.push('invalid-source-url');
    } catch {
      reasons.push('invalid-source-url');
    }
  }
  return {
    source,
    sourceId,
    sourceUrl,
    author,
    sourceKey: source && sourceId ? `${source.toLowerCase()}\u0000${sourceId}` : '',
    complete: reasons.length === 0,
    reasons,
  };
}

function stageFlag(entry, directKey, statusKeys, positive, lifecycleKey = '') {
  if (!isRecord(entry)) return false;
  const direct = booleanValue(entry[directKey]);
  if (direct !== undefined) return direct;
  for (const key of [directKey, ...statusKeys]) {
    if (positive.has(token(entry[key]))) return true;
  }
  return Boolean(lifecycleKey && token(entry.status) === lifecycleKey);
}

function readReview(entry) {
  if (!isRecord(entry)) return { status: '', approved: false, conflict: false };
  const statuses = [entry.reviewStatus, isRecord(entry.review) ? entry.review.status : undefined]
    .map(token)
    .filter(Boolean);
  const unique = [...new Set(statuses)];
  return {
    status: unique.join('|'),
    approved: unique.length === 1 && unique[0] === 'approved',
    conflict: unique.length > 1,
  };
}

function parseLicenseValue(value) {
  if (value === undefined || value === null || text(value) === '') {
    return { state: 'missing', explicit: false, reason: '' };
  }
  if (isRecord(value)) {
    if (hasOwn(value, 'allowed')) return parseLicenseValue(value.allowed);
    if (hasOwn(value, 'status')) return parseLicenseValue(value.status);
    return { state: 'unknown', explicit: true, reason: 'unrecognized-license-object' };
  }
  const bool = booleanValue(value);
  if (bool === true) return { state: 'yes', explicit: true, reason: '' };
  if (bool === false) return { state: 'no', explicit: true, reason: '' };
  const normalized = token(value);
  if (YES_VALUES.has(normalized) || YES_LICENSE_IDS.has(normalized)) {
    return { state: 'yes', explicit: true, reason: '' };
  }
  if (NO_VALUES.has(normalized)) return { state: 'no', explicit: true, reason: '' };
  if (UNKNOWN_VALUES.has(normalized)) return { state: 'unknown', explicit: true, reason: normalized };
  return { state: 'unknown', explicit: true, reason: 'unrecognized-license' };
}

function parseLicenseId(value) {
  if (!isRecord(value)) return parseLicenseValue(value);
  const id = firstText(value.spdx, value.id, value.license, value.name, value.type);
  return id ? parseLicenseValue(id) : { state: 'missing', explicit: false, reason: '' };
}

function readLicense(entry) {
  if (!isRecord(entry)) return { state: 'missing', explicit: false, reasons: ['entry-not-object'] };
  const direct = hasOwn(entry, 'redistribution') ? parseLicenseValue(entry.redistribution) : null;
  const nested = isRecord(entry.license) && hasOwn(entry.license, 'redistribution')
    ? parseLicenseValue(entry.license.redistribution)
    : null;
  const fallback = hasOwn(entry, 'license') ? parseLicenseId(entry.license) : null;
  const decisive = [direct, nested, fallback]
    .filter((item) => item && item.state !== 'missing');
  if (decisive.length > 0) {
    const states = new Set(decisive.map((item) => item.state));
    const reasons = decisive.map((item) => item.reason).filter(Boolean);
    if (states.has('yes') && (states.has('no') || states.has('unknown'))) {
      return { state: 'unknown', explicit: true, reasons: ['conflicting-redistribution', ...reasons] };
    }
    if (states.has('yes')) return { state: 'yes', explicit: true, reasons };
    if (states.has('no')) return { state: 'no', explicit: true, reasons };
    return { state: 'unknown', explicit: true, reasons };
  }
  return { state: 'missing', explicit: false, reasons: ['missing-redistribution'] };
}

function normalizeRecord(item, index) {
  const entry = item && isRecord(item) && item[ENTRY_RECORD] ? item.entry : item;
  const hash = readHash(entry);
  const source = readSource(entry);
  const review = readReview(entry);
  const license = readLicense(entry);
  const converted = stageFlag(
    entry,
    'converted',
    ['conversionStatus'],
    new Set(['converted', 'succeeded', 'success']),
    'converted',
  );
  const loadPassed = stageFlag(entry, 'loadPassed', ['loadStatus'], new Set(['passed', 'pass', 'loaded', 'success', 'succeeded', 'load-passed']), 'load-passed');
  const dynamicPassed = stageFlag(entry, 'dynamicPassed', ['dynamicStatus'], new Set(['passed', 'pass', 'success', 'succeeded', 'dynamic-passed']), 'dynamic-passed');
  const acquired = stageFlag(
    entry,
    'acquired',
    ['downloadStatus'],
    new Set(['cached', 'downloaded', 'acquired', 'present', 'complete']),
  ) || token(entry.status) === 'acquired';
  return {
    index,
    file: item && isRecord(item) ? item.file || '' : '',
    entry,
    ...hash,
    source,
    review,
    license,
    acquired,
    converted,
    loadPassed,
    dynamicPassed,
  };
}

function groupRecords(records) {
  const parent = records.map((_, index) => index);
  const find = (index) => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    while (parent[index] !== index) {
      const next = parent[index];
      parent[index] = root;
      index = next;
    }
    return root;
  };
  const union = (left, right) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent[b] = a;
  };
  const hashes = new Map();
  const sources = new Map();
  records.forEach((record, index) => {
    if (hashes.has(record.hash)) union(index, hashes.get(record.hash));
    else hashes.set(record.hash, index);
    if (record.source.sourceKey) {
      if (sources.has(record.source.sourceKey)) union(index, sources.get(record.source.sourceKey));
      else sources.set(record.source.sourceKey, index);
    }
  });
  const groups = new Map();
  records.forEach((record, index) => {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(record);
  });
  return [...groups.values()];
}

function mergeEvidence(cluster) {
  const sourceComplete = cluster.some((record) => record.source.complete);
  const reviewStatuses = [...new Set(cluster.map((record) => record.review.status).filter(Boolean))];
  const reviewConflict = reviewStatuses.length > 1;
  const approved = reviewStatuses.length === 1 && reviewStatuses[0] === 'approved';
  const licenseStates = [...new Set(cluster.map((record) => record.license.state).filter((state) => state !== 'missing'))];
  let redistribution = 'missing';
  let licenseConflict = false;
  if (licenseStates.includes('yes')) {
    if (licenseStates.includes('no') || licenseStates.includes('unknown')) {
      redistribution = 'unknown';
      licenseConflict = true;
    } else {
      redistribution = 'yes';
    }
  } else if (licenseStates.includes('no')) {
    redistribution = 'no';
  } else if (licenseStates.includes('unknown')) {
    redistribution = 'unknown';
  }
  return {
    sourceKey: cluster[0].source.sourceKey,
    source: cluster.map((record) => record.source.source).filter(Boolean)[0] || '',
    sourceId: cluster.map((record) => record.source.sourceId).filter(Boolean)[0] || '',
    sourceUrls: [...new Set(cluster.map((record) => record.source.sourceUrl).filter(Boolean))],
    recordIndexes: cluster.map((record) => record.index),
    sourceComplete,
    reviewStatus: reviewStatuses.join('|'),
    approved: approved && !reviewConflict,
    reviewConflict,
    redistribution,
    licenseConflict,
  };
}

function buildAsset(records) {
  const hashes = [...new Set(records.map((record) => record.hash))];
  const clusters = new Map();
  for (const record of records) {
    const key = record.source.sourceKey || `record:${record.index}`;
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(record);
  }
  const evidence = [...clusters.values()].map(mergeEvidence);
  const hashConflict = hashes.length > 1;
  const acquired = records.some((record) => record.acquired);
  const converted = records.some((record) => record.converted);
  const validatedVrma = records.some((record) => record.loadPassed || record.dynamicPassed);
  const targetQualified = acquired || converted || validatedVrma;
  const approved = evidence.some((item) => item.approved);
  const redistributionYes = evidence.some((item) => item.redistribution === 'yes' && !item.licenseConflict);
  const redistributionNo = !redistributionYes && evidence.some((item) => item.redistribution === 'no');
  const redistribution = redistributionYes ? 'yes' : redistributionNo ? 'no' : 'unknown';
  const sourceComplete = evidence.some((item) => item.sourceComplete);
  const bundleReady = targetQualified && !hashConflict && evidence.some((item) => (
    item.sourceComplete && item.approved && item.redistribution === 'yes' && !item.licenseConflict
  ));
  const blockers = [];
  if (!targetQualified) blockers.push('not-acquired-or-converted');
  if (hashConflict) blockers.push('source-id-hash-conflict');
  if (!sourceComplete) blockers.push('source-incomplete');
  if (!approved) blockers.push('review-not-approved-or-conflict');
  if (redistribution !== 'yes') blockers.push('redistribution-not-yes');
  if (!bundleReady && targetQualified && !hashConflict && sourceComplete && approved && redistribution === 'yes') {
    blockers.push('approval-and-license-not-in-same-source-evidence-chain');
  }
  return {
    sha256: hashes.length === 1 ? hashes[0] : '',
    hashes,
    recordIndexes: records.map((record) => record.index),
    sources: [...new Set(records.map((record) => record.source.source).filter(Boolean))],
    sourceIds: [...new Set(records.map((record) => record.source.sourceId).filter(Boolean))],
    sourceUrls: [...new Set(records.map((record) => record.source.sourceUrl).filter(Boolean))],
    acquired,
    converted,
    targetQualified,
    loadPassed: records.some((record) => record.loadPassed),
    dynamicPassed: records.some((record) => record.dynamicPassed),
    approved,
    redistribution,
    sourceComplete,
    hashConflict,
    bundleReady,
    blockers,
    evidence,
  };
}

function countReason(rows, reason) {
  return rows.filter((row) => row.reasons.includes(reason)).length;
}

export function summarize(inputRecords, options = {}) {
  const target = normalizeTarget(options.target ?? DEFAULT_TARGET);
  const records = inputRecords.map(normalizeRecord);
  const invalidRows = records.filter((record) => !record.hash);
  const validRows = records.filter((record) => record.hash);
  const groups = groupRecords(validRows);
  const assets = groups.map(buildAsset);
  const ambiguous = assets.filter((asset) => asset.hashConflict);
  const actual = assets.filter((asset) => asset.targetQualified && !asset.hashConflict);
  const countActual = (predicate) => actual.filter(predicate).length;

  const acquired = countActual((asset) => asset.acquired);
  const converted = countActual((asset) => asset.converted);
  const uniqueVrma = actual.length;
  const loadPassed = countActual((asset) => asset.loadPassed);
  const dynamicPassed = countActual((asset) => asset.dynamicPassed);
  const approved = countActual((asset) => asset.approved);
  const redistributionYes = countActual((asset) => asset.redistribution === 'yes');
  const redistributionNo = countActual((asset) => asset.redistribution === 'no');
  const bundleReady = countActual((asset) => asset.bundleReady);
  const remainingToTarget = Math.max(0, target - uniqueVrma);
  const remainingRedistributionGap = Math.max(0, target - redistributionYes);
  const remainingBundleReadyGap = Math.max(0, target - bundleReady);

  const sourceCounts = {};
  for (const record of records) {
    const name = record.source.source || 'unidentified';
    sourceCounts[name] = (sourceCounts[name] || 0) + 1;
  }
  const attemptedSources = Object.keys(sourceCounts).sort();
  const missingSourceRows = validRows.filter((record) => !record.source.complete);
  const missingLicenseRows = validRows.filter((record) => record.license.state === 'missing');
  const hashConflicts = assets.filter((asset) => asset.hashConflict).length;
  const distinctHashes = new Set(validRows.map((record) => record.hash)).size;
  const duplicates = validRows.length - distinctHashes;
  const unlockConditions = [];
  if (remainingToTarget > 0) {
    unlockConditions.push({
      code: 'acquire-or-convert-unique-vrma',
      count: remainingToTarget,
      condition: `还需 ${remainingToTarget} 个有取得/转换/加载或动态通过证据、SHA-256 有效且按 hash/来源 ID 去重的 VRMA；候选、程序化动作和重复副本不计入。`,
    });
  }
  if (remainingRedistributionGap > 0) {
    unlockConditions.push({
      code: 'obtain-explicit-redistribution-yes',
      count: remainingRedistributionGap,
      condition: `还需 ${remainingRedistributionGap} 个去重 VRMA 有明确 redistribution=yes；unknown/no/缺失以及未识别的许可叙述不计入。`,
    });
  }
  if (remainingBundleReadyGap > 0) {
    unlockConditions.push({
      code: 'complete-review-and-source-evidence',
      count: remainingBundleReadyGap,
      condition: `还需 ${remainingBundleReadyGap} 个资产在同一来源证据链内具备 reviewStatus=approved、redistribution=yes、有效 hash、完整 source/sourceId/sourceUrl，且无 hash 冲突。`,
    });
  }
  if (invalidRows.length > 0) {
    unlockConditions.push({ code: 'fix-invalid-hashes', count: invalidRows.length, condition: '补齐或修正非法、缺失、冲突的 SHA-256；这些条目不能计入 acquired/uniqueVrma。' });
  }
  if (missingSourceRows.length > 0) {
    unlockConditions.push({ code: 'complete-source-evidence', count: missingSourceRows.length, condition: '补齐 source、sourceId（可由 id/clipId 映射）和可解析的 http(s) sourceUrl。' });
  }

  return {
    schemaVersion: 1,
    target,
    candidates: records.length,
    validHashEntries: validRows.length,
    invalid: invalidRows.length,
    invalidReasons: {
      missing: countReason(invalidRows, 'missing-sha256'),
      malformed: countReason(invalidRows, 'invalid-sha256'),
      conflicting: countReason(invalidRows, 'conflicting-sha256'),
      unsupportedChecksum: countReason(invalidRows, 'unsupported-checksum-algorithm'),
    },
    duplicates,
    uniqueCandidates: assets.length,
    ambiguousHashSourceGroups: ambiguous.length,
    acquired,
    converted,
    uniqueVrma,
    loadPassed,
    dynamicPassed,
    approved,
    redistributionYes,
    redistributionNo,
    redistributionUnknown: Math.max(0, uniqueVrma - redistributionYes - redistributionNo),
    bundleReady,
    remainingToTarget,
    remainingRedistributionGap,
    remainingBundleReadyGap,
    missingSource: missingSourceRows.length,
    missingLicense: missingLicenseRows.length,
    sourceHashConflicts: hashConflicts,
    attemptedSources,
    sourceEntryCounts: sourceCounts,
    invalidEntries: invalidRows.map((record) => ({
      index: record.index,
      file: record.file || undefined,
      sourceId: record.source.sourceId || undefined,
      reasons: record.reasons,
    })),
    sourceIssues: missingSourceRows.map((record) => ({
      index: record.index,
      sourceId: record.source.sourceId || undefined,
      reasons: record.source.reasons,
    })),
    licenseIssues: validRows
      .filter((record) => record.license.state !== 'yes')
      .map((record) => ({
        index: record.index,
        sourceId: record.source.sourceId || undefined,
        state: record.license.state,
        reasons: record.license.reasons,
      })),
    unlockConditions,
    fieldMapping: {
      source: ['source string', 'sourceName', 'provider', 'source.name'],
      author: ['author', 'artist', 'source.author', 'source.artist'],
      sourceId: ['sourceId', 'clipId', 'id', 'source.id'],
      sourceUrl: ['sourceUrl', 'sourceURL', 'source.url'],
      sha256: ['sha256', 'checksum', 'checksum.sha256', 'checksum.value', 'checksum.hash'],
      acquired: ['acquired', 'downloadStatus', 'status=acquired'],
      converted: ['converted', 'conversionStatus', 'status=converted'],
      loadPassed: ['loadPassed', 'loadStatus', 'status=load-passed'],
      dynamicPassed: ['dynamicPassed', 'dynamicStatus', 'status=dynamic-passed'],
      reviewStatus: ['reviewStatus', 'review.status；status=approved 不被当作审批通过'],
      redistribution: ['redistribution', 'license.redistribution', 'flat license status/known SPDX id'],
    },
    definitions: {
      candidates: '读取到的原始条目数，包含无效 hash，不等于取得数。',
      uniqueVrma: '有效 hash、按 hash/来源 ID 连通去重，且有 acquired、converted、loadPassed 或 dynamicPassed 证据的资产数。',
      acquired: 'uniqueVrma 中有明确取得状态的资产数；converted/loadPassed/dynamicPassed 不反推 acquired，各指标可重叠。',
      approved: 'uniqueVrma 中 reviewStatus=approved 的资产数；加载、动态或 status 不推断审批。',
      redistributionYes: 'uniqueVrma 中至少一条来源证据链明确允许再分发的资产数；不代表 NOTICE/署名等义务已完成。',
      bundleReady: '同一来源证据链同时满足 approved、redistribution=yes、source/sourceId/sourceUrl 完整，且 hash 无冲突、资产已取得或转换。',
      remainingToTarget: 'max(0, target-uniqueVrma)。',
      remainingRedistributionGap: 'max(0, target-redistributionYes)，不是 bundleReady 缺口。',
    },
    assets,
  };
}

export function analyzeLedger(document, options = {}) {
  const entries = extractEntries(document);
  return summarize(entries, options);
}

function resolveInputFiles(inputPath) {
  const absolute = path.resolve(inputPath);
  let stat;
  try {
    stat = fs.statSync(absolute);
  } catch (error) {
    throw new LedgerInputError(`无法读取输入路径 ${absolute}：${error.message}`);
  }
  if (stat.isFile()) return [absolute];
  if (!stat.isDirectory()) throw new LedgerInputError(`输入路径既不是文件也不是目录：${absolute}`);
  const files = fs.readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
    .map((entry) => path.join(absolute, entry.name))
    .sort();
  if (files.length === 0) throw new LedgerInputError(`显式目录第一层没有 *.json：${absolute}`);
  return files;
}

function readDocument(file) {
  let textContent;
  try {
    textContent = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    throw new LedgerInputError(`无法读取 ${file}：${error.message}`);
  }
  try {
    return JSON.parse(textContent);
  } catch (error) {
    throw new LedgerInputError(`JSON 解析失败 ${file}：${error.message}`);
  }
}

function main(argv) {
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    console.error(`错误：${error.message}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }

  try {
    const files = resolveInputFiles(args.inputPath);
    const records = [];
    for (const file of files) {
      const entries = extractEntries(readDocument(file));
      for (const entry of entries) records.push({ [ENTRY_RECORD]: true, entry, file });
    }
    const report = summarize(records, { target: args.target });
    report.inputFiles = files;
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(`错误：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
