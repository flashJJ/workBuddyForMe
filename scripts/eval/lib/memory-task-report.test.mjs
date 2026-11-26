import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aggregateScenarios,
  aggregateSessions,
  buildReport,
  evaluateBaseline,
} from './memory-task-report.mjs';

const BASELINE = { taskSuccess: 0.8, ruleReuse: 0.6, repeatError: 0.2, maxTokens: 1000 };

describe('memory-task-report 指标聚合', () => {
  it('只对复用轮计算比例，token 统计全部轮次', () => {
    const metrics = aggregateSessions([
      { role: 'error', keywordsPass: false, ruleRecalled: false, forbidHit: true, tokens: 100 },
      { role: 'reuse', keywordsPass: true, ruleRecalled: true, forbidHit: false, tokens: 200 },
      { role: 'reuse', keywordsPass: false, ruleRecalled: true, forbidHit: false, tokens: 300 },
    ]);
    assert.equal(metrics.taskSuccess, 0.5);
    assert.equal(metrics.ruleReuse, 1);
    assert.equal(metrics.repeatError, 0);
    assert.equal(metrics.tokens, 600);
  });

  it('场景聚合取平均、token 求和', () => {
    const summary = aggregateScenarios([
      {
        metrics: { taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 300 },
      },
      {
        metrics: { taskSuccess: 0, ruleReuse: 0, repeatError: 1, tokens: 500 },
      },
    ]);
    assert.equal(summary.taskSuccess, 0.5);
    assert.equal(summary.ruleReuse, 0.5);
    assert.equal(summary.repeatError, 0.5);
    assert.equal(summary.tokens, 800);
  });

  it('没有复用轮时成功率按 1 处理，避免除零', () => {
    const metrics = aggregateSessions([]);
    assert.equal(metrics.taskSuccess, 1);
    assert.equal(metrics.tokens, 0);
  });
});

describe('memory-task-report 基线判定', () => {
  it('全部达标时通过', () => {
    const result = evaluateBaseline(
      { taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 900 },
      BASELINE,
    );
    assert.equal(result.passed, true);
    assert.equal(result.checks.length, 4);
  });

  it('成功率低于基线或重复错误超标时失败', () => {
    assert.equal(
      evaluateBaseline({ taskSuccess: 0.5, ruleReuse: 1, repeatError: 0, tokens: 500 }, BASELINE)
        .passed,
      false,
    );
    assert.equal(
      evaluateBaseline({ taskSuccess: 1, ruleReuse: 1, repeatError: 0.5, tokens: 500 }, BASELINE)
        .passed,
      false,
    );
  });

  it('token 超预算时失败，边界值通过', () => {
    assert.equal(
      evaluateBaseline({ taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 1001 }, BASELINE)
        .passed,
      false,
    );
    assert.equal(
      evaluateBaseline({ taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 1000 }, BASELINE)
        .passed,
      true,
    );
  });
});

describe('memory-task-report 报告结构', () => {
  it('固定 suite/at 并保留传入字段', () => {
    const report = buildReport({
      mock: true,
      baseline: BASELINE,
      scenarios: [],
      summary: { taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 0 },
      control: null,
      checks: [],
      passed: true,
    });
    assert.equal(report.suite, 'memory-task');
    assert.ok(report.at);
    assert.equal(report.passed, true);
    assert.deepEqual(report.baseline, BASELINE);
  });
});
