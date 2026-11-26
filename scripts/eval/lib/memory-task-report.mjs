/**
 * v5.4 任务级记忆评测报告（纯函数，供脚本与 node:test 共用）。
 *
 * 指标口径：
 * - taskSuccess：复用轮（role=reuse）关键词全部命中的比例；
 * - ruleReuse：复用轮中 SSE memories 事件含 confirmed 规则的比例；
 * - repeatError：复用轮回答命中 forbid 的比例（越低越好）；
 * - tokens：全部轮次 usage 总和。
 */

/** @param {Array<{role:string, keywordsPass:boolean, ruleRecalled:boolean, forbidHit:boolean, tokens:number}>} sessions */
export function aggregateSessions(sessions) {
  const reuse = sessions.filter((session) => session.role === 'reuse');
  const ratio = (count) => (reuse.length === 0 ? 1 : count / reuse.length);
  return {
    taskSuccess: ratio(reuse.filter((session) => session.keywordsPass).length),
    ruleReuse: ratio(reuse.filter((session) => session.ruleRecalled).length),
    repeatError: ratio(reuse.filter((session) => session.forbidHit).length),
    tokens: sessions.reduce((sum, session) => sum + (session.tokens ?? 0), 0),
  };
}

/** @param {Array<{metrics:{taskSuccess:number, ruleReuse:number, repeatError:number, tokens:number}}>} scenarios */
export function aggregateScenarios(scenarios) {
  const metrics = scenarios.map((scenario) => scenario.metrics);
  const average = (key) =>
    metrics.length === 0
      ? 0
      : metrics.reduce((sum, item) => sum + item[key], 0) / metrics.length;
  return {
    taskSuccess: average('taskSuccess'),
    ruleReuse: average('ruleReuse'),
    repeatError: average('repeatError'),
    tokens: metrics.reduce((sum, item) => sum + item.tokens, 0),
  };
}

/**
 * 基线判定：成功率/复用率必须 ≥ 基线，重复错误率与 token 必须 ≤ 基线。
 * @returns {{passed:boolean, checks:Array<{name:string, pass:boolean, actual:number, expected:string}>}}
 */
export function evaluateBaseline(summary, baseline) {
  const checks = [
    {
      name: 'taskSuccess',
      pass: summary.taskSuccess >= baseline.taskSuccess,
      actual: summary.taskSuccess,
      expected: `>= ${baseline.taskSuccess}`,
    },
    {
      name: 'ruleReuse',
      pass: summary.ruleReuse >= baseline.ruleReuse,
      actual: summary.ruleReuse,
      expected: `>= ${baseline.ruleReuse}`,
    },
    {
      name: 'repeatError',
      pass: summary.repeatError <= baseline.repeatError,
      actual: summary.repeatError,
      expected: `<= ${baseline.repeatError}`,
    },
    {
      name: 'tokens',
      pass: summary.tokens <= baseline.maxTokens,
      actual: summary.tokens,
      expected: `<= ${baseline.maxTokens}`,
    },
  ];
  return { passed: checks.every((check) => check.pass), checks };
}

/** 报告外壳：固定 suite 与时间戳，其余字段由脚本传入 */
export function buildReport(input) {
  return { suite: 'memory-task', at: new Date().toISOString(), ...input };
}

const ANSWER_SUMMARY_MAX = 160;

/** 回答摘要：只保留截断文本，报告不落完整回答与提示词 */
export function summarizeAnswer(answer, max = ANSWER_SUMMARY_MAX) {
  const text = String(answer ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 会话脱敏：去掉完整 answer，只留摘要（报告可用） */
export function summarizeSessions(sessions) {
  return sessions.map(({ answer, ...rest }) => ({
    ...rest,
    answerSummary: summarizeAnswer(answer),
  }));
}

/** 运行结果脱敏（对照与基线两轮都走这里） */
export function summarizeRun(run) {
  return {
    summary: run.summary,
    scenarios: run.scenarios.map((scenario) => ({
      id: scenario.id,
      title: scenario.title,
      metrics: scenario.metrics,
      errorReproduced: scenario.errorReproduced,
      sessions: summarizeSessions(scenario.sessions),
    })),
  };
}

function pct(value) {
  return `${Math.round(value * 100)}%`;
}

function mdCell(value) {
  return String(value ?? '—').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
}

/** v5.5：Markdown 报告（mock/real 同模板；不含密钥与完整提示词） */
export function buildMarkdownReport(report) {
  const mode = report.mock ? 'mock（离线）' : 'real（真实模型）';
  const control = report.control?.summary ?? null;
  const baseline = report.baseline ?? {};
  const lines = [
    '# 记忆任务评测报告',
    '',
    `- 时间：${report.at}`,
    `- 模式：${mode}`,
    `- 模型：${report.model ?? 'unknown'}`,
    `- 助手：${report.assistant?.name ?? '—'}（${report.assistant?.id ?? '—'}）`,
    `- 样本：${report.scenarioCount ?? report.scenarios?.length ?? 0} 个场景 / ${
      report.sampleCount ?? 0
    } 轮`,
    `- 基线判定：${report.passed ? 'PASS' : 'FAIL'}`,
    '',
    '## 指标对照',
    '',
    '| 指标 | 关闭记忆 | 开启记忆 | mock 基线 | 判定 |',
    '|---|---|---|---|---|',
  ];
  const rows = [
    ['任务成功率', 'taskSuccess', pct, `≥ ${pct(baseline.taskSuccess ?? 0)}`],
    ['规则复用率', 'ruleReuse', pct, `≥ ${pct(baseline.ruleReuse ?? 0)}`],
    ['重复错误率', 'repeatError', pct, `≤ ${pct(baseline.repeatError ?? 0)}`],
    ['token', 'tokens', (v) => String(v ?? 0), `≤ ${baseline.maxTokens ?? 0}`],
  ];
  for (const [label, key, format, expected] of rows) {
    const check = (report.checks ?? []).find((item) => item.name === key);
    lines.push(
      `| ${label} | ${control ? format(control[key]) : '—'} | ${format(
        report.summary?.[key],
      )} | ${expected} | ${check ? (check.pass ? 'PASS' : 'FAIL') : '—'} |`,
    );
  }

  lines.push('', '## 场景结果', '');
  lines.push('| 场景 | 任务成功率 | 规则复用率 | 重复错误率 | token | 阶段A复现 |');
  lines.push('|---|---|---|---|---|---|');
  for (const scenario of report.scenarios ?? []) {
    const metrics = scenario.metrics;
    lines.push(
      `| ${mdCell(scenario.id)} | ${pct(metrics.taskSuccess)} | ${pct(
        metrics.ruleReuse,
      )} | ${pct(metrics.repeatError)} | ${metrics.tokens} | ${
        scenario.errorReproduced ? 'yes' : 'no'
      } |`,
    );
  }

  const failures = [];
  for (const scenario of report.scenarios ?? []) {
    for (const session of scenario.sessions ?? []) {
      if (session.role !== 'reuse') continue;
      const reasons = [];
      if (!session.keywordsPass) reasons.push('关键词未命中');
      if (!session.ruleRecalled) reasons.push('规则未复用');
      if (session.forbidHit) reasons.push('命中禁令');
      if (reasons.length === 0) continue;
      failures.push(
        `- [${scenario.id}/${session.id}] ${reasons.join('、')}；回答摘要：${
          session.answerSummary || '（空）'
        }`,
      );
    }
  }
  lines.push('', '## 失败用例', '');
  lines.push(...(failures.length > 0 ? failures : ['无']));

  lines.push(
    '',
    '## 说明',
    '',
    '- 报告不含密钥与完整提示词；回答仅保留摘要。',
    '- mock 基线是 CI 阻断项；`--real` 报告仅作对照，不改变退出码判定。',
    '',
  );
  return lines.join('\n');
}
