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
