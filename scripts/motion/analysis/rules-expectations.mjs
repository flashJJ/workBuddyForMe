/** 可观察验收点规则：仅支持已校准指标；未知指标忽略并标记 calibrationRequired，不阻断。 */
import { makeFinding } from './finding.mjs';

/** 已校准的 expectation 指标：聚合方向与逐帧读取方式。 */
export const SUPPORTED_EXPECTATIONS = Object.freeze({
  'palm-normal-z': {
    metricId: 'palm-normal',
    jointId: 'wrist-hand',
    aggregate: 'max',
    needsSide: true,
    read: (metrics, side) => metrics?.palmNormal?.[side]?.[2],
  },
  'hand-height-relative-head': {
    metricId: 'hand-height-relative-head-m',
    jointId: 'wrist-hand',
    aggregate: 'max',
    needsSide: true,
    read: (metrics, side) => metrics?.handHeightRelativeHeadM?.[side],
  },
  'hand-distance': {
    metricId: 'hand-distance-m',
    jointId: 'wrist-hand',
    aggregate: 'min',
    needsSide: false,
    read: (metrics) => metrics?.handDistanceM,
  },
  'head-chest-pitch-deg': {
    metricId: 'head-chest-pitch-deg',
    jointId: 'cervical-spine-head',
    aggregate: 'max',
    needsSide: false,
    read: (metrics) => metrics?.headChestPitchDeg,
  },
});

const SIDE_SCOPED = ['left', 'right'];

function compare(actual, op, expected) {
  if (op === '>=') return actual >= expected;
  if (op === '>') return actual > expected;
  if (op === '<=') return actual <= expected;
  if (op === '<') return actual < expected;
  return false;
}

function ignoredFinding(expectation, reason) {
  return makeFinding({
    ruleId: 'expectation-ignored',
    severity: 'info',
    confidence: 'low',
    metricId: typeof expectation?.metric === 'string' ? expectation.metric : null,
    message: `expectation ${expectation?.metric ?? '(缺少 metric)'} 未执行：${reason}；需先校准指标后再启用`,
    evidence: { expectation, reason },
    calibrationRequired: true,
  });
}

function scanExpectation(samples, spec, side) {
  let stat = null;
  samples.forEach((sample, index) => {
    const value = spec.read(sample.metrics, side);
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    if (stat === null || (spec.aggregate === 'max' ? value > stat.value : value < stat.value)) {
      stat = { value, timeSec: sample.timeSec, frame: index };
    }
  });
  return stat;
}

export function buildExpectationFindings({ samples = [], expectations = [] } = {}) {
  const findings = [];
  if (!Array.isArray(expectations) || expectations.length === 0) return findings;

  for (const expectation of expectations) {
    if (!expectation || typeof expectation !== 'object') {
      findings.push(ignoredFinding(expectation, 'expectation 不是对象'));
      continue;
    }
    const spec = SUPPORTED_EXPECTATIONS[expectation.metric];
    if (!spec) {
      findings.push(ignoredFinding(expectation, '指标未列入已校准集合'));
      continue;
    }
    if (spec.needsSide && !SIDE_SCOPED.includes(expectation.side)) {
      findings.push(ignoredFinding(expectation, `side 必须是 ${SIDE_SCOPED.join('/')}`));
      continue;
    }
    if (samples.length === 0) {
      findings.push(ignoredFinding(expectation, '没有可用采样帧'));
      continue;
    }
    const side = spec.needsSide ? expectation.side : null;
    const stat = scanExpectation(samples, spec, side);
    if (!stat) {
      findings.push(ignoredFinding(expectation, '采样中缺少该指标数值'));
      continue;
    }
    const met = compare(stat.value, expectation.op, expectation.value);
    findings.push(
      makeFinding({
        ruleId: met ? 'expectation-met' : 'expectation-unmet',
        severity: met ? 'info' : 'warning',
        confidence: 'high',
        jointId: spec.jointId,
        metricId: spec.metricId,
        side,
        timeSec: stat.timeSec,
        frame: stat.frame,
        message:
          `expectation ${expectation.metric}${side ? `(${side})` : ''} ` +
          `${spec.aggregate} ${stat.value} ${met ? '满足' : '不满足'} ${expectation.op} ${expectation.value}`,
        evidence: {
          metric: expectation.metric,
          op: expectation.op,
          expected: expectation.value,
          actual: stat.value,
          aggregate: spec.aggregate,
        },
      }),
    );
  }

  return findings;
}
