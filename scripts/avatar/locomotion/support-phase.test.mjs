import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSupportPhase,
  dedupeAnimationFrames,
  suggestRootVelocity,
  SUPPORT_SCHEMA,
} from './support-phase.mjs';

const DT = 1 / 30;
function rows(count, make) {
  return Array.from({ length: count }, (_, i) => {
    const base = { at: i * DT * 1000, clipTime: i * DT, cycle: 0,
      leftFoot: [0, 0.06, 0], rightFoot: [0, 0.06, 0],
      soles: { left: 0, right: 0 }, scene: { position: [0, 0, 0] } };
    return { ...base, ...(make ? make(i, base) : {}) };
  });
}

test('同一 clipTime 的重复 rAF 帧只保留最后一帧，循环回绕单独编号', () => {
  const samples = [
    { at: 0, clipTime: 0, sole: 1 }, { at: 4, clipTime: 0, sole: 2 },
    { at: 33, clipTime: 0.033 }, { at: 66, clipTime: 0.066 },
    { at: 100, clipTime: 0.016 }, { at: 133, clipTime: 0.05 },
  ];
  const result = dedupeAnimationFrames(samples);
  assert.equal(result.inputSamples, 6);
  assert.equal(result.duplicates, 1);
  assert.equal(result.frames.length, 5);
  assert.equal(result.frames[0].row.sole, 2);
  assert.deepEqual(result.frames.map((frame) => frame.cycle), [0, 0, 0, 1, 1]);
});

test('simTime 标识控制器更新：同代际重复 rAF 合并，clip 暂停但 root 移动不被误去重', () => {
  const samples = rows(5, (i) => ({ at: 1000 + i * 4, clipTime: 1.25,
    simTime: i < 3 ? 10 : 10 + (i - 2) / 30,
    scene: { position: [0, 0, i * 0.01] }, leftFoot: [0, 0.06, i * 0.01] }));
  const deduped = dedupeAnimationFrames(samples);
  assert.equal(deduped.duplicates, 2);
  assert.deepEqual(deduped.frames.map((frame) => frame.simTime), [10, 10 + 1 / 30, 10 + 2 / 30]);
  const report = analyzeSupportPhase(samples, { groundY: 0 });
  assert.equal(report.timeSource, 'controller-clock');
  assert.equal(report.supportPairs, 2);
  assert.ok(Math.abs(report.world.p50Mps - 0.3) < 1e-9);
});

test('静止脚：世界/root 相对/匹配速度均为 0，39 对满足样本门槛', () => {
  const samples = rows(40, () => ({}));
  const report = analyzeSupportPhase(samples, { groundY: 0, expectedRootVelocity: { x: 0, z: 0 } });
  assert.equal(report.schema, SUPPORT_SCHEMA);
  assert.equal(report.supportPairs, 39);
  assert.equal(report.enoughSamples, true);
  assert.equal(report.duplicateSamplesRemoved, 0);
  assert.equal(report.world.p95Mps, 0);
  assert.equal(report.rootRelative.p95Mps, 0);
  assert.equal(report.matched.p95Mps, 0);
  assert.equal(report.slip.p95Mps, 0);
  assert.equal(report.rejected.missing, 0);
});

test('idle 随 root 平移：世界速度保留真实滑行，root 相对速度为 0；slip 不得取 rootRelative', () => {
  const samples = rows(40, (i) => {
    const z = i * DT;
    return { leftFoot: [0, 0.06, z], scene: { position: [0, 0, z] } };
  });
  const report = analyzeSupportPhase(samples, { groundY: 0 });
  assert.ok(Math.abs(report.world.p50Mps - 1) < 1e-9);
  assert.ok(Math.abs(report.rootRelative.p95Mps) < 1e-9);
  assert.equal(report.slipSpace, 'world');
  assert.ok(Math.abs(report.slip.p95Mps - 1) < 1e-9);
  assert.equal(report.matched, null);
});

test('原地走路用 +0.65m/s 模拟 root 匹配；真实同速 root 下支撑脚世界速度为 0', () => {
  const walking = rows(40, (i) => ({ leftFoot: [0, 0.06, -i * DT * 0.65] }));
  const staticReport = analyzeSupportPhase(walking, { groundY: 0 });
  assert.ok(Math.abs(staticReport.world.p50Mps - 0.65) < 1e-9);
  const matched = analyzeSupportPhase(walking, { groundY: 0, expectedRootVelocity: { x: 0, z: 0.65 } });
  assert.ok(Math.abs(matched.matched.p95Mps) < 1e-9);
  assert.ok(Math.abs(matched.slip.p95Mps - 0.65) < 1e-9);
  const suggestion = suggestRootVelocity(walking, { groundY: 0 });
  assert.ok(Math.abs(suggestion.z - 0.65) < 1e-9);

  const moving = rows(40, (i) => {
    const rootZ = i * DT * 0.65;
    return { leftFoot: [0, 0.06, 0], scene: { position: [0, 0, rootZ] } };
  });
  const movingReport = analyzeSupportPhase(moving, { groundY: 0, expectedRootVelocity: { x: 0, z: 0.65 } });
  assert.ok(Math.abs(movingReport.world.p95Mps) < 1e-9);
  assert.ok(Math.abs(movingReport.rootRelative.p95Mps - 0.65) < 1e-9);
  assert.ok(Math.abs(movingReport.matched.p95Mps) < 1e-9);
});

test('rootRelative 在角色 yaw=π/2 时旋转到局部坐标，world 速度保持世界坐标', () => {
  const samples = rows(4, (i) => ({
    yaw: Math.PI / 2,
    scene: { position: [i * DT, 0, 0] },
    leftFoot: [i * DT, 0.06, 0],
    leftToes: [i * DT, 0.03, 0],
    contacts: { left: { mesh: 'm', vertex: 1, p: [i * DT, 0, 0] } },
  }));
  const report = analyzeSupportPhase(samples, { groundY: 0, expectedRootVelocity: { x: 0, z: 1 } });
  assert.ok(Math.abs(report.world.p50Mps - 1) < 1e-9);
  assert.ok(Math.abs(report.rootRelative.p95Mps) < 1e-9);
  assert.ok(Math.abs(report.toeAnchor.rootRelative.p95Mps) < 1e-9);
  assert.ok(Math.abs(report.contact.rootRelative.p95Mps) < 1e-9);
  assert.ok(Math.abs(report.matched.p95Mps - 1) < 1e-9, 'expected 使用角色局部坐标');
});

test('任意 yaw 的 world→local→world 保持向量，π 不反转 z', () => {
  for (const yaw of [0, Math.PI / 2, 2.7943409481727546, Math.PI]) {
    const samples = rows(3, (i) => ({ yaw,
      leftFoot: [i * DT * 0.38, 0.06, i * DT * 1.1],
      scene: { position: [0, 0, 0] } }));
    const report = analyzeSupportPhase(samples, { groundY: 0 });
    assert.ok(Math.abs(report.rootRelative.p50Mps - Math.hypot(0.38, 1.1)) < 1e-9);
    assert.ok(Math.abs(report.world.p50Mps - Math.hypot(0.38, 1.1)) < 1e-9);
  }
});

test('requireRootMotion 只排除低 root 速度区间，不把起停静止段混入移动 baseline', () => {
  const samples = rows(40, (i) => {
    const z = Math.max(0, i - 20) * DT;
    return { leftFoot: [0, 0.06, z], scene: { position: [0, 0, z] } };
  });
  const report = analyzeSupportPhase(samples, { groundY: 0, requireRootMotion: true });
  assert.equal(report.rejected.rootStationary, 20);
  assert.equal(report.supportPairs, 19);
  assert.equal(report.root.samples, 19);
  assert.ok(report.root.p50Mps >= 0.99);

  const stationary = analyzeSupportPhase(rows(40), { groundY: 0, requireRootMotion: true });
  assert.equal(stationary.supportPairs, 0);
  assert.equal(stationary.rejected.rootStationary, 39);
});

test('P95 使用与旧指标一致的最近秩：20 个速度的 P50=10、P95=19，最大值单独保留', () => {
  let z = 0;
  const samples = rows(21, (i) => {
    if (i > 0) z += i * 0.1;
    return { at: i * 100, leftFoot: [0, 0.06, z] };
  });
  const report = analyzeSupportPhase(samples, { groundY: 0 });
  assert.equal(report.world.samples, 20);
  assert.ok(Math.abs(report.world.p50Mps - 10) < 1e-9);
  assert.ok(Math.abs(report.world.p95Mps - 19) < 1e-9);
  assert.ok(Math.abs(report.world.maxMps - 20) < 1e-9);
});

test('摆动脚因鞋底过高被排除，抬脚过渡因垂直速度过大被排除', () => {
  const swinging = rows(20, (i) => ({ soles: { left: i > 3 && i < 12 ? 0.2 : 0 },
    leftFoot: [0, i > 3 && i < 12 ? 0.3 : 0.06, i * 0.05] }));
  const high = analyzeSupportPhase(swinging, { groundY: 0 });
  assert.ok(high.supportPairs < 20);
  assert.ok(high.rejected.sole > 0);

  const transitions = rows(10, (i) => ({ soles: { left: 0 }, leftFoot: [0, 0.06 + (i % 2) * 0.1, 0] }));
  const vertical = analyzeSupportPhase(transitions, { groundY: 0 });
  assert.ok(vertical.rejected.vertical > 0);
});

test('循环回绕不跨圈计算速度，大间隔截断，缺地面/鞋底返回不可用', () => {
  const wrap = rows(8, (i) => i >= 4 ? { cycle: 1, clipTime: (i - 4) * DT } : {});
  const report = analyzeSupportPhase(wrap, { groundY: 0 });
  assert.ok(report.rejected.wraps >= 1);
  assert.equal(report.supportPairs, 6);

  const gaps = rows(4, (i) => ({ at: i === 3 ? i * DT * 1000 + 500 : i * DT * 1000 }));
  assert.ok(analyzeSupportPhase(gaps, { groundY: 0 }).rejected.gaps >= 1);

  const noGround = analyzeSupportPhase(rows(3), {});
  assert.equal(noGround.available, false);
  assert.equal(noGround.reason, 'ground_required');
  const noSole = analyzeSupportPhase(rows(3, () => ({ soles: { left: null } })), { groundY: 0 });
  assert.equal(noSole.supportPairs, 0);
  assert.ok(noSole.rejected.missing > 0);
});

test('contact 只统计同一 mesh/vertex：切换不产生假速度，expected 补偿作用于接触点', () => {
  const samples = rows(4, (i) => ({
    leftFoot: [0, 0.06, -i * DT * 0.9], leftToes: [0, 0.03, -i * DT * 0.5],
    contacts: { left: { mesh: 'mesh-a', vertex: i < 2 ? 7 : 8,
      p: [0, 0, -i * DT * 0.5] } },
  }));
  const report = analyzeSupportPhase(samples, { groundY: 0, expectedRootVelocity: { x: 0, z: 0.5 } });
  assert.equal(report.contact.switchedPairs, 1);
  assert.equal(report.contact.supportPairs, 2);
  assert.equal(report.contact.missingPairs, 0);
  assert.ok(Math.abs(report.contact.world.p50Mps - 0.5) < 1e-9);
  assert.ok(Math.abs(report.contact.matched.p95Mps) < 1e-9);
  assert.equal(report.toeAnchor.supportPairs, 3);
  assert.ok(Math.abs(report.toeAnchor.matched.p95Mps) < 1e-9);
  assert.ok(report.world.p95Mps > 0.8, '旧踝点代理仍保留');
  const suggestion = suggestRootVelocity(samples, { groundY: 0, basis: 'contact' });
  assert.equal(suggestion.basis, 'negative-contact-relative-median');
  assert.ok(Math.abs(suggestion.z - 0.5) < 1e-9);
});

test('没有稳定顶点 ID 时 contact 不可用并计 missing，不回退冒充同一接触点', () => {
  const report = analyzeSupportPhase(rows(4), { groundY: 0 });
  assert.equal(report.contact.available, false);
  assert.equal(report.contact.supportPairs, 0);
  assert.equal(report.contact.missingPairs, 3);
  assert.equal(report.contact.world.samples, 0);
});

test('不足 30 对时 enoughSamples=false，速度统计保留实际样本数', () => {
  const report = analyzeSupportPhase(rows(10), { groundY: 0 });
  assert.equal(report.supportPairs, 9);
  assert.equal(report.enoughSamples, false);
  assert.equal(report.world.samples, 9);
});
