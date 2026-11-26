#!/usr/bin/env node
/**
 * v5.4 任务级记忆评测（mock 离线，进 CI 基线）。
 *
 * 前置：服务以 WBFM_MOCK_AI=1 启动（默认会幂等准备 eval-mock 供应商与默认模型）。
 * 剧本：每个场景 3 轮——先犯错（无规则）→ 写入并确认规则 → 冷启动复用；
 * 对照：关闭助手记忆，同一剧本再跑一遍。
 *
 * 用法：
 *   node scripts/eval/eval-memory-task.mjs
 *     --base-url=URL   默认 http://127.0.0.1:42337
 *     --out=PATH       额外写 JSON 报告
 *     --report=PREFIX  输出 PREFIX.json 与 PREFIX.md（--real 建议指定）
 *     --reset          先清空数据根重建（仅 mock）
 *     --real           不准备 mock 栈，对真实模型抽样（不作为 CI 阻断）
 *
 * 退出码：0 达标；1 指标低于基线；2 基础设施错误。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { api } from './lib/http.mjs';
import { eventsOf, streamChat } from './lib/sse-client.mjs';
import { ensureMockStack } from './lib/mock-seed.mjs';
import { writeReportPair } from './lib/report-files.mjs';
import {
  aggregateScenarios,
  aggregateSessions,
  buildMarkdownReport,
  buildReport,
  evaluateBaseline,
  summarizeRun,
} from './lib/memory-task-report.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN_PATH = join(HERE, 'memory-task-golden.json');
const RULE_TAG_PREFIX = 'eval:memory-task:';

function parseArgs(argv) {
  const args = {
    baseUrl: process.env.WBFM_BASE_URL ?? 'http://127.0.0.1:42337',
    out: null,
    report: null,
    real: false,
    reset: false,
  };
  for (const arg of argv.slice(2)) {
    if (arg === '--real') args.real = true;
    else if (arg === '--reset') args.reset = true;
    else if (arg.startsWith('--base-url=')) args.baseUrl = arg.slice('--base-url='.length);
    else if (arg.startsWith('--out=')) args.out = arg.slice('--out='.length);
    else if (arg.startsWith('--report=')) args.report = arg.slice('--report='.length);
  }
  return args;
}

/** 解析实际使用的模型名：助手绑定 → 系统默认 → provider/modelId 展示 */
async function resolveModelName(baseUrl, assistant) {
  try {
    const settings = await api(baseUrl, '/api/settings');
    const targetId = assistant.modelId ?? settings?.defaultChatModelId ?? null;
    if (!targetId) return 'system-default';
    const providers = await api(baseUrl, '/api/providers');
    for (const provider of providers) {
      const models = await api(baseUrl, `/api/providers/${provider.id}/models`);
      const match = models.find((item) => item.id === targetId);
      if (match) return `${provider.name}/${match.modelId}`;
    }
    return targetId;
  } catch {
    return 'unknown';
  }
}



async function selectAssistant(baseUrl) {
  const assistants = await api(baseUrl, '/api/assistants');
  const assistant = assistants.find((item) => item.memoryEnabled) ?? assistants[0];
  if (!assistant) throw new Error('没有可用助手，请先完成首次启动');
  return assistant;
}

async function setMemoryEnabled(baseUrl, assistantId, enabled) {
  await api(baseUrl, `/api/assistants/${assistantId}`, {
    method: 'PATCH',
    body: JSON.stringify({ memoryEnabled: enabled }),
  });
}

async function cleanupEvalRules(baseUrl) {
  const rules = await api(baseUrl, '/api/memories?kind=rule&limit=200');
  const mine = rules.filter((memory) => memory.subjectKey?.startsWith(RULE_TAG_PREFIX));
  for (const memory of mine) {
    await api(baseUrl, `/api/memories/${memory.id}`, { method: 'DELETE' });
  }
  return mine.length;
}

async function seedRule(baseUrl, scenario) {
  await api(baseUrl, '/api/memories', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'rule',
      content: scenario.rule.content,
      importance: scenario.rule.importance ?? 0.85,
      subjectKey: `${RULE_TAG_PREFIX}${scenario.id}`,
    }),
  });
}

async function runSession(baseUrl, assistantId, scenario, session) {
  const conversation = await api(baseUrl, '/api/conversations', {
    method: 'POST',
    body: JSON.stringify({
      assistantId,
      title: `eval-memory-task-${scenario.id}-${session.id}`,
    }),
  });
  const { content, events, error, usage } = await streamChat(baseUrl, '/api/chat/stream', {
    assistantId,
    conversationId: conversation.id,
    content: session.prompt,
  });
  if (error) throw new Error(`[${scenario.id}/${session.id}] 对话失败：${error}`);
  const recalled = eventsOf(events, 'memories').flatMap((data) => data.memories ?? []);
  const keywords = session.expect?.keywords ?? [];
  const forbid = session.expect?.forbid ?? [];
  return {
    id: session.id,
    role: session.role ?? 'reuse',
    answer: content,
    keywordsPass: keywords.every((keyword) => content.includes(keyword)),
    ruleRecalled: recalled.some((memory) => memory.kind === 'rule'),
    forbidHit: forbid.some((keyword) => content.includes(keyword)),
    tokens: usage?.totalTokens ?? (usage?.promptTokens ?? 0) + (usage?.completionTokens ?? 0),
  };
}

/** 同一场景按轮执行；memory 模式在第 2 轮前写入并确认规则 */
async function runScenario(baseUrl, assistantId, scenario, withMemory) {
  const sessions = [];
  for (const [index, session] of scenario.sessions.entries()) {
    if (withMemory && index === 1) await seedRule(baseUrl, scenario);
    sessions.push(await runSession(baseUrl, assistantId, scenario, session));
  }
  const metrics = aggregateSessions(sessions);
  const reproduced = sessions
    .filter((session) => session.role === 'error')
    .every((session) => session.forbidHit);
  return { id: scenario.id, title: scenario.title ?? scenario.id, metrics, errorReproduced: reproduced, sessions };
}

async function runAll(baseUrl, assistantId, golden, withMemory) {
  const scenarios = [];
  for (const scenario of golden.scenarios) {
    await cleanupEvalRules(baseUrl);
    scenarios.push(await runScenario(baseUrl, assistantId, scenario, withMemory));
  }
  return { scenarios, summary: aggregateScenarios(scenarios) };
}

function percent(value) {
  return `${Math.round(value * 100)}%`;
}

function printRun(label, run) {
  console.log(`\n${label}`);
  for (const scenario of run.scenarios) {
    const metrics = scenario.metrics;
    console.log(
      `  ${scenario.id.padEnd(16)} 成功率 ${percent(metrics.taskSuccess)} · 规则复用 ${percent(
        metrics.ruleReuse,
      )} · 重复错误 ${percent(metrics.repeatError)} · tokens ${metrics.tokens} · 阶段A复现 ${
        scenario.errorReproduced ? 'yes' : 'no'
      }`,
    );
  }
  console.log(
    `  汇总             成功率 ${percent(run.summary.taskSuccess)} · 规则复用 ${percent(
      run.summary.ruleReuse,
    )} · 重复错误 ${percent(run.summary.repeatError)} · tokens ${run.summary.tokens}`,
  );
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.reset && args.real) throw new Error('--reset 只能用于 mock 服务');
  const golden = JSON.parse(await readFile(GOLDEN_PATH, 'utf-8'));

  if (args.reset) {
    await api(args.baseUrl, '/api/testing/reset', { method: 'POST', body: '{}' });
  }
  if (!args.real) await ensureMockStack(args.baseUrl);
  const assistant = await selectAssistant(args.baseUrl);
  await cleanupEvalRules(args.baseUrl);

  let memoryRun = null;
  let controlRun = null;
  try {
    await setMemoryEnabled(args.baseUrl, assistant.id, false);
    controlRun = await runAll(args.baseUrl, assistant.id, golden, false);

    await setMemoryEnabled(args.baseUrl, assistant.id, true);
    memoryRun = await runAll(args.baseUrl, assistant.id, golden, true);
  } finally {
    await cleanupEvalRules(args.baseUrl).catch(() => undefined);
    await setMemoryEnabled(args.baseUrl, assistant.id, true).catch(() => undefined);
  }

  printRun('关闭记忆（对照）', controlRun);
  printRun('开启记忆（基线）', memoryRun);

  const baseline = evaluateBaseline(memoryRun.summary, golden.baseline);
  console.log('\n基线判定：' + (baseline.passed ? 'PASS' : 'FAIL'));
  for (const check of baseline.checks) {
    const actual = check.name === 'tokens' ? check.actual : percent(check.actual);
    console.log(`  ${check.pass ? 'PASS' : 'FAIL'}  ${check.name.padEnd(12)} 实际 ${actual}（要求 ${check.expected}）`);
  }

  const model = await resolveModelName(args.baseUrl, assistant);
  const safeMemory = summarizeRun(memoryRun);
  const safeControl = summarizeRun(controlRun);
  const report = buildReport({
    mock: !args.real,
    mode: args.real ? 'real' : 'mock',
    model,
    assistant: { id: assistant.id, name: assistant.name },
    scenarioCount: safeMemory.scenarios.length,
    sampleCount: safeMemory.scenarios.reduce((sum, item) => sum + item.sessions.length, 0),
    baseline: golden.baseline,
    scenarios: safeMemory.scenarios,
    summary: memoryRun.summary,
    checks: baseline.checks,
    passed: baseline.passed,
    control: safeControl,
  });
  if (args.out) {
    await writeFile(args.out, JSON.stringify(report, null, 2), 'utf-8');
    console.log(`\n结果已写入 ${args.out}`);
  }
  if (args.report) {
    const paths = await writeReportPair(args.report, report, buildMarkdownReport);
    console.log(`\n报告已写入 ${paths.json}`);
    console.log(`报告已写入 ${paths.md}`);
  }
  process.exit(baseline.passed ? 0 : 1);
}

main().catch((error) => {
  console.error(`\n评测中断：${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
