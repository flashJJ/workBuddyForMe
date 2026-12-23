/** finding 工厂：统一字段形状，保证 report-model 归一化前字段齐全。 */
export function makeFinding({
  ruleId,
  severity,
  confidence,
  jointId = null,
  metricId = null,
  side = null,
  timeSec = null,
  frame = null,
  message,
  evidence = {},
  calibrationRequired = false,
}) {
  return {
    ruleId,
    severity,
    confidence,
    jointId,
    metricId,
    side,
    timeSec,
    frame,
    message,
    evidence,
    calibrationRequired,
  };
}
