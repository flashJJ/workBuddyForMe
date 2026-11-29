#!/usr/bin/env node
/**
 * v5.17 操作者检索质量与性能评测（本地、离线、无模型）。
 *
 * 在内存 SQLite 上复现 v5.14 的混合检索：5,000 条近期消息 + 4 条超过扫描上限的
 * 目标消息 + 1 条 2 字查询目标 + 1 条助手侧负例；断言命中率、负例与 p95 延迟。
 *
 * 用法：
 *   pnpm eval:search
 *   node scripts/eval/eval-operator-search.mjs
 *
 * 退出码：基础设施错误 = 2；命中率不足/负例误命中/p95 超预算 = 1；否则 0。
 */
import { performance } from 'node:perf_hooks';
import { createDatabase } from '../../packages/database/dist/index.mjs';
import { searchOperatorSnippets } from '../../packages/core/dist/index.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const P95_BUDGET_MS = 300;
const FILLER_TOTAL = 5000;

function at(ms) {
  return new Date(ms).toISOString();
}

function insertConversation(db, id, title, createdAt) {
  db.prepare(
    `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at)
     VALUES(?, 'a1', ?, ?, ?)`,
  ).run(id, title, createdAt, createdAt);
}

function insertMessage(db, id, conversationId, role, content, createdAt) {
  db.prepare(
    `INSERT INTO messages(id, conversation_id, role, content, created_at)
     VALUES(?, ?, ?, ?, ?)`,
  ).run(id, conversationId, role, content, createdAt);
}

function seed(db) {
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES('a1','助手','t','t')`,
  ).run();

  const oldAt = at(NOW - 60 * DAY);
  const recentAt = at(NOW - 5 * 60_000);

  insertConversation(db, 'c-login', '登录排查', oldAt);
  insertMessage(db, 'm-login', 'c-login', 'user', '上次那个登录报错是 token 过期，重新登录就好了', oldAt);

  insertConversation(db, 'c-deploy', '部署回滚', oldAt);
  insertMessage(db, 'm-deploy', 'c-deploy', 'user', '部署失败后先回滚到上一个版本，再看构建日志', oldAt);

  // 负例：命中词只出现在助手旧回答里（v5.21 起只召回用户侧原话）
  insertConversation(db, 'c-her-answer', '她的旧回答', oldAt);
  insertMessage(
    db,
    'm-her-answer',
    'c-her-answer',
    'assistant',
    '迁移前先跑一遍快照校验，再回滚到稳定版本',
    oldAt,
  );

  insertConversation(db, 'c-weekend', '周末展览', oldAt);
  insertMessage(db, 'm-weekend', 'c-weekend', 'user', '周末去的那个展览叫「光的形状」，在美术馆三层', oldAt);

  insertConversation(db, 'c-login-recent', '登录近况', recentAt);
  insertMessage(db, 'm-login-recent', 'c-login-recent', 'user', '登录页面又报错了，麻烦看一下', recentAt);

  // 2-gram 能命中、3-gram 不连续：验证 FTS 无候选时的扫描回退
  insertConversation(db, 'c-fallback', '缓存排查', recentAt);
  insertMessage(db, 'm-fallback', 'c-fallback', 'user', '缓存问题报错时先清理本地缓存', recentAt);

  for (let i = 0; i < FILLER_TOTAL; i += 1) {
    const conversationId = `c-filler-${i % 20}`;
    if (i < 20) {
      insertConversation(db, conversationId, `日常 ${i + 1}`, recentAt);
    }
    insertMessage(
      db,
      `m-filler-${i}`,
      conversationId,
      i % 2 === 0 ? 'user' : 'assistant',
      `日常记录第 ${i + 1} 条：今天处理了一些常规工作，没有特别的事情。`,
      at(NOW - (i + 1) * 60_000),
    );
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function p95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
}

function runCase(db, item) {
  const durations = [];
  let snippets = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    snippets = searchOperatorSnippets(
      { db },
      {
        query: item.query,
        now: new Date(NOW),
        conversationId: 'current',
        settings: { selfMemoryEnabled: true },
      },
    );
    durations.push(performance.now() - started);
  }
  const hit = item.expect === null
    ? snippets.length === 0
    : snippets[0]?.title === item.expect;
  return {
    query: item.query,
    expect: item.expect ?? '（无结果）',
    actual: snippets[0]?.title ?? '（无结果）',
    hit,
    ms: Math.round(median(durations) * 10) / 10,
    allMs: durations,
  };
}

let db;
try {
  db = createDatabase(':memory:');
  seed(db);
  const cases = [
    { query: '登录报错后来怎么修好的', expect: '登录排查' },
    { query: '部署失败后有没有回滚', expect: '部署回滚' },
    { query: '周末那个展览叫什么名字', expect: '周末展览' },
    { query: '缓存报错', expect: '缓存排查' },
    { query: '快照校验要怎么做', expect: null },
    { query: '量子纠缠通信', expect: null },
  ];
  const results = cases.map((item) => runCase(db, item));
  const durations = results.flatMap((item) => item.allMs);
  const p95Ms = p95(durations);
  const hitCount = results.filter((item) => item.hit).length;

  console.log('操作者检索评测（v5.17）');
  for (const item of results) {
    console.log(
      `  ${item.hit ? 'PASS' : 'FAIL'}  ${item.query} -> ${item.actual}（期望 ${item.expect}，中位 ${item.ms}ms）`,
    );
  }
  console.log(
    `命中 ${hitCount}/${results.length}，p95 ${p95Ms.toFixed(1)}ms（预算 ${P95_BUDGET_MS}ms）`,
  );

  const failed = hitCount !== results.length || p95Ms > P95_BUDGET_MS;
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(`基础设施错误：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
} finally {
  db?.close();
}
