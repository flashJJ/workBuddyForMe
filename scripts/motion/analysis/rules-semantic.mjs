/** 动作语义规则：读取 VRMA asset.extras.semantic，对掌心相向/接触高度/表情/节奏给出 semantic-met/unmet。 */
import { makeFinding } from './finding.mjs';
import { countContactCycles } from './pose-metrics.mjs';

const PALM_DOT_MAX = -0.7;
const PALM_ALIGN_MIN = 0.7;
const FORWARD_Z_MIN = 0.7;
const DEFAULT_MIN_WEIGHT = 0.5;
const DEFAULT_MAX_DISTANCE_M = 0.05;

function semanticFinding({
  met,
  metricId,
  jointId = 'semantic-action',
  side = null,
  timeSec = null,
  frame = null,
  message,
  evidence = {},
  confidence = 'high',
}) {
  return makeFinding({
    ruleId: met ? 'semantic-met' : 'semantic-unmet',
    severity: met ? 'info' : 'warning',
    confidence,
    jointId,
    metricId,
    side,
    timeSec,
    frame,
    message,
    evidence,
  });
}

function closestHandFrame(samples) {
  let closest = null;
  samples.forEach((sample, index) => {
    const distance = sample.metrics?.handDistanceM;
    if (typeof distance !== 'number' || !Number.isFinite(distance)) return;
    if (!closest || distance < closest.distance) {
      closest = { distance, timeSec: sample.timeSec, frame: index };
    }
  });
  return closest;
}

function checkPalmDirection(samples, semantic, mode) {
  const parts = Array.isArray(semantic.contact?.parts) ? semantic.contact.parts : [];
  let side = parts.includes('rightHand') ? 'right' : (parts.includes('leftHand') ? 'left' : 'right');
  const axis = mode === 'forward' ? 2 : 1;
  const pick = (normal, best) => {
    if (mode === 'down') return !best || normal[axis] < best.value;
    return !best || normal[axis] > best.value;
  };
  let best = null;
  const scan = (targetSide) => {
    samples.forEach((sample, index) => {
      const normal = sample.metrics?.palmNormal?.[targetSide];
      if (!Array.isArray(normal) || normal.length !== 3) return;
      if (pick(normal, best)) best = { value: normal[axis], normal, timeSec: sample.timeSec, frame: index };
    });
  };
  scan(side);
  if (!best && side === 'right') {
    side = 'left';
    scan(side);
  }
  if (!best) return null;
  const met = mode === 'down' ? best.value <= -FORWARD_Z_MIN : best.value >= FORWARD_Z_MIN;
  const label = mode === 'forward' ? '朝前' : (mode === 'down' ? '朝下' : '朝上');
  const op = mode === 'down' ? '≤' : '≥';
  return semanticFinding({
    met,
    metricId: 'palm-normal',
    side,
    timeSec: best.timeSec,
    frame: best.frame,
    message: `${side} 掌心${label}极值 ${best.value} ${met ? '满足' : '不满足'} 阈值 ${op} ${mode === 'down' ? -FORWARD_Z_MIN : FORWARD_Z_MIN}`,
    evidence: { value: best.normal, axis: axis === 2 ? 'z' : 'y', extremum: best.value, threshold: FORWARD_Z_MIN, mode },
  });
}

function checkOpposedPalms(samples, candidateFrames, semantic, maxDistance) {
  const findings = [];
  let best = null;
  for (const { sample, index } of candidateFrames) {
    const opposition = sample.metrics?.palmOpposition;
    if (!opposition) continue;
    const score = -opposition.dot + opposition.alignment;
    if (!best || score > best.score) {
      best = {
        ...opposition,
        score,
        timeSec: sample.timeSec,
        frame: index,
        handDistanceM: sample.metrics.handDistanceM,
        handContactHeightM: sample.metrics.handContactHeightM,
      };
    }
  }
  if (!best) {
    findings.push(
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'palm-opposition',
        message: '缺少掌心法线数据，无法判定掌心相向（需要手指骨）',
        evidence: { palmRelation: semantic.palmRelation },
        calibrationRequired: true,
      }),
    );
    return findings;
  }
  const met = best.dot <= PALM_DOT_MAX && best.alignment >= PALM_ALIGN_MIN;
  findings.push(
    semanticFinding({
      met,
      metricId: 'palm-opposition',
      side: 'both',
      timeSec: best.timeSec,
      frame: best.frame,
      message:
        `双掌法线点积 ${best.dot}、有向对齐度 ${best.alignment}（左掌指向右手、右掌指向左手）` +
        `${met ? '满足' : '不满足'} 相向阈值（dot ≤ ${PALM_DOT_MAX} 且对齐 ≥ ${PALM_ALIGN_MIN}）`,
      evidence: {
        dot: best.dot,
        alignment: best.alignment,
        thresholds: { dotMax: PALM_DOT_MAX, alignmentMin: PALM_ALIGN_MIN },
        handDistanceM: best.handDistanceM,
        maxDistanceM: maxDistance,
      },
    }),
  );
  if (typeof best.handContactHeightM === 'number') {
    findings.push(
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'hand-contact-height-m',
        side: 'both',
        timeSec: best.timeSec,
        frame: best.frame,
        message: `接触帧双手中点相对胸口高度 ${best.handContactHeightM}m（未校准，仅记录）`,
        evidence: { handContactHeightM: best.handContactHeightM, height: semantic.contact?.height ?? null },
        calibrationRequired: true,
      }),
    );
  }
  return findings;
}

function checkEmotion(samples, semantic) {
  const preset = semantic.emotion?.preset;
  if (!preset) return [];
  const minWeight = Number.isFinite(semantic.emotion.minWeight) ? semantic.emotion.minWeight : DEFAULT_MIN_WEIGHT;
  let hasManager = false;
  let maxWeight = null;
  let peak = null;
  samples.forEach((sample, index) => {
    const weights = sample.metrics?.expressionWeights;
    if (weights === null || weights === undefined) return;
    hasManager = true;
    const weight = typeof weights[preset] === 'number' ? weights[preset] : 0;
    if (maxWeight === null || weight > maxWeight) {
      maxWeight = weight;
      peak = { timeSec: sample.timeSec, frame: index };
    }
  });
  if (!hasManager || maxWeight === null) {
    return [
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'expression-weight',
        message: `模型不支持表情读取，无法判定 ${preset} 表情`,
        evidence: { preset },
        calibrationRequired: true,
      }),
    ];
  }
  const met = maxWeight >= minWeight;
  return [
    semanticFinding({
      met,
      metricId: 'expression-weight',
      side: preset,
      timeSec: peak.timeSec,
      frame: peak.frame,
      message: `表情 ${preset} 峰值权重 ${maxWeight} ${met ? '满足' : '不满足'} 要求 ≥ ${minWeight}`,
      evidence: { preset, max: maxWeight, minWeight },
    }),
  ];
}

export function buildSemanticFindings({ samples = [], semantic } = {}) {
  const findings = [];
  if (!semantic || samples.length === 0) return findings;

  const parts = Array.isArray(semantic.contact?.parts) ? semantic.contact.parts : [];
  const hasBothHands = parts.includes('leftHand') && parts.includes('rightHand');
  const maxDistance = Number.isFinite(semantic.contact?.maxDistanceM)
    ? semantic.contact.maxDistanceM
    : DEFAULT_MAX_DISTANCE_M;

  if (semantic.palmRelation && !['opposed', 'forward', 'down', 'up', 'any'].includes(semantic.palmRelation)) {
    findings.push(
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'palm-relation',
        message: `未支持的 palmRelation=${semantic.palmRelation}，需人工评审`,
        evidence: { palmRelation: semantic.palmRelation },
        calibrationRequired: true,
      }),
    );
  }
  if (parts.length > 0 && !hasBothHands) {
    findings.push(
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'contact',
        message: `接触部位 ${parts.join('+')} 不在当前双手检查范围内，需人工评审`,
        evidence: { parts, axis: semantic.contact?.axis ?? null },
        calibrationRequired: true,
      }),
    );
  }
  if (semantic.contact?.axis && semantic.contact.axis !== 'palm-to-palm') {
    findings.push(
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'contact',
        message: `接触轴 ${semantic.contact.axis} 未校准（当前仅支持 palm-to-palm），需人工评审`,
        evidence: { axis: semantic.contact.axis },
        calibrationRequired: true,
      }),
    );
  }
  if (semantic.contact?.fingers && !['up', 'forward', 'any'].includes(semantic.contact.fingers)) {
    findings.push(
      makeFinding({
        ruleId: 'semantic-probe',
        severity: 'info',
        confidence: 'low',
        jointId: 'semantic-action',
        metricId: 'finger-direction',
        message: `未支持的 contact.fingers=${semantic.contact.fingers}，需人工评审`,
        evidence: { fingers: semantic.contact.fingers },
        calibrationRequired: true,
      }),
    );
  }

  if (hasBothHands) {
    const closest = closestHandFrame(samples);
    if (closest) {
      const met = closest.distance <= maxDistance;
      findings.push(
        semanticFinding({
          met,
          metricId: 'hand-distance-m',
          jointId: 'wrist-hand',
          side: 'both',
          timeSec: closest.timeSec,
          frame: closest.frame,
          message: `双手最小距离 ${closest.distance}m ${met ? '满足' : '不满足'} 接触阈值 ≤ ${maxDistance}m`,
          evidence: { min: closest.distance, maxDistanceM: maxDistance },
        }),
      );
    }
    const contactFrames = [];
    samples.forEach((sample, index) => {
      const distance = sample.metrics?.handDistanceM;
      if (typeof distance === 'number' && distance <= maxDistance) contactFrames.push({ sample, index });
    });
    const candidates = contactFrames.length > 0
      ? contactFrames
      : (closest ? [{ sample: samples[closest.frame], index: closest.frame }] : []);
    if (semantic.palmRelation === 'opposed') {
      findings.push(...checkOpposedPalms(samples, candidates, semantic, maxDistance));
    }
    if (semantic.rhythm?.cycles) {
      const count = countContactCycles(samples, maxDistance);
      const met = count >= semantic.rhythm.cycles;
      findings.push(
        semanticFinding({
          met,
          metricId: 'contact-cycle-count',
          side: 'both',
          message: `接触周期 ${count} 次 ${met ? '满足' : '不满足'} 要求 ≥ ${semantic.rhythm.cycles} 次`,
          evidence: { count, cycles: semantic.rhythm.cycles, threshold: maxDistance },
        }),
      );
    }
    let minOrder = null;
    let orderFrame = null;
    for (const { sample, index } of candidates) {
      const order = sample.metrics?.handAxisOrder;
      if (typeof order !== 'number' || !Number.isFinite(order)) continue;
      if (minOrder === null || order < minOrder) {
        minOrder = order;
        orderFrame = { timeSec: sample.timeSec, frame: index };
      }
    }
    if (minOrder !== null) {
      const met = minOrder >= 0.2;
      findings.push(
        semanticFinding({
          met,
          metricId: 'hand-order',
          side: 'both',
          timeSec: orderFrame.timeSec,
          frame: orderFrame.frame,
          message: `接触窗双手连线与肩线方向一致性最小 ${minOrder} ${met ? '满足' : '不满足'} ≥ 0.2（避免双手越过中心/穿插）`,
          evidence: { minOrder, threshold: 0.2 },
        }),
      );
    }
  }

  if (hasBothHands && semantic.contact?.fingers === 'up') {
    const frames = samples.map((sample, index) => ({ sample, index })).filter(({ sample }) => {
      const distance = sample.metrics?.handDistanceM;
      return typeof distance === 'number' && distance <= maxDistance;
    });
    const pool = frames.length > 0 ? frames : (closestHandFrame(samples) ? [{ sample: samples[closestHandFrame(samples).frame], index: closestHandFrame(samples).frame }] : []);
    let best = null;
    for (const { sample, index } of pool) {
      const left = sample.metrics?.fingerDirection?.left;
      const right = sample.metrics?.fingerDirection?.right;
      if (!Array.isArray(left) || !Array.isArray(right)) continue;
      const minY = Math.min(left[1], right[1]);
      if (!best || minY > best.minY) best = { minY, left, right, timeSec: sample.timeSec, frame: index };
    }
    if (best) {
      const met = best.minY >= 0.5;
      findings.push(
        semanticFinding({
          met,
          metricId: 'finger-direction',
          side: 'both',
          timeSec: best.timeSec,
          frame: best.frame,
          message: `接触帧手指方向 y 最小 ${best.minY} ${met ? '满足' : '不满足'} 朝上阈值 ≥ 0.5（避免拇指朝下/手背观感）`,
          evidence: { left: best.left, right: best.right, minY: best.minY, threshold: 0.5 },
        }),
      );
    }
    let bestThumb = null;
    for (const { sample, index } of pool) {
      const left = sample.metrics?.thumbDirection?.left;
      const right = sample.metrics?.thumbDirection?.right;
      if (!Array.isArray(left) || !Array.isArray(right)) continue;
      const minY = Math.min(left[1], right[1]);
      if (!bestThumb || minY > bestThumb.minY) bestThumb = { minY, left, right, timeSec: sample.timeSec, frame: index };
    }
    if (bestThumb) {
      const met = bestThumb.minY >= 0.2;
      findings.push(
        semanticFinding({
          met,
          metricId: 'thumb-direction',
          side: 'both',
          timeSec: bestThumb.timeSec,
          frame: bestThumb.frame,
          message: `接触帧拇指方向 y 最小 ${bestThumb.minY} ${met ? '满足' : '不满足'} 朝上阈值 ≥ 0.2（避免拇指朝下）`,
          evidence: { left: bestThumb.left, right: bestThumb.right, minY: bestThumb.minY, threshold: 0.2 },
        }),
      );
    }
  }

  if (['forward', 'down', 'up'].includes(semantic.palmRelation)) {
    const palm = checkPalmDirection(samples, semantic, semantic.palmRelation);
    if (palm) findings.push(palm);
  }

  findings.push(...checkEmotion(samples, semantic));
  return findings;
}
