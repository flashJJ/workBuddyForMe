/**
 * v7.8 Task 3：冻结的虚拟外部路径积分器与场景调度（纯逻辑，不依赖模型/渲染）。
 * 与 gait-trajectory.stepGaitState 同 tick 同规则：accel .5 / decel 2.0 /
 * maxSpeed .45 / maxTurnRate 1.8 / yaw wrap / root += sin(yaw)*speed*dt。
 * 仅用于 Task 3 隔离测量，不是真实 BrowserWindow.setBounds 证据。
 */
export const VIRTUAL_PATH_LIMITS = Object.freeze({
  maxSpeed: 0.45,
  acceleration: 0.5,
  deceleration: 2.0,
  maxTurnRate: 1.8,
  maxDtSeconds: 0.1,
});

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = (value) => Math.atan2(Math.sin(value), Math.cos(value));

export function createVirtualPathState(initialYaw = 0) {
  if (!finite(initialYaw)) return null;
  return { x: 0, z: 0, yaw: initialYaw, speed: 0, turnRate: 0 };
}

export function stepVirtualPath(previous, command, dtSeconds, limits = VIRTUAL_PATH_LIMITS) {
  if (!previous || !finite(previous.x) || !finite(previous.z) || !finite(previous.yaw) ||
      !finite(previous.speed) || previous.speed < 0) return null;
  if (!command || !finite(command.speed) || command.speed < 0) return null;
  const turnInput = command.turnRate ?? 0;
  if (!finite(turnInput)) return null;
  if (!finite(dtSeconds) || dtSeconds < 0 || dtSeconds > limits.maxDtSeconds) return null;
  const targetSpeed = clamp(command.speed, 0, limits.maxSpeed);
  const turnRate = clamp(turnInput, -limits.maxTurnRate, limits.maxTurnRate);
  const rate = targetSpeed >= previous.speed ? limits.acceleration : limits.deceleration;
  const speed = targetSpeed >= previous.speed
    ? Math.min(targetSpeed, previous.speed + rate * dtSeconds)
    : Math.max(targetSpeed, previous.speed - rate * dtSeconds);
  const yaw = wrapAngle(previous.yaw + turnRate * dtSeconds);
  return {
    x: previous.x + Math.sin(yaw) * speed * dtSeconds,
    z: previous.z + Math.cos(yaw) * speed * dtSeconds,
    yaw,
    speed,
    turnRate,
  };
}

export const TASK3_SCENARIO_NAMES = Object.freeze([
  'S1-const', 'S2-short', 'S3-stop', 'S4a-turn90', 'S4b-turn180', 'S5-walk30s', 'R-static',
]);

export const TASK3_SCENARIOS = Object.freeze({
  'S1-const': Object.freeze({
    name: 'S1-const', kind: 'gait', durationSeconds: 6,
    speedTarget: 0.30, steadyWindow: [1, 6],
    minCycles: 5, minSupportPairsPerFoot: 80,
  }),
  'S2-short': Object.freeze({
    name: 'S2-short', kind: 'gait', durationSeconds: 1.708,
    speedTarget: 0.30, moveEndSeconds: 1.058, activeEndSeconds: 1.208,
    profileDistance: 0.25, profileActiveSeconds: 1.208,
    displacementRange: [0.225, 0.275],
    minCycles: null, minSupportPairsPerFoot: 5,
  }),
  'S3-stop': Object.freeze({
    name: 'S3-stop', kind: 'gait', durationSeconds: 2.2,
    speedTarget: 0.30, stopAtSeconds: 1.2,
    settleMaxMs: 300, staticWindowOffset: [0.3, 0.8],
    minCycles: null, minSupportPairsPerFoot: 5,
  }),
  'S4a-turn90': Object.freeze({
    name: 'S4a-turn90', kind: 'gait', durationSeconds: 2.071,
    speedTarget: 0.15, turnRate: 1.0, turnEndSeconds: 1.571,
    settleSeconds: 0.5, expectedYawDeg: 90, steadyWindow: [0.6, 1.571],
    minCycles: null, minSupportPairsPerFoot: 8,
  }),
  'S4b-turn180': Object.freeze({
    name: 'S4b-turn180', kind: 'gait', durationSeconds: 3.642,
    speedTarget: 0.15, turnRate: 1.0, turnEndSeconds: 3.142,
    settleSeconds: 0.5, expectedYawDeg: 180, steadyWindow: [0.6, 3.142],
    minCycles: null, minSupportPairsPerFoot: 15,
  }),
  'S5-walk30s': Object.freeze({
    name: 'S5-walk30s', kind: 'gait', durationSeconds: 30,
    speedTarget: 0.30, steadyWindow: [1, 30],
    minCycles: 20, minSupportPairsPerFoot: 200,
  }),
  'R-static': Object.freeze({
    name: 'R-static', kind: 'resource', durationSeconds: 30,
    speedTarget: 0,
    minCycles: null, minSupportPairsPerFoot: null,
  }),
});

export function getScenario(name) {
  return TASK3_SCENARIOS[name] ?? null;
}

export function scenarioCommand(name, scenarioTimeSeconds) {
  const scenario = getScenario(name);
  if (!scenario || !finite(scenarioTimeSeconds) || scenarioTimeSeconds < 0) return null;
  const t = scenarioTimeSeconds;
  if (name === 'S1-const' || name === 'S5-walk30s') return { speed: 0.30, turnRate: 0 };
  if (name === 'S2-short') {
    return t < scenario.moveEndSeconds ? { speed: 0.30, turnRate: 0 } : { speed: 0, turnRate: 0 };
  }
  if (name === 'S3-stop') {
    return t < scenario.stopAtSeconds ? { speed: 0.30, turnRate: 0 } : { speed: 0, turnRate: 0 };
  }
  if (name === 'S4a-turn90' || name === 'S4b-turn180') {
    return t < scenario.turnEndSeconds
      ? { speed: 0.15, turnRate: 1.0 } : { speed: 0, turnRate: 0 };
  }
  if (name === 'R-static') return { speed: 0, turnRate: 0 };
  return null;
}

/** 场景指令切换点（t 达到该值后使用新命令；供采样记录与指标定位）。 */
export function scenarioCommandSwitchSeconds(name) {
  const scenario = getScenario(name);
  if (!scenario) return null;
  if (name === 'S2-short') return scenario.moveEndSeconds;
  if (name === 'S3-stop') return scenario.stopAtSeconds;
  if (name === 'S4a-turn90' || name === 'S4b-turn180') return scenario.turnEndSeconds;
  return null;
}
