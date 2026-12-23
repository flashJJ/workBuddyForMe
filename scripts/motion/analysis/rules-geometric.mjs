/** 几何护栏规则：读取 joint-limits.json 的 animationGuard，对逐帧世界坐标指标给出 warning/info。 */
import { makeFinding } from './finding.mjs';

const FOOT_SLIDE_SPEED_MPS = 0.5;
const FOOT_CONTACT_HEIGHT_M = 0.1;

function guardOf(catalog, jointId, dofId) {
  const joint = catalog?.joints?.find((item) => item.id === jointId);
  const dof = joint?.dof?.find((item) => item.id === dofId);
  return dof?.animationGuard ?? {};
}

function scanScalar(samples, getter) {
  let min = null;
  let max = null;
  let minTime = null;
  let maxTime = null;
  let minFrame = null;
  let maxFrame = null;
  samples.forEach((sample, index) => {
    const value = getter(sample.metrics);
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    if (max === null || value > max) {
      max = value;
      maxTime = sample.timeSec;
      maxFrame = index;
    }
    if (min === null || value < min) {
      min = value;
      minTime = sample.timeSec;
      minFrame = index;
    }
  });
  return { min, max, minTime, maxTime, minFrame, maxFrame };
}

function pushAngleGuard(findings, { samples, catalog, jointId, dofId, guardKey, metricId, metricKey, sides, confidence, calibrationRequired = false }) {
  const limit = guardOf(catalog, jointId, dofId)[guardKey];
  if (!(typeof limit === 'number' && limit > 0)) return;
  for (const targetSide of sides) {
    const stat = scanScalar(samples, (metrics) =>
      targetSide === 'axial' ? metrics?.[metricKey] : metrics?.[metricKey]?.[targetSide],
    );
    if (stat.max !== null && stat.max > limit) {
      findings.push(
        makeFinding({
          ruleId: `${metricId}-exceeds-guard`,
          severity: 'warning',
          confidence,
          jointId,
          metricId,
          side: targetSide,
          timeSec: stat.maxTime,
          frame: stat.maxFrame,
          message: `${targetSide} ${metricId} 峰值 ${stat.max}° 超过动画护栏 ${limit}°`,
          evidence: { value: stat.max, guard: limit, guardKey },
          calibrationRequired,
        }),
      );
    }
  }
}

export function buildGeometricFindings({ samples = [], catalog } = {}) {
  const findings = [];
  if (samples.length === 0 || !catalog) return findings;

  // 肘：几何 3 点夹角，超过峰值护栏即 warning（不区分反折方向，方向需额外探针）。
  pushAngleGuard(findings, {
    samples,
    catalog,
    jointId: 'elbow-forearm',
    dofId: 'elbow-flexion-extension',
    guardKey: 'peakFlexionDegMax',
    metricId: 'elbow-flexion-deg',
    metricKey: 'elbowFlexionDeg',
    sides: ['left', 'right'],
    confidence: 'high',
  });

  // 膝：用深蹲上限作粗护栏；步态/坐姿细分阈值留待校准。
  pushAngleGuard(findings, {
    samples,
    catalog,
    jointId: 'knee',
    dofId: 'knee-flexion-extension',
    guardKey: 'deepSquatFlexionDegMax',
    metricId: 'knee-flexion-deg',
    metricKey: 'kneeFlexionDeg',
    sides: ['left', 'right'],
    confidence: 'high',
  });

  // 腕：几何折角不区分掌屈/背屈/尺桡偏，先按掌屈上限给 warning。
  pushAngleGuard(findings, {
    samples,
    catalog,
    jointId: 'wrist-hand',
    dofId: 'wrist-palmar-dorsiflexion',
    guardKey: 'palmarFlexionDegMax',
    metricId: 'wrist-flexion-deg',
    metricKey: 'wristFlexionDeg',
    sides: ['left', 'right'],
    confidence: 'medium',
  });

  // 头相对胸的前倾：检测断头式鞠躬/头部过度前折。
  pushAngleGuard(findings, {
    samples,
    catalog,
    jointId: 'cervical-spine-head',
    dofId: 'neck-flexion-extension',
    guardKey: 'flexionDegMax',
    metricId: 'head-chest-pitch-deg',
    metricKey: 'headChestPitchDeg',
    sides: ['axial'],
    confidence: 'medium',
  });

  // 脊柱分段折叠：VRM 脊柱骨数量有限，低置信度并标记需要校准。
  pushAngleGuard(findings, {
    samples,
    catalog,
    jointId: 'thoracic-lumbar-pelvis',
    dofId: 'trunk-flexion-extension',
    guardKey: 'distributedBowTotalDegMax',
    metricId: 'trunk-fold-deg',
    metricKey: 'trunkFoldDeg',
    sides: ['axial'],
    confidence: 'low',
    calibrationRequired: true,
  });

  // 低置信度指标显式标记需要校准，避免被误当硬门禁。
  const trunkStat = scanScalar(samples, (metrics) => metrics?.trunkFoldDeg);
  if (trunkStat.max !== null) {
    findings.push(
      makeFinding({
        ruleId: 'trunk-fold-deg-calibration-required',
        severity: 'info',
        confidence: 'low',
        jointId: 'thoracic-lumbar-pelvis',
        metricId: 'trunk-fold-deg',
        side: 'axial',
        timeSec: trunkStat.maxTime,
        frame: trunkStat.maxFrame,
        message: `trunk-fold-deg 为低置信度近似指标（当前样本范围 ${trunkStat.min}–${trunkStat.max}°），需按 VRM0/VRM1 基线校准后再考虑门禁`,
        evidence: { min: trunkStat.min, max: trunkStat.max },
        calibrationRequired: true,
      }),
    );
  }

  // 脚滑嫌疑：只在接地高度附近检查水平速度；未校准，低置信度。
  for (const side of ['left', 'right']) {
    let worst = null;
    samples.forEach((sample, index) => {
      const speed = sample.metrics?.footHorizontalSpeedMps?.[side];
      const height = sample.metrics?.footHeightM?.[side];
      if (typeof speed !== 'number' || typeof height !== 'number') return;
      if (height > FOOT_CONTACT_HEIGHT_M || speed <= FOOT_SLIDE_SPEED_MPS) return;
      if (!worst || speed > worst.speed) worst = { speed, height, timeSec: sample.timeSec, frame: index };
    });
    if (worst) {
      findings.push(
        makeFinding({
          ruleId: 'foot-slide-suspicion',
          severity: 'warning',
          confidence: 'low',
          jointId: 'ankle-foot-toes',
          metricId: 'foot-horizontal-speed-mps',
          side,
          timeSec: worst.timeSec,
          frame: worst.frame,
          message: `${side} 脚在接地高度附近水平速度 ${worst.speed} m/s 超过嫌疑阈值 ${FOOT_SLIDE_SPEED_MPS} m/s（未校准）`,
          evidence: {
            speed: worst.speed,
            height: worst.height,
            thresholds: { speedMps: FOOT_SLIDE_SPEED_MPS, heightM: FOOT_CONTACT_HEIGHT_M },
          },
          calibrationRequired: true,
        }),
      );
    }
  }

  // 信息性探针：峰值手高、掌心法线、手距与脚速，供评审引用。
  for (const side of ['left', 'right']) {
    const handStat = scanScalar(samples, (metrics) => metrics?.handHeightRelativeHeadM?.[side]);
    if (handStat.max !== null) {
      findings.push(
        makeFinding({
          ruleId: 'hand-height-peak',
          severity: 'info',
          confidence: 'high',
          jointId: 'wrist-hand',
          metricId: 'hand-height-relative-head-m',
          side,
          timeSec: handStat.maxTime,
          frame: handStat.maxFrame,
          message: `${side} 手相对头最高 ${handStat.max} m（最低 ${handStat.min} m）`,
          evidence: { max: handStat.max, min: handStat.min },
        }),
      );
    }
    const footStat = scanScalar(samples, (metrics) => metrics?.footHorizontalSpeedMps?.[side]);
    if (footStat.max !== null) {
      findings.push(
        makeFinding({
          ruleId: 'foot-speed-max',
          severity: 'info',
          confidence: 'medium',
          jointId: 'ankle-foot-toes',
          metricId: 'foot-horizontal-speed-mps',
          side,
          timeSec: footStat.maxTime,
          frame: footStat.maxFrame,
          message: `${side} 脚水平速度峰值 ${footStat.max} m/s`,
          evidence: { max: footStat.max },
        }),
      );
    }
  }

  const distanceStat = scanScalar(samples, (metrics) => metrics?.handDistanceM);
  if (distanceStat.min !== null) {
    findings.push(
      makeFinding({
        ruleId: 'hand-distance-min',
        severity: 'info',
        confidence: 'high',
        jointId: 'wrist-hand',
        metricId: 'hand-distance-m',
        side: 'both',
        timeSec: distanceStat.minTime,
        frame: distanceStat.minFrame,
        message: `双手最小距离 ${distanceStat.min} m（最大 ${distanceStat.max} m）`,
        evidence: { min: distanceStat.min, max: distanceStat.max },
      }),
    );
  }

  let peakHand = null;
  samples.forEach((sample, index) => {
    const value = sample.metrics?.handHeightRelativeHeadM?.right;
    const normal = sample.metrics?.palmNormal?.right;
    if (typeof value !== 'number' || !Array.isArray(normal)) return;
    if (!peakHand || value > peakHand.value) peakHand = { value, normal, timeSec: sample.timeSec, frame: index };
  });
  if (peakHand) {
    findings.push(
      makeFinding({
        ruleId: 'palm-normal-at-peak',
        severity: 'info',
        confidence: 'medium',
        jointId: 'wrist-hand',
        metricId: 'palm-normal',
        side: 'right',
        timeSec: peakHand.timeSec,
        frame: peakHand.frame,
        message: `右手峰值掌心法线 [${peakHand.normal.join(', ')}]（z=${peakHand.normal[2]}）`,
        evidence: { value: peakHand.normal, z: peakHand.normal[2], handHeightRelativeHeadM: peakHand.value },
      }),
    );
  }

  return findings;
}
