import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aggregateScenarios,
  aggregateSessions,
  buildMarkdownReport,
  buildReport,
  evaluateBaseline,
  summarizeAnswer,
  summarizeRun,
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

describe('memory-task-report 报表（v5.5）', () => {
  it('回答摘要压缩空白并截断，不保留完整回答', () => {
    const summary = summarizeAnswer(`第一行\n\n第二行 ${'x'.repeat(200)}`);
    assert.ok(summary.startsWith('第一行 第二行'));
    assert.ok(summary.length <= 161);
    assert.ok(summary.endsWith('…'));
  });

  it('summarizeRun 去掉完整 answer 与提示词，只留摘要字段', () => {
    const safe = summarizeRun({
      summary: { taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 10 },
      scenarios: [
        {
          id: 's1',
          title: '场景一',
          metrics: { taskSuccess: 1, ruleReuse: 1, repeatError: 0, tokens: 10 },
          errorReproduced: true,
          sessions: [
            {
              id: 'B-reuse',
              role: 'reuse',
              answer: '长回答内容',
              keywordsPass: true,
              ruleRecalled: true,
              forbidHit: false,
              tokens: 5,
            },
          ],
        },
      ],
    });
    const session = safe.scenarios[0].sessions[0];
    assert.equal(session.answer, undefined);
    assert.equal(session.answerSummary, '长回答内容');
  });

  it('Markdown 报告包含指标对照、失败用例与模型，且不含完整回答', () => {
    const report = buildReport({
      mock: false,
      mode: 'real',
      model: 'openai/gpt-test',
      assistant: { id: 'a1', name: '小助手' },
      scenarioCount: 1,
      sampleCount: 1,
      baseline: BASELINE,
      scenarios: [
        {
          id: 'deploy-order',
          title: '部署顺序',
          metrics: { taskSuccess: 0, ruleReuse: 0, repeatError: 1, tokens: 10 },
          errorReproduced: false,
          sessions: [
            {
              id: 'B-reuse',
              role: 'reuse',
              keywordsPass: false,
              ruleRecalled: false,
              forbidHit: true,
              tokens: 10,
              answerSummary: '回答摘要',
            },
          ],
        },
      ],
      summary: { taskSuccess: 0, ruleReuse: 0, repeatError: 1, tokens: 10 },
      checks: [{ name: 'taskSuccess', pass: false, actual: 0, expected: '>= 0.8' }],
      passed: false,
      control: null,
    });
    const markdown = buildMarkdownReport(report);
    assert.ok(markdown.includes('# 记忆任务评测报告'));
    assert.ok(markdown.includes('openai/gpt-test'));
    assert.ok(markdown.includes('| 任务成功率 |'));
    assert.ok(markdown.includes('关键词未命中'));
    assert.ok(markdown.includes('回答摘要'));
    assert.ok(markdown.includes('不含密钥与完整提示词'));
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
