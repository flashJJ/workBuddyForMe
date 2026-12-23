/**
 * 世界坐标几何指标：从 VRM normalized humanoid 骨骼采样姿态角度/距离/掌心法线/脚部速度。
 * 不直接解释 local Euler；不依赖 WebGL，输入可以是真实 vrm 或带 humanoid.getNormalizedBoneNode 的替身。
 */

const CORE_BONES = [
  'hips', 'spine', 'head',
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

const SIDES = ['left', 'right'];
const UP = { x: 0, y: 1, z: 0 };
const EXPRESSION_PRESET_NAMES = [
  'happy', 'angry', 'sad', 'relaxed', 'surprised',
  'aa', 'ih', 'ou', 'ee', 'oh',
  'blink', 'blinkLeft', 'blinkRight',
  'lookUp', 'lookDown', 'lookLeft', 'lookRight', 'neutral',
];

function round(value, digits = 6) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function length(v) {
  return Math.hypot(v.x, v.y, v.z);
}

function normalize(v) {
  const len = length(v);
  if (!(len > 1e-8)) return null;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/** 两向量夹角（度）；零向量或非法输入返回 null。 */
export function angleBetweenVectors(a, b) {
  if (!a || !b) return null;
  const la = length(a);
  const lb = length(b);
  if (!(la > 1e-8) || !(lb > 1e-8)) return null;
  const cos = Math.max(-1, Math.min(1, dot(a, b) / (la * lb)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export function distanceBetweenPoints(a, b) {
  if (!a || !b) return null;
  return length(sub(a, b));
}

/**
 * 取 normalized humanoid 骨节点的世界坐标（纯 {x,y,z}）。
 * 缺失骨返回 null，不伪造 0。
 */
export function worldPoint(vrm, boneName) {
  const node = vrm?.humanoid?.getNormalizedBoneNode?.(boneName);
  if (!node) return null;
  if (typeof node.updateWorldMatrix === 'function') node.updateWorldMatrix(true, false);
  const e = node.matrixWorld?.elements;
  if (!e || e.length < 16) return null;
  return { x: e[12], y: e[13], z: e[14] };
}

/**
 * 由手骨、中指/食指/小指近端计算掌心法线（单位向量 [x,y,z]）。
 * 与 pilot-playback.test.mjs 的实测口径一致：finger × across 的反方向。
 */
export function palmNormalFromPoints({ hand, middleProximal, indexProximal, littleProximal }) {
  if (!hand || !middleProximal || !indexProximal || !littleProximal) return null;
  const finger = sub(middleProximal, hand);
  const across = sub(indexProximal, littleProximal);
  const normal = normalize(cross(finger, across));
  if (!normal) return null;
  return [round(-normal.x), round(-normal.y), round(-normal.z)];
}

function computeTrunkFoldDeg(points) {
  const chain = points.filter(Boolean);
  if (chain.length < 3) return null;
  let total = 0;
  let hasSegment = false;
  for (let i = 1; i < chain.length - 1; i += 1) {
    const angle = angleBetweenVectors(sub(chain[i], chain[i - 1]), sub(chain[i + 1], chain[i]));
    if (angle !== null) {
      total += angle;
      hasSegment = true;
    }
  }
  return hasSegment ? round(total) : null;
}

function computeSideMetrics(points, side, optionalPoint, headY, groundY) {
  const upperArm = points[`${side}UpperArm`];
  const lowerArm = points[`${side}LowerArm`];
  const hand = points[`${side}Hand`];
  const upperLeg = points[`${side}UpperLeg`];
  const lowerLeg = points[`${side}LowerLeg`];
  const foot = points[`${side}Foot`];

  const elbowFlexionDeg = round(angleBetweenVectors(sub(lowerArm, upperArm), sub(hand, lowerArm)));
  const kneeFlexionDeg = round(angleBetweenVectors(sub(lowerLeg, upperLeg), sub(foot, lowerLeg)));

  const middleProximal = optionalPoint(`${side}MiddleProximal`);
  const indexProximal = optionalPoint(`${side}IndexProximal`);
  const littleProximal = optionalPoint(`${side}LittleProximal`);
  const thumbProximal = optionalPoint(`${side}ThumbProximal`);
  const handEnd = middleProximal || indexProximal;
  const wristFlexionDeg = handEnd
    ? round(angleBetweenVectors(sub(hand, lowerArm), sub(handEnd, hand)))
    : null;

  const palmNormal = palmNormalFromPoints({ hand, middleProximal, indexProximal, littleProximal });
  // 统一左右掌心法线符号：T-pose 双掌应同向朝下（-Y），左手指序镜像会翻转叉积符号。
  const palmNormalFixed = side === 'left' && palmNormal
    ? [-palmNormal[0], -palmNormal[1], -palmNormal[2]]
    : palmNormal;

  const fingerDir = normalize(sub(handEnd || lowerArm, hand));
  const thumbDir = thumbProximal ? normalize(sub(thumbProximal, hand)) : null;

  return {
    elbowFlexionDeg,
    kneeFlexionDeg,
    wristFlexionDeg,
    palmNormal: palmNormalFixed,
    fingerDirection: fingerDir ? [round(fingerDir.x), round(fingerDir.y), round(fingerDir.z)] : null,
    thumbDirection: thumbDir ? [round(thumbDir.x), round(thumbDir.y), round(thumbDir.z)] : null,
    handHeightRelativeHeadM: round(hand.y - headY),
    footHeightM: round(foot.y - groundY),
  };
}

/** 读取当前帧表情权重（只保留非零 preset）；无 expressionManager 返回 null。 */
export function readExpressionWeights(vrm) {
  const manager = vrm?.expressionManager;
  if (!manager || typeof manager.getValue !== 'function') return null;
  const names = new Set(EXPRESSION_PRESET_NAMES);
  for (const expression of manager.expressions ?? []) {
    if (expression?.expressionName) names.add(expression.expressionName);
  }
  const weights = {};
  for (const name of names) {
    const value = manager.getValue(name);
    if (typeof value === 'number' && Number.isFinite(value) && value > 1e-6) {
      weights[name] = round(value);
    }
  }
  return weights;
}

/** 计算双掌法线相对方向与有向对齐度；缺掌心数据返回 null。 */
export function computePalmOpposition(leftHand, rightHand, leftNormal, rightNormal) {
  const nL = Array.isArray(leftNormal) && leftNormal.length === 3
    ? { x: leftNormal[0], y: leftNormal[1], z: leftNormal[2] }
    : null;
  const nR = Array.isArray(rightNormal) && rightNormal.length === 3
    ? { x: rightNormal[0], y: rightNormal[1], z: rightNormal[2] }
    : null;
  if (!nL || !nR || !leftHand || !rightHand) return null;
  const axis = normalize(sub(rightHand, leftHand));
  if (!axis) return null;
  // 有向对齐：左掌法线应指向右手（+axis），右掌法线应指向左手（-axis）；不能取绝对值，否则手背相向也会通过。
  return {
    dot: round(dot(nL, nR)),
    alignment: round(Math.min(dot(nL, axis), -dot(nR, axis))),
  };
}

/** 统计手距进入接触阈值的连续窗口次数（接触周期）。 */
export function countContactCycles(samples = [], maxDistanceM = 0.05) {
  let cycles = 0;
  let inside = false;
  for (const sample of samples) {
    const distance = sample?.metrics?.handDistanceM;
    const nextInside = typeof distance === 'number' && distance <= maxDistanceM;
    if (nextInside && !inside) cycles += 1;
    inside = nextInside;
  }
  return cycles;
}

/**
 * 采样一帧的几何指标；核心骨缺失抛错，可选骨缺失返回 null。
 * 输出形状：{ elbowFlexionDeg: {left,right}, ..., palmNormal: {left,right}, ... }
 */
export function computeJointMetrics(vrm, context = {}) {
  if (!vrm?.humanoid?.getNormalizedBoneNode) {
    throw new Error('computeJointMetrics 需要带 humanoid.getNormalizedBoneNode 的 vrm');
  }
  const groundY = Number.isFinite(context.groundY) ? context.groundY : 0;
  if (vrm.scene?.updateMatrixWorld) vrm.scene.updateMatrixWorld(true);

  const points = {};
  for (const bone of CORE_BONES) {
    const point = worldPoint(vrm, bone);
    if (!point) throw new Error(`缺少核心 humanoid 骨：${bone}`);
    points[bone] = point;
  }

  const optionalPoint = (bone) => worldPoint(vrm, bone);
  const neck = optionalPoint('neck');
  const chest = optionalPoint('chest');
  const upperChest = optionalPoint('upperChest');

  const headDir = neck ? sub(points.head, neck) : sub(points.head, points.spine);
  const chestDir = chest ? sub(chest, points.spine) : null;
  const headChestPitchDeg = chestDir ? round(angleBetweenVectors(headDir, chestDir)) : null;
  const headTiltFromVerticalDeg = round(angleBetweenVectors(headDir, UP));
  const trunkFoldDeg = computeTrunkFoldDeg([points.hips, points.spine, chest, upperChest, neck, points.head]);

  const left = computeSideMetrics(points, 'left', optionalPoint, points.head.y, groundY);
  const right = computeSideMetrics(points, 'right', optionalPoint, points.head.y, groundY);
  const chestPoint = chest || upperChest;
  const contactY = (points.leftHand.y + points.rightHand.y) / 2;
  const handAxis = normalize(sub(points.rightHand, points.leftHand));
  const shoulderAxis = normalize(sub(points.rightUpperArm, points.leftUpperArm));
  const handAxisOrder = handAxis && shoulderAxis ? round(dot(handAxis, shoulderAxis)) : null;

  return {
    hipsHeightM: round(points.hips.y - groundY),
    elbowFlexionDeg: { left: left.elbowFlexionDeg, right: right.elbowFlexionDeg },
    kneeFlexionDeg: { left: left.kneeFlexionDeg, right: right.kneeFlexionDeg },
    wristFlexionDeg: { left: left.wristFlexionDeg, right: right.wristFlexionDeg },
    headChestPitchDeg,
    headTiltFromVerticalDeg,
    trunkFoldDeg,
    handHeightRelativeHeadM: { left: left.handHeightRelativeHeadM, right: right.handHeightRelativeHeadM },
    handDistanceM: round(distanceBetweenPoints(points.leftHand, points.rightHand)),
    palmNormal: { left: left.palmNormal, right: right.palmNormal },
    fingerDirection: { left: left.fingerDirection, right: right.fingerDirection },
    thumbDirection: { left: left.thumbDirection, right: right.thumbDirection },
    palmOpposition: computePalmOpposition(points.leftHand, points.rightHand, left.palmNormal, right.palmNormal),
    handAxisOrder,
    handContactHeightM: chestPoint ? round(contactY - chestPoint.y) : null,
    expressionWeights: readExpressionWeights(vrm),
    footHeightM: { left: left.footHeightM, right: right.footHeightM },
    footHorizontalSpeedMps: { left: null, right: null },
  };
}

/** 采样时间序列：从 0 开始按 fps 等间隔，包含 duration 末端；非法时长返回 [0]。 */
export function sampleTimes(durationSec, sampleFps = 30) {
  if (!(Number.isFinite(durationSec) && durationSec > 0)) return [0];
  const fps = Number.isFinite(sampleFps) && sampleFps > 0 ? sampleFps : 30;
  const step = 1 / fps;
  const count = Math.floor(durationSec / step + 1e-9);
  const times = [];
  for (let i = 0; i <= count; i += 1) times.push(Number((i * step).toFixed(6)));
  const last = times[times.length - 1];
  if (last < durationSec - 1e-6) {
    times.push(Number(durationSec.toFixed(6)));
  } else if (Math.abs(last - durationSec) > 1e-6) {
    times[times.length - 1] = Number(durationSec.toFixed(6));
  }
  return times;
}

/**
 * 用 AnimationMixer 在 VRM 上逐帧采样 clip，并补充相邻帧脚部水平速度。
 * @returns {Promise<{ durationSec: number, sampleFps: number, sampleTimes: number[], samples: Array<{timeSec:number, metrics:object}> }>}
 */
export async function sampleClipMetrics({ vrm, clip, scene = vrm?.scene, sampleFps = 30, groundY = 0 } = {}) {
  if (!vrm || !clip) throw new Error('sampleClipMetrics 需要 vrm 与 clip');
  if (!scene) throw new Error('sampleClipMetrics 需要 scene');
  const durationSec = Number(clip.duration);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`无效 clip 时长：${clip.duration}`);
  }
  const { THREE } = await import('./vrm-headless.mjs');
  const fps = Number.isFinite(sampleFps) && sampleFps > 0 ? sampleFps : 30;
  const times = sampleTimes(durationSec, fps);
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  // 采样单次片段：末端 clamp 在最后一帧，避免循环回绕到首帧造成伪脚滑/假峰值。
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  const samples = [];
  let prev = null;
  for (const timeSec of times) {
    mixer.setTime(timeSec);
    if (vrm.scene?.updateMatrixWorld) vrm.scene.updateMatrixWorld(true);
    const metrics = computeJointMetrics(vrm, { groundY });
    const feet = { left: worldPoint(vrm, 'leftFoot'), right: worldPoint(vrm, 'rightFoot') };
    if (prev) {
      const dt = timeSec - prev.timeSec;
      if (dt > 1e-9) {
        for (const side of SIDES) {
          if (feet[side] && prev.feet[side]) {
            const dx = feet[side].x - prev.feet[side].x;
            const dz = feet[side].z - prev.feet[side].z;
            metrics.footHorizontalSpeedMps[side] = round(Math.hypot(dx, dz) / dt);
          }
        }
      }
    }
    samples.push({ timeSec, metrics });
    prev = { timeSec, feet };
  }

  return { durationSec: round(durationSec) ?? durationSec, sampleFps: fps, sampleTimes: times, samples };
}
