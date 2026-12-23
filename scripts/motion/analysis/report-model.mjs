/**
 * VRMA 关节分析报告模型：指标汇总、findings 归一化与 Markdown 摘要。
 * 报告 schema 为 wbfm-joint-analysis/v0.1.0；默认 report-only，不直接决定阻断。
 */
import crypto from 'node:crypto';

export const ANALYSIS_SCHEMA_VERSION = 'wbfm-joint-analysis/v0.1.0';

const SCALAR_SERIES = [
  { key: 'elbowFlexionDeg', metricId: 'elbow-flexion-deg', jointId: 'elbow-forearm', sides: ['left', 'right'] },
  { key: 'kneeFlexionDeg', metricId: 'knee-flexion-deg', jointId: 'knee', sides: ['left', 'right'] },
  { key: 'wristFlexionDeg', metricId: 'wrist-flexion-deg', jointId: 'wrist-hand', sides: ['left', 'right'] },
  { key: 'handHeightRelativeHeadM', metricId: 'hand-height-relative-head-m', jointId: 'wrist-hand', sides: ['left', 'right'] },
  { key: 'footHeightM', metricId: 'foot-height-m', jointId: 'ankle-foot-toes', sides: ['left', 'right'] },
  { key: 'footHorizontalSpeedMps', metricId: 'foot-horizontal-speed-mps', jointId: 'ankle-foot-toes', sides: ['left', 'right'] },
];

const AXIAL_SERIES = [
  { key: 'hipsHeightM', metricId: 'hips-height-m', jointId: 'hips-pelvis', side: 'axial' },
  { key: 'headChestPitchDeg', metricId: 'head-chest-pitch-deg', jointId: 'cervical-spine-head', side: 'axial' },
  { key: 'headTiltFromVerticalDeg', metricId: 'head-vertical-tilt-deg', jointId: 'cervical-spine-head', side: 'axial' },
  { key: 'trunkFoldDeg', metricId: 'trunk-fold-deg', jointId: 'thoracic-lumbar-pelvis', side: 'axial' },
  { key: 'handDistanceM', metricId: 'hand-distance-m', jointId: 'wrist-hand', side: 'both' },
  { key: 'handContactHeightM', metricId: 'hand-contact-height-m', jointId: 'semantic-action', side: 'both' },
];

const VECTOR_SERIES = [
  { key: 'palmNormal', metricId: 'palm-normal', jointId: 'wrist-hand', sides: ['left', 'right'] },
];

export function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function round(value, digits = 4) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function statsOfNumbers(values) {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return {
    min: round(min),
    max: round(max),
    p50: round(median(values)),
  };
}

function finiteNumbers(values) {
  return values.filter((value) => typeof value === 'number' && Number.isFinite(value));
}

/** 把逐帧 samples 汇总成按 metricId/jointId/side 的 min/max/p50 列表。 */
export function summarizeMetrics(samples = []) {
  const entries = [];

  for (const series of SCALAR_SERIES) {
    for (const side of series.sides) {
      const values = finiteNumbers(samples.map((sample) => sample.metrics?.[series.key]?.[side]));
      if (values.length === 0) continue;
      entries.push({
        metricId: series.metricId,
        jointId: series.jointId,
        side,
        valueType: 'scalar',
        ...statsOfNumbers(values),
        count: values.length,
      });
    }
  }

  for (const series of AXIAL_SERIES) {
    const values = finiteNumbers(samples.map((sample) => sample.metrics?.[series.key]));
    if (values.length === 0) continue;
    entries.push({
      metricId: series.metricId,
      jointId: series.jointId,
      side: series.side,
      valueType: 'scalar',
      ...statsOfNumbers(values),
      count: values.length,
    });
  }

  for (const series of VECTOR_SERIES) {
    for (const side of series.sides) {
      const vectors = samples
        .map((sample) => sample.metrics?.[series.key]?.[side])
        .filter((value) => Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n)));
      if (vectors.length === 0) continue;
      const min = [0, 1, 2].map((axis) => round(Math.min(...vectors.map((v) => v[axis]))));
      const max = [0, 1, 2].map((axis) => round(Math.max(...vectors.map((v) => v[axis]))));
      const p50 = [0, 1, 2].map((axis) => round(median(vectors.map((v) => v[axis]))));
      entries.push({
        metricId: series.metricId,
        jointId: series.jointId,
        side,
        valueType: 'vector3',
        min,
        max,
        p50,
        count: vectors.length,
      });
    }
  }

  const weightedSamples = samples.filter(
    (sample) => sample.metrics?.expressionWeights && typeof sample.metrics.expressionWeights === 'object',
  );
  if (weightedSamples.length > 0) {
    const presets = new Set();
    for (const sample of weightedSamples) {
      for (const name of Object.keys(sample.metrics.expressionWeights)) presets.add(name);
    }
    for (const preset of [...presets].sort()) {
      const values = weightedSamples.map((sample) => {
        const value = sample.metrics.expressionWeights[preset];
        return typeof value === 'number' && Number.isFinite(value) ? value : 0;
      });
      entries.push({
        metricId: 'expression-weight',
        jointId: 'semantic-action',
        side: preset,
        valueType: 'scalar',
        ...statsOfNumbers(values),
        count: values.length,
      });
    }
  }

  return entries;
}

export function normalizeFinding(finding = {}) {
  return {
    ruleId: finding.ruleId ?? 'unknown-rule',
    severity: finding.severity ?? 'info',
    confidence: finding.confidence ?? 'low',
    jointId: finding.jointId ?? null,
    metricId: finding.metricId ?? null,
    side: finding.side ?? null,
    timeSec: finding.timeSec ?? null,
    frame: finding.frame ?? null,
    message: finding.message ?? '',
    evidence: finding.evidence && typeof finding.evidence === 'object' ? finding.evidence : {},
    calibrationRequired: Boolean(finding.calibrationRequired),
  };
}

export function summarizeFindings(findings = []) {
  const normalized = findings.map(normalizeFinding);
  return {
    errors: normalized.filter((finding) => finding.severity === 'error').length,
    warnings: normalized.filter((finding) => finding.severity === 'warning').length,
    infos: normalized.filter((finding) => finding.severity === 'info' && !finding.calibrationRequired).length,
    calibrationRequired: normalized.filter((finding) => finding.calibrationRequired).length,
  };
}

export function buildAnalysisReport({
  vrm,
  vrma,
  samples = [],
  findings = [],
  generatedAt = new Date().toISOString(),
}) {
  const normalizedFindings = findings.map(normalizeFinding);
  return {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    generatedAt,
    vrm: {
      file: vrm?.file ?? null,
      rig: vrm?.rig ?? 'unknown',
      sha256: vrm?.sha256 ?? null,
    },
    vrma: {
      file: vrma?.file ?? null,
      sha256: vrma?.sha256 ?? null,
      bytes: vrma?.bytes ?? null,
      durationSec: vrma?.durationSec ?? 0,
      sampleFps: vrma?.sampleFps ?? 30,
    },
    summary: {
      samples: samples.length,
      ...summarizeFindings(normalizedFindings),
    },
    metrics: summarizeMetrics(samples),
    findings: normalizedFindings,
  };
}

function formatCell(value) {
  return Array.isArray(value) ? `[${value.join(', ')}]` : String(value);
}

function formatReportMarkdown(report) {
  const lines = [];
  lines.push('# VRMA 关节分析报告');
  lines.push('');
  lines.push(`- VRM: ${report.vrm.file} (${report.vrm.rig}) sha256:${String(report.vrm.sha256).slice(0, 12)}…`);
  lines.push(
    `- VRMA: ${report.vrma.file} sha256:${String(report.vrma.sha256).slice(0, 12)}… ` +
      `(${report.vrma.durationSec}s @${report.vrma.sampleFps}fps)`,
  );
  lines.push(
    `- 采样: ${report.summary.samples} 帧 | errors ${report.summary.errors} / warnings ${report.summary.warnings} / ` +
      `infos ${report.summary.infos} / calibrationRequired ${report.summary.calibrationRequired}`,
  );
  lines.push('');
  lines.push('## 指标范围');
  lines.push('');
  lines.push('| 指标 | 关节 | 侧 | min | p50 | max | 样本 |');
  lines.push('|---|---|---|---:|---:|---:|---:|');
  for (const metric of report.metrics) {
    lines.push(
      `| ${metric.metricId} | ${metric.jointId} | ${metric.side} | ${formatCell(metric.min)} | ` +
        `${formatCell(metric.p50)} | ${formatCell(metric.max)} | ${metric.count} |`,
    );
  }
  lines.push('');
  lines.push('## Findings');
  lines.push('');
  if (report.findings.length === 0) {
    lines.push('- 无');
  } else {
    for (const finding of report.findings) {
      const at = finding.timeSec !== null ? ` @${finding.timeSec}s` : '';
      const calibration = finding.calibrationRequired ? ' [calibrationRequired]' : '';
      lines.push(`- [${finding.severity}] ${finding.ruleId}${at}${calibration}: ${finding.message}`);
    }
  }
  return lines.join('\n');
}

/** 单报告或多报告（VRM0 + VRM1）→ Markdown 摘要。 */
export function formatMarkdownSummary(reportOrReports) {
  const reports = Array.isArray(reportOrReports) ? reportOrReports : [reportOrReports];
  return reports.map(formatReportMarkdown).join('\n\n---\n\n');
}
