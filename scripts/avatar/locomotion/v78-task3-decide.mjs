/**
 * v7.8 Task 3 决策聚合（纯逻辑）：按 freeze-2026-12-17.md 第 5 节给出 go/no-go/blocked。
 * 优先级：任一候选/兼容/自然度未达标 -> no-go；无未达标但存在冻结/标定/样本量/
 * 资源不可用/采集失败/自然度待确认 -> blocked；全部通过 -> go。
 * 只汇总检查项，不修改冻结阈值，不删除失败样本。
 */
export const FROZEN_T3_MODELS = Object.freeze({
  'vrm:builtin:feibi': Object.freeze({
    rig: 'vrm0', modelScale: 0.913159, legLength: 0.72177, groundY: 0.038816,
  }),
  'vrm:vrm-599fc2c0-b347-4b31-8bc3-1fd9ea2dc0e6.vrm': Object.freeze({
    rig: 'vrm1', modelScale: 1.057103, legLength: 0.81236, groundY: 0.105667,
  }),
});

export const FROZEN_T3_ENVIRONMENT = Object.freeze({
  windowBoundsDIP: Object.freeze({ width: 271, height: 480 }),
  host: Object.freeze([271, 481]),
  camera: Object.freeze({ fov: 35, z: 3 }),
  dipToMeters: 0.00393304,
  maxRelativeDeviation: 0.005,
});

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const round = (value, digits = 6) => finite(value) ? Number(value.toFixed(digits)) : null;

function relDeviation(observed, expected) {
  if (!finite(observed) || !finite(expected) || expected === 0) return null;
  return Math.abs(observed - expected) / Math.abs(expected);
}

/** 重新采集标定与 Task 1/冻结表比较；任一 window/host/camera/scale/leg/dip 偏差 >0.5% 即 blocked。 */
export function calibrationRecheck({ modelToken, calibration, windowBounds = null }) {
  const frozen = FROZEN_T3_MODELS[modelToken];
  if (!frozen) return { modelToken, ok: false, reason: 'unknown-model', fields: {} };
  const cal = calibration && typeof calibration === 'object' ? calibration : {};
  const fields = {};
  const add = (name, observed, expected) => {
    const deviation = relDeviation(observed, expected);
    fields[name] = { observed: round(observed, 8), expected, deviation: round(deviation, 6),
      ok: deviation !== null && deviation <= FROZEN_T3_ENVIRONMENT.maxRelativeDeviation };
  };
  const bounds = windowBounds ?? cal.windowBounds ?? null;
  add('window.width', bounds?.width, FROZEN_T3_ENVIRONMENT.windowBoundsDIP.width);
  add('window.height', bounds?.height, FROZEN_T3_ENVIRONMENT.windowBoundsDIP.height);
  add('host.width', Array.isArray(cal.host) ? cal.host[0] : null, FROZEN_T3_ENVIRONMENT.host[0]);
  add('host.height', Array.isArray(cal.host) ? cal.host[1] : null, FROZEN_T3_ENVIRONMENT.host[1]);
  add('camera.fov', cal.camera?.fov, FROZEN_T3_ENVIRONMENT.camera.fov);
  add('camera.z', Array.isArray(cal.camera?.position) ? cal.camera.position[2] : null,
    FROZEN_T3_ENVIRONMENT.camera.z);
  add('modelScale', cal.modelScale, frozen.modelScale);
  add('legLength', cal.legLength, frozen.legLength);
  add('dipToMeters', cal.dipToMeters, FROZEN_T3_ENVIRONMENT.dipToMeters);
  const failedFields = Object.entries(fields).filter(([, item]) => !item.ok).map(([name]) => name);
  return {
    modelToken, ok: failedFields.length === 0,
    reason: failedFields.length ? 'calibration-deviation' : null,
    failedFields, fields,
  };
}

/**
 * @param {object} input
 * @param {{approved?: boolean, approvedAt?: string, approvedBy?: string, thresholdsFrozen?: boolean}} input.freeze
 * @param {Array<{modelToken:string, ok:boolean, reason?:string, failedFields?:string[], fields?:object}>} input.calibrations
 * @param {Array<{modelToken:string, mode:'baseline'|'candidate', round:number, scenario:string, checks:Array<{id:string,status:string,value?:any,threshold?:any}>}>} input.runs
 * @param {{status:'pass'|'fail'|'unavailable', checks:Array<any>}} input.resources
 * @param {{passed?: boolean, detail?: string, checks?: Array<any>}} input.compatibility
 * @param {{score?: number|null, threshold?: number, reviewer?: string}} input.naturalness
 */
export function aggregateTask3Decision(input = {}) {
  const failed = [];
  const blocked = [];
  const freeze = input.freeze ?? {};
  if (!(freeze.approved === true && freeze.approvedAt && freeze.approvedBy && freeze.thresholdsFrozen !== false)) {
    blocked.push({ source: 'freeze', reason: 'freeze-approval-or-thresholds-missing' });
  }
  const calibrations = Array.isArray(input.calibrations) ? input.calibrations : [];
  const expectedModels = Object.keys(FROZEN_T3_MODELS);
  for (const modelToken of expectedModels) {
    const item = calibrations.find((row) => row?.modelToken === modelToken);
    if (!item) { blocked.push({ source: 'calibration', modelToken, reason: 'missing-calibration' }); continue; }
    if (!item.ok) {
      blocked.push({ source: 'calibration', modelToken, reason: item.reason ?? 'calibration-failed',
        failedFields: item.failedFields ?? [] });
    }
  }
  const runs = Array.isArray(input.runs) ? input.runs : [];
  let candidateChecks = 0, baselineChecks = 0;
  for (const run of runs) {
    if (!run || !Array.isArray(run.checks)) continue;
    for (const item of run.checks) {
      const base = {
        source: 'run', modelToken: run.modelToken, mode: run.mode, round: run.round,
        scenario: run.scenario, check: item.id,
      };
      if (!item || item.status === 'pass' || item.status === 'not_applicable') {
        if (run.mode === 'candidate') candidateChecks += 1; else baselineChecks += 1;
        continue;
      }
      if (run.mode === 'candidate') {
        candidateChecks += 1;
        if (item.status === 'fail') failed.push({ ...base, status: item.status, value: item.value ?? null,
          threshold: item.threshold ?? null });
        else blocked.push({ ...base, status: item.status, value: item.value ?? null });
      } else {
        baselineChecks += 1;
        // baseline 是参照数据：异常视为采集/测量无效（blocked），不作为候选达标判据。
        blocked.push({ ...base, status: 'baseline-' + item.status, value: item.value ?? null });
      }
    }
  }
  const compatibility = input.compatibility;
  if (!compatibility || compatibility.passed !== true) {
    if (compatibility && compatibility.passed === false) {
      failed.push({ source: 'compatibility', reason: compatibility.detail ?? 'compatibility-failed' });
    } else {
      blocked.push({ source: 'compatibility', reason: compatibility?.detail ?? 'missing-compatibility-check' });
    }
  }
  const naturalness = input.naturalness;
  const naturalThreshold = finite(naturalness?.threshold) ? naturalness.threshold : 4;
  if (!naturalness || !finite(naturalness?.score)) {
    blocked.push({ source: 'naturalness', reason: 'user-rating-missing' });
  } else if (naturalness.score < naturalThreshold) {
    failed.push({ source: 'naturalness', score: naturalness.score, threshold: naturalThreshold,
      reason: 'naturalness-below-threshold' });
  }
  const resources = input.resources;
  if (!resources || !resources.status) {
    blocked.push({ source: 'resources', reason: 'missing-resource-evaluation' });
  } else if (resources.status === 'fail') {
    const failing = (resources.checks ?? []).filter((item) => item.status === 'fail')
      .map((item) => ({ model: item.model ?? null, check: item.id ?? null }));
    for (const item of failing) failed.push({ source: 'resources', ...item });
    if (failing.length === 0) failed.push({ source: 'resources', reason: 'resource-budget-failed' });
  } else if (resources.status === 'unavailable') {
    const unavailable = (resources.checks ?? []).filter((item) => item.status === 'unavailable')
      .map((item) => ({ model: item.model ?? null, check: item.id ?? null }));
    for (const item of unavailable) blocked.push({ source: 'resources', ...item });
    if (unavailable.length === 0) blocked.push({ source: 'resources', reason: 'resource-unavailable' });
  } else if (resources.status !== 'pass') {
    blocked.push({ source: 'resources', reason: 'resource-status-unknown' });
  }
  if (runs.length === 0) blocked.push({ source: 'runs', reason: 'missing-runs' });
  const verdict = failed.length > 0 ? 'no-go' : blocked.length > 0 ? 'blocked' : 'go';
  return {
    verdict, failed, blocked,
    summary: { candidateChecks, baselineChecks, runCount: runs.length },
  };
}
