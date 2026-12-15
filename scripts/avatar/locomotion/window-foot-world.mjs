/**
 * v7.8 Task 1：把 pet 窗口 DIP 位移与本地脚点合并为米制世界 XZ。
 * 只做离线采样归一化，不读取/移动窗口。DIP→米必须来自同机位标定，禁止默认 scale=1。
 */
const num = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function normalizeWindowMovement(row) {
  if (!row || typeof row !== 'object') return null;
  const at = num(row.atMs ?? row.at);
  const x = num(row.x), z = num(row.z ?? row.y);
  if (at === null || at < 0 || x === null || z === null) return null;
  return {
    atMs: at, x, z,
    movementId: typeof row.movementId === 'string' ? row.movementId : null,
    windowGeneration: Number.isSafeInteger(row.windowGeneration) ? row.windowGeneration : null,
    geometryVersion: Number.isSafeInteger(row.geometryVersion) ? row.geometryVersion : null,
  };
}

/** 相邻窗口位移；时间倒序/重复、>250ms 缺口、代际或 movementId 变化均切断。 */
export function windowDisplacement(a, b, maxGapMs = 250) {
  const from = normalizeWindowMovement(a), to = normalizeWindowMovement(b);
  if (!from || !to) return { ok: false, reason: 'invalid-sample' };
  const dtMs = to.atMs - from.atMs;
  if (dtMs <= 0 || dtMs > maxGapMs) return { ok: false, reason: 'time-gap' };
  if (from.windowGeneration === null || from.windowGeneration !== to.windowGeneration ||
      from.geometryVersion === null || from.geometryVersion !== to.geometryVersion) {
    return { ok: false, reason: 'generation-mismatch' };
  }
  if (from.movementId !== to.movementId) return { ok: false, reason: 'movement-changed' };
  return {
    ok: true, dtSeconds: dtMs / 1000,
    dip: { x: to.x - from.x, z: to.z - from.z },
  };
}

/**
 * localFoot 已是相对宠物窗口原点的米制 XZ；window origin 使用 DIP，
 * 只有显式 dipToMeters 且 geometryVersion 一致时才换算。y/ground 不在此猜测。
 */
export function composeWindowFootWorld(input) {
  const scale = num(input?.dipToMeters);
  const geometryVersion = Number.isSafeInteger(input?.geometryVersion) ? input.geometryVersion : null;
  const window = normalizeWindowMovement(input?.window);
  const local = input?.localFoot;
  const localX = num(local?.x), localZ = num(local?.z);
  if (!window || !local || localX === null || localZ === null) {
    return { ok: false, reason: 'invalid-sample', world: null };
  }
  if (scale === null || scale <= 0 || geometryVersion === null ||
      window.geometryVersion !== geometryVersion || window.windowGeneration === null ||
      window.movementId === null) {
    return { ok: false, reason: 'unverified-calibration', world: null };
  }
  return {
    ok: true, reason: null,
    world: { x: window.x * scale + localX, z: window.z * scale + localZ },
    meta: { atMs: window.atMs, movementId: window.movementId,
      windowGeneration: window.windowGeneration, geometryVersion },
  };
}

/** 逐帧合成；任一帧缺标定/代际则整段 unavailable，不输出部分“世界轨迹”。 */
export function composeWindowFootSeries(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length < 2) {
    return { available: false, reason: 'insufficient-samples', samples: [] };
  }
  const samples = [];
  let previousWindow = null;
  for (const row of rows) {
    const composed = composeWindowFootWorld({ ...options, ...row });
    if (!composed.ok) return { available: false, reason: composed.reason, samples: [] };
    const currentWindow = normalizeWindowMovement(row.window);
    if (previousWindow) {
      const delta = windowDisplacement(previousWindow, currentWindow);
      if (!delta.ok) return { available: false, reason: delta.reason, samples: [] };
    }
    samples.push(composed);
    previousWindow = currentWindow;
  }
  return { available: true, reason: null, samples };
}
