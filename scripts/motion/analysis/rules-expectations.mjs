/** 可观察验收点规则：仅支持已校准指标；未知指标忽略并标记 calibrationRequired，不阻断。 */
import { makeFinding } from './finding.mjs';
import { countContactCycles } from './pose-metrics.mjs';

/** 已校准的 expectation 指标：聚合方向与逐帧读取方式。 */
export const SUPPORTED_EXPECTATIONS = Object.freeze({
  'palm-normal-z': {
    metricId: 'palm-normal',
    jointId: 'wrist-hand',
    aggregate: 'max',
    sideMode: 'left-right',
    read: (metrics, side) => metrics?.palmNormal?.[side]?.[2],
  },
  'palm-normal-y': {
    metricId: 'palm-normal',
    jointId: 'wrist-hand',
    aggregate: 'min',
    sideMode: 'left-right',
    read: (metrics, side) => metrics?.palmNormal?.[side]?.[1],
  },
  'hand-height-relative-head': {
    metricId: 'hand-height-relative-head-m',
    jointId: 'wrist-hand',
    aggregate: 'max',
    sideMode: 'left-right',
    read: (metrics, side) => metrics?.handHeightRelativeHeadM?.[side],
  },
  'hand-distance': {
    metricId: 'hand-distance-m',
    jointId: 'wrist-hand',
    aggregate: 'min',
    sideMode: 'none',
    read: (metrics) => metrics?.handDistanceM,
  },
  'head-chest-pitch-deg': {
    metricId: 'head-chest-pitch-deg',
    jointId: 'cervical-spine-head',
    aggregate: 'max',
    sideMode: 'none',
    read: (metrics) => metrics?.headChestPitchDeg,
  },
  'hips-height': {
    metricId: 'hips-height-m',
    jointId: 'hips-pelvis',
    aggregate: 'min',
    sideMode: 'none',
    read: (metrics) => metrics?.hipsHeightM,
  },
  'hips-height-max': {
    metricId: 'hips-height-m',
    jointId: 'hips-pelvis',
    aggregate: 'max',
    sideMode: 'none',
    read: (metrics) => metrics?.hipsHeightM,
  },
  'knee-flexion': {
    metricId: 'knee-flexion-deg',
    jointId: 'knee',
    aggregate: 'max',
    sideMode: 'left-right',
    read: (metrics, side) => metrics?.kneeFlexionDeg?.[side],
  },
  'palm-opposition': {
    metricId: 'palm-opposition',
    jointId: 'semantic-action',
    aggregate: 'min',
    sideMode: 'none',
    read: (metrics) => metrics?.palmOpposition?.dot,
  },
  'palm-opposition-alignment': {
    metricId: 'palm-opposition',
    jointId: 'semantic-action',
    aggregate: 'max',
    sideMode: 'none',
    read: (metrics) => metrics?.palmOpposition?.alignment,
  },
  'hand-contact-height': {
    metricId: 'hand-contact-height-m',
    jointId: 'semantic-action',
    aggregate: 'max',
    sideMode: 'none',
    read: (metrics) => metrics?.handContactHeightM,
  },
  'expression-weight': {
    metricId: 'expression-weight',
    jointId: 'semantic-action',
    aggregate: 'max',
    sideMode: 'preset',
    read: (metrics, side) => (metrics?.expressionWeights ? (metrics.expressionWeights[side] ?? 0) : null),
  },
  'finger-direction-up': {
    metricId: 'finger-direction',
    jointId: 'semantic-action',
    aggregate: 'max',
    sideMode: 'none',
    read: (metrics) => {
      const left = metrics?.fingerDirection?.left;
      const right = metrics?.fingerDirection?.right;
      if (!Array.isArray(left) || !Array.isArray(right)) return null;
      return Math.min(left[1], right[1]);
    },
  },
  'thumb-direction-up': {
    metricId: 'thumb-direction',
    jointId: 'semantic-action',
    aggregate: 'max',
    sideMode: 'none',
    read: (metrics) => {
      const left = metrics?.thumbDirection?.left;
      const right = metrics?.thumbDirection?.right;
      if (!Array.isArray(left) || !Array.isArray(right)) return null;
      return Math.min(left[1], right[1]);
    },
  },
});

const LEFT_RIGHT = ['left', 'right'];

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

function resultFinding({ expectation, spec, side, stat }) {
  const met = compare(stat.value, expectation.op, expectation.value);
  return makeFinding({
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
  });
}

function buildCycleExpectation(samples, expectation) {
  const threshold = Number.isFinite(expectation.threshold) ? expectation.threshold : 0.05;
  const count = countContactCycles(samples, threshold);
  const spec = {
    metricId: 'contact-cycle-count',
    jointId: 'semantic-action',
    aggregate: 'count',
  };
  return resultFinding({
    expectation,
    spec,
    side: 'both',
    stat: { value: count, timeSec: null, frame: null },
  });
}

export function buildExpectationFindings({ samples = [], expectations = [] } = {}) {
  const findings = [];
  if (!Array.isArray(expectations) || expectations.length === 0) return findings;

  for (const expectation of expectations) {
    if (!expectation || typeof expectation !== 'object') {
      findings.push(ignoredFinding(expectation, 'expectation 不是对象'));
      continue;
    }
    if (expectation.metric === 'contact-cycle-count') {
      if (samples.length === 0) {
        findings.push(ignoredFinding(expectation, '没有可用采样帧'));
        continue;
      }
      findings.push(buildCycleExpectation(samples, expectation));
      continue;
    }
    const spec = SUPPORTED_EXPECTATIONS[expectation.metric];
    if (!spec) {
      findings.push(ignoredFinding(expectation, '指标未列入已校准集合'));
      continue;
    }
    if (spec.sideMode === 'left-right' && !LEFT_RIGHT.includes(expectation.side)) {
      findings.push(ignoredFinding(expectation, `side 必须是 ${LEFT_RIGHT.join('/')}`));
      continue;
    }
    if (spec.sideMode === 'preset' && (typeof expectation.side !== 'string' || !expectation.side.trim())) {
      findings.push(ignoredFinding(expectation, 'side 必须是表情 preset 名'));
      continue;
    }
    if (samples.length === 0) {
      findings.push(ignoredFinding(expectation, '没有可用采样帧'));
      continue;
    }
    const side = spec.sideMode === 'none' ? null : expectation.side;
    const stat = scanExpectation(samples, spec, side);
    if (!stat) {
      findings.push(ignoredFinding(expectation, '采样中缺少该指标数值'));
      continue;
    }
    findings.push(resultFinding({ expectation, spec, side, stat }));
  }

  return findings;
}
