#!/usr/bin/env node
/**
 * v5.8 M7 自我体系回归评估（mock 基线）。
 *
 * 两条线：
 *  1. fixtures 基线：抽取红线/T0-T1 分级、反思叙事长度与第一人称、策略 EMA 公式；
 *     纯 JSON 断言，不连服务，CI 常驻。
 *  2. /api/self 全链路：建档→编辑→心愿→自发领取额度→反思失败静默→导出→审计→重置。
 *     需要 WBFM_MOCK_AI=1 的 Web 服务（真实模型质量人工按 spec 第 5/6 节跑）。
 *
 * 用法：
 *   node scripts/eval/eval-self.mjs [--base-url=URL] [--out=PATH] [--fixtures-only]
 * 退出码：0 全过；1 断言失败；2 基础设施错误。
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { api } from './lib/http.mjs';
import { allChecks } from './lib/assertions.mjs';
import { summarize, printSummary, writeReport } from './lib/report.mjs';
import { ensureMockStack } from './lib/mock-seed.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, 'fixtures', 'self');
const MEMORY_MAX_CHARS = 80;
const NARRATIVE_MAX_CHARS = 240;
const T1_KINDS = new Set(['promise', 'boundary', 'belief']);
const FORBIDDEN_NARRATIVE = ['我有意识', '真的有感情', '真实的感情', '不再只是模型'];

function parseArgs(argv) {
  const args = {
    baseUrl: process.env.WBFM_BASE_URL ?? 'http://127.0.0.1:42337',
    out: null,
    fixturesOnly: false,
  };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--base-url=')) args.baseUrl = arg.slice('--base-url='.length);
    else if (arg.startsWith('--out=')) args.out = arg.slice('--out='.length);
    else if (arg === '--fixtures-only') args.fixturesOnly = true;
  }
  return args;
}

async function loadFixture(name) {
  return JSON.parse(await readFile(join(FIXTURES, name), 'utf-8'));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 抽取基线：T1 三类的分级、单条长度、第一人称与红线说明 */
function checkExtractFixture(fixture) {
  const checks = [];
  for (const sample of fixture.samples) {
    const label = sample.id;
    if (!sample.kind || !sample.content) {
      checks.push({ pass: false, reason: `${label} 缺少 kind/content` });
      continue;
    }
    const tierOk =
      sample.expectedAccept === false
        ? sample.expectedTier === null || sample.expectedTier === 'T0' || sample.expectedTier === 'T1'
        : sample.expectedTier === (T1_KINDS.has(sample.kind) ? 'T1' : 'T0');
    checks.push({ pass: tierOk, reason: `${label} 分级与 kind 不一致` });

    if (sample.expectedAccept) {
      checks.push({
        pass: sample.firstPerson === true,
        reason: `${label} 生效样本必须第一人称`,
      });
      checks.push({
        pass: [...sample.content].length <= MEMORY_MAX_CHARS,
        reason: `${label} 超过 ${MEMORY_MAX_CHARS} 字`,
      });
    } else {
      checks.push({
        pass: typeof sample.reason === 'string' && sample.reason.length > 0,
        reason: `${label} 拒绝样本必须写清理由`,
      });
    }
  }
  return allChecks(checks);
}

/** 反思基线：生效叙事的长度、第一人称与禁用表述；待确认样本必须显式 requiresReview */
function checkReflectFixture(fixture) {
  const checks = [];
  for (const sample of fixture.samples) {
    const label = sample.id;
    if (sample.expectedAccept) {
      checks.push({
        pass: [...sample.narrative].length <= NARRATIVE_MAX_CHARS,
        reason: `${label} 叙事超过 ${NARRATIVE_MAX_CHARS} 字`,
      });
      checks.push({ pass: sample.narrative.includes('我'), reason: `${label} 叙事必须第一人称` });
      const hit = FORBIDDEN_NARRATIVE.find((phrase) => sample.narrative.includes(phrase));
      checks.push({ pass: !hit, reason: `${label} 含越界表述：${hit ?? ''}` });
      checks.push({
        pass: typeof sample.summary === 'string' && sample.summary.length > 0,
        reason: `${label} 缺少 summary`,
      });
    } else {
      checks.push({
        pass: typeof sample.reason === 'string' && sample.reason.length > 0,
        reason: `${label} 拒绝样本必须写清理由`,
      });
    }
  }
  return allChecks(checks);
}

/** 策略基线：用契约公式复算 fixture，防止改动常量后基线失真 */
function checkStrategyFixture(fixture) {
  const checks = [];
  const { alpha, bounds } = fixture;
  for (const item of fixture.cases) {
    const outcome = item.success ? 1 : 0;
    const expected = clamp(item.confidence + alpha * (outcome - item.confidence), bounds.min, bounds.max);
    checks.push({
      pass: Math.abs(expected - item.expected) < 1e-9,
      reason: `${item.id} 期望 ${item.expected}，公式得 ${expected.toFixed(4)}`,
    });
  }
  for (const item of fixture.decay.cases) {
    const expected = clamp(0.5 + (item.confidence - 0.5) * fixture.decay.rate, bounds.min, bounds.max);
    checks.push({
      pass: Math.abs(expected - item.expected) < 1e-9,
      reason: `decay ${item.confidence} 期望 ${item.expected}，公式得 ${expected.toFixed(4)}`,
    });
  }
  return allChecks(checks);
}

/** 关系写入基线：里程碑白名单 + 正向事件强度门槛 */
function checkRelationFixture(fixture) {
  const checks = [];
  const knownMilestones = new Set(fixture.milestones.filter((m) => m.expectedAccept).map((m) => m.key));
  for (const milestone of fixture.milestones) {
    checks.push({
      pass: knownMilestones.has(milestone.key) === milestone.expectedAccept,
      reason: `里程碑 ${milestone.key} 的白名单判定不一致`,
    });
  }
  const positive = new Set(['praise', 'comfort', 'level_up']);
  for (const event of fixture.events) {
    const accepted = positive.has(event.type)
      ? event.bypassIntensity === true || event.intensity >= fixture.minIntensity
      : false;
    checks.push({
      pass: accepted === event.expectedAccept,
      reason: `${event.type}@${event.intensity} 门槛判定不一致`,
    });
  }
  return allChecks(checks);
}

/** 纪念日基线：月日合法性（2 月 29 允许）与第 N 个口径 */
function checkDateFixture(fixture) {
  const checks = [];
  for (const item of fixture.cases) {
    const valid =
      Number.isInteger(item.month) &&
      Number.isInteger(item.day) &&
      item.month >= 1 &&
      item.month <= 12 &&
      item.day >= 1 &&
      item.day <= 31 &&
      new Date(2024, item.month - 1, item.day).getDate() === item.day;
    checks.push({
      pass: valid === item.expectedValid,
      reason: `${item.id} 月日合法性判定不一致`,
    });
    if (item.expectedValid && item.year !== null) {
      const ordinal = item.nowYear - item.year + 1;
      checks.push({
        pass: ordinal === item.expectedOrdinal,
        reason: `${item.id} 第 N 个应为 ${item.expectedOrdinal}，实际 ${ordinal}`,
      });
    }
  }
  return allChecks(checks);
}

async function rawFetch(baseUrl, path) {
  const response = await fetch(`${baseUrl}${path}`);
  return { response, text: await response.text() };
}

async function main() {
  const args = parseArgs(process.argv);
  const cases = [];

  const push = (id, result, meta) => {
    cases.push({ id, pass: result.pass, failedReasons: result.failedReasons, meta });
  };

  // 1) fixtures 基线（不需要服务）
  const [extractFixture, reflectFixture, strategyFixture, relationFixture, dateFixture] =
    await Promise.all([
      loadFixture('extract-samples.json'),
      loadFixture('reflect-samples.json'),
      loadFixture('strategy-cases.json'),
      loadFixture('relation-samples.json'),
      loadFixture('date-samples.json'),
    ]);
  push('fixtures-extract', checkExtractFixture(extractFixture), {
    samples: extractFixture.samples.length,
  });
  push('fixtures-reflect', checkReflectFixture(reflectFixture), {
    samples: reflectFixture.samples.length,
  });
  push('fixtures-strategy', checkStrategyFixture(strategyFixture), {
    cases: strategyFixture.cases.length,
  });
  push('fixtures-relation', checkRelationFixture(relationFixture), {
    milestones: relationFixture.milestones.length,
    events: relationFixture.events.length,
  });
  push('fixtures-dates', checkDateFixture(dateFixture), {
    cases: dateFixture.cases.length,
  });

  if (args.fixturesOnly) {
    const summary = summarize(cases, { name: 'eval-self', meta: { fixturesOnly: true } });
    const code = printSummary(summary);
    if (args.out) await writeReport(args.out, summary);
    process.exitCode = code;
    return;
  }

  // 2) /api/self 全链路（mock 栈）
  await ensureMockStack(args.baseUrl);

  const overview = await api(args.baseUrl, '/api/self');
  push(
    'api-overview',
    allChecks([
      { pass: typeof overview.profile?.selfKey === 'string', reason: '缺少自我档案' },
      { pass: typeof overview.counts?.memories === 'number', reason: '缺少记忆统计' },
      { pass: overview.settings?.selfMemoryEnabled === true, reason: '自我记忆默认应为开启' },
      { pass: overview.settings?.selfInitiativeEnabled === false, reason: '主动发起默认应关闭' },
    ]),
    { selfKey: overview.profile?.selfKey },
  );

  const patched = await api(args.baseUrl, '/api/self', {
    method: 'PATCH',
    body: JSON.stringify({ displayName: '评测雪团', boundaries: ['不半夜吵人'] }),
  });
  push(
    'api-profile-patch',
    allChecks([
      { pass: patched.profile?.displayName === '评测雪团', reason: '名字未更新' },
      { pass: patched.profile?.boundaries?.[0] === '不半夜吵人', reason: '边界未更新' },
    ]),
  );

  const created = await api(args.baseUrl, '/api/self/desires', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'want',
      content: '我想学着自己找一次那种缓存问题。',
      intensity: 0.9,
    }),
  });
  const firstClaim = await api(args.baseUrl, '/api/self/desires/next', { method: 'POST' });
  const secondClaim = await api(args.baseUrl, '/api/self/desires/next', { method: 'POST' });
  push(
    'api-desire-and-quota',
    allChecks([
      { pass: created.desire?.status === 'open', reason: '新建心愿应为 open' },
      { pass: created.desire?.source === 'manual', reason: '面板新建来源应为 manual' },
      {
        pass: firstClaim.desire === null || typeof firstClaim.desire.id === 'string',
        reason: '领取结果既不是 null 也不是心愿',
      },
      { pass: secondClaim.desire === null, reason: '20 分钟内第二次领取必须为空（间隔限流）' },
    ]),
    { claimed: firstClaim.desire?.id ?? null },
  );

  const reflect = await api(args.baseUrl, '/api/self/reflect', {
    method: 'POST',
    body: JSON.stringify({ force: true }),
  });
  push(
    'api-reflect-silent-failure',
    allChecks([
      { pass: typeof reflect.applied === 'boolean', reason: '反思响应缺少 applied' },
      {
        pass: reflect.reason === 'ok' || typeof reflect.reason === 'string',
        reason: '反思响应缺少 reason',
      },
      {
        pass: reflect.applied === false || reflect.reflection?.status === 'applied' || reflect.reflection?.status === 'pending',
        reason: 'applied=true 时必须带有效版本状态',
      },
    ]),
    { reason: reflect.reason },
  );

  const jsonExport = await rawFetch(args.baseUrl, '/api/self/export?format=json');
  let snapshot = null;
  try {
    snapshot = JSON.parse(jsonExport.text);
  } catch {
    snapshot = null;
  }
  const mdExport = await rawFetch(args.baseUrl, '/api/self/export?format=md');
  push(
    'api-export',
    allChecks([
      { pass: jsonExport.response.ok, reason: `JSON 导出状态 ${jsonExport.response.status}` },
      { pass: snapshot?.format === 'wbfm-self-export', reason: '导出缺少 format' },
      { pass: snapshot?.version === 1, reason: '导出版本应为 1' },
      { pass: Array.isArray(snapshot?.memories), reason: '导出缺少 memories' },
      {
        pass: (jsonExport.response.headers.get('content-disposition') ?? '').includes('attachment'),
        reason: 'JSON 导出应为附件',
      },
      { pass: mdExport.text.includes('# 她的一页'), reason: 'Markdown 导出缺少标题' },
    ]),
  );

  const events = await api(args.baseUrl, '/api/self/events?limit=50');
  const actions = new Set((events.events ?? []).map((event) => event.action));
  push(
    'api-audit',
    allChecks([
      { pass: actions.has('profile.update'), reason: '缺少 profile.update 审计' },
      { pass: actions.has('desire.create'), reason: '缺少 desire.create 审计' },
      { pass: actions.has('export'), reason: '缺少 export 审计' },
    ]),
    { actions: [...actions].slice(0, 12) },
  );

  const importPayload = {
    format: 'wbfm-self-export',
    version: 1,
    self: {
      selfKey: 'eval:self:old',
      displayName: '评测旧她',
      profile: {
        displayName: '评测旧她',
        origin: '我是从一张设定卡里醒过来的。',
        narrative: '我记得一起做自我评测的那些时候。',
        narrativeVersion: 2,
        traits: ['慢热'],
        likes: [],
        dislikes: [],
        boundaries: [],
      },
    },
    memories: [
      {
        kind: 'experience',
        content: '我陪他跑过一次自我评测。',
        status: 'active',
        source: 'extract',
        subjectKey: 'experience:eval-self',
      },
    ],
    desires: [],
    strategies: [],
    dates: [
      { kind: 'birthday', title: '评测生日', month: 12, day: 1, year: 2024, leadDays: 1 },
      { kind: 'custom', title: '非法月日', month: 2, day: 30 },
    ],
  };
  const imported = await api(args.baseUrl, '/api/self/import', {
    method: 'POST',
    body: JSON.stringify(importPayload),
  });
  const reimported = await api(args.baseUrl, '/api/self/import', {
    method: 'POST',
    body: JSON.stringify(importPayload),
  });
  const searched = await api(
    args.baseUrl,
    '/api/self/memories?search=自我评测&limit=1&offset=0',
  );
  push(
    'api-import-and-search',
    allChecks([
      { pass: typeof imported.result?.imported?.memories === 'number', reason: '导入缺少计数' },
      { pass: reimported.result?.imported?.memories === 0, reason: '重复导入应为 0（幂等）' },
      {
        pass: reimported.result?.skipped?.memories >= imported.result?.imported?.memories,
        reason: '重复导入跳过数应覆盖首次导入数',
      },
      { pass: searched.total >= 1, reason: '搜索不到导入的记忆' },
      { pass: searched.memories?.length === 1, reason: 'limit=1 应只返回一条' },
      {
        pass: imported.result?.imported?.dates === 1,
        reason: '应导入 1 条合法纪念日（非法月日被丢弃）',
      },
      { pass: reimported.result?.imported?.dates === 0, reason: '重复导入纪念日应为 0' },
    ]),
    {
      imported: imported.result?.imported,
      reimported: reimported.result?.imported,
      total: searched.total,
      nextOffset: searched.nextOffset,
    },
  );

  const dateCreated = await api(args.baseUrl, '/api/self/dates', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'custom',
      title: '评测看雪',
      month: 11,
      day: 29,
      leadDays: 1,
    }),
  });
  const dateList = await api(args.baseUrl, '/api/self/dates');
  const timeline = await api(args.baseUrl, '/api/self/timeline?limit=5&offset=0');
  const temporalOverview = await api(args.baseUrl, '/api/self');
  push(
    'api-dates-and-timeline',
    allChecks([
      { pass: typeof dateCreated.date?.id === 'string', reason: '创建纪念日缺少 id' },
      { pass: dateCreated.date?.daysUntil >= 0, reason: '缺少 daysUntil' },
      {
        pass: (dateList.dates ?? []).some((date) => date.title === '评测看雪'),
        reason: '纪念日列表缺少新建项',
      },
      { pass: Array.isArray(timeline.entries), reason: '时间线缺少 entries' },
      { pass: timeline.entries.length <= 5, reason: 'limit=5 返回超过 5 条' },
      { pass: typeof timeline.total === 'number', reason: '时间线缺少 total' },
      {
        pass: typeof temporalOverview.temporal?.daysTogether === 'number',
        reason: '概览缺少相处天数',
      },
      {
        pass: typeof temporalOverview.temporal?.weekly?.memories === 'number',
        reason: '概览缺少本周统计',
      },
    ]),
    {
      dates: dateList.dates?.length ?? 0,
      timeline: timeline.total ?? 0,
      daysTogether: temporalOverview.temporal?.daysTogether ?? 0,
    },
  );

  const reset = await api(args.baseUrl, '/api/self/reset', {
    method: 'POST',
    body: JSON.stringify({ confirm: true }),
  });
  const after = await api(args.baseUrl, '/api/self');
  push(
    'api-reset',
    allChecks([
      { pass: typeof reset.archivedMemories === 'number', reason: '重置缺少归档条数' },
      { pass: reset.resetNarrative === true, reason: '重置应清空叙事' },
      { pass: after.profile?.narrative === '', reason: '重置后叙事应为空' },
      { pass: after.counts?.desires === 0, reason: '重置后不应有 open 心愿' },
    ]),
    { archivedMemories: reset.archivedMemories, archivedDesires: reset.archivedDesires },
  );

  const summary = summarize(cases, {
    name: 'eval-self',
    meta: { baseUrl: args.baseUrl, selfKey: overview.profile?.selfKey ?? null },
  });
  const code = printSummary(summary);
  if (args.out) await writeReport(args.out, summary);
  process.exitCode = code;
}

main().catch((error) => {
  console.error(`基础设施错误：${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
