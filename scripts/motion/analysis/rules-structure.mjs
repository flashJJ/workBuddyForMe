/** 结构类 findings：复用 inspect-vrma 的 errors/warnings，并生成采样覆盖信息。 */
import { makeFinding } from './finding.mjs';

export function buildStructureFindings(inspectReport) {
  const findings = [];
  if (!inspectReport) return findings;
  for (const message of inspectReport.errors ?? []) {
    findings.push(
      makeFinding({
        ruleId: 'vrma-structure',
        severity: 'error',
        confidence: 'high',
        message,
        evidence: { source: 'inspect-vrma', ok: false },
      }),
    );
  }
  for (const message of inspectReport.warnings ?? []) {
    findings.push(
      makeFinding({
        ruleId: 'vrma-structure-warning',
        severity: 'warning',
        confidence: 'medium',
        message,
        evidence: { source: 'inspect-vrma', ok: true },
      }),
    );
  }
  return findings;
}

export function buildCoverageFindings(sampleResult, rig) {
  if (!sampleResult) return [];
  return [
    makeFinding({
      ruleId: 'analysis-coverage',
      severity: 'info',
      confidence: 'high',
      message: `采样 ${sampleResult.samples.length} 帧（${sampleResult.durationSec}s @${sampleResult.sampleFps}fps，rig=${rig}）`,
      evidence: {
        samples: sampleResult.samples.length,
        durationSec: sampleResult.durationSec,
        sampleFps: sampleResult.sampleFps,
        rig,
      },
    }),
  ];
}
