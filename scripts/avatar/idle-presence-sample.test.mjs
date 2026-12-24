import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeIdlePresence, sanitizeSamplerText, SAMPLE_SCHEMA } from './idle-presence-sample.mjs';

function sineSamples(periodSec = 3.8, durationSec = 30) {
  const samples = [];
  for (let i = 0; i < durationSec * 10; i += 1) {
    const angle = Math.sin((i / 10) * Math.PI * 2 / periodSec) * 0.02;
    samples.push({ at: i * 100, bones: { spine: [angle, angle, 0, 0] } });
  }
  return samples;
}

test('汇总使用真实帧间隔并保留缺失能力为 null', () => {
  const report = summarizeIdlePresence({
    samples: sineSamples(), frameDts: Array(100).fill(1 / 60),
    capability: { lookAt: false, eyeBones: 0 }, events: [],
  });
  assert.equal(report.schema, SAMPLE_SCHEMA);
  assert.equal(report.timing.frames, 99);
  assert.equal(report.timing.p50FrameMs, 16.67);
  assert.equal(report.motion.head.samples, 0);
  assert.equal(report.motion.head.periodSec, null);
  assert.deepEqual(report.capability, { lookAt: false, eyeBones: 0 });
});

test('从 30 秒正弦样本识别约 3.8 秒主周期', () => {
  const report = summarizeIdlePresence({ samples: sineSamples(3.8), events: [] });
  assert.ok(Math.abs(report.motion.spine.periodSec - 3.8) <= 0.15,
    `period=${report.motion.spine.periodSec}`);
  assert.ok(report.motion.spine.correlation > 0.9);
});

test('事件统计区分说话起止、手势、眨眼与连续双眨', () => {
  const report = summarizeIdlePresence({
    samples: [], frameDts: [],
    events: [
      { seq: 1, at: 100, type: 'speech-start' },
      { seq: 2, at: 900, type: 'speech-end' },
      { seq: 3, at: 1200, type: 'gesture', kind: 'nod' },
      { seq: 4, at: 1500, type: 'blink' },
      { seq: 5, at: 1800, type: 'blink' },
    ],
  });
  assert.equal(report.events.speechStartCount, 1);
  assert.equal(report.events.speechMs, 800);
  assert.equal(report.events.gestureCount, 1);
  assert.deepEqual(report.events.gestureKinds, ['nod']);
  assert.deepEqual(report.events.blinkIntervalsMs, [300]);
});

test('低帧率按样本时间戳计算周期，不固定假设 10Hz', () => {
  const samples = [];
  for (let i = 0; i < 225; i += 1) {
    const at = i * 133.333;
    const angle = Math.sin((at / 1000) * Math.PI * 2 / 3.8) * 0.02;
    samples.push({ at, bones: { spine: [angle, angle, 0, 0] } });
  }
  const report = summarizeIdlePresence({ samples, events: [] });
  assert.ok(Math.abs(report.motion.spine.periodSec - 3.8) <= 0.25,
    `period=${report.motion.spine.periodSec}`);
});

test('异常文本脱敏 token、query 密钥与本机路径', () => {
  const text = sanitizeSamplerText('load http://x/vrm?token=abc&meeting=private-id failed at C:\\Users\\alice\\secret.vrm');
  assert.equal(text.includes('abc'), false);
  assert.equal(text.includes('private-id'), false);
  assert.equal(text.includes('alice'), false);
  assert.match(text, /\?\[QUERY_REDACTED\]/);
  assert.match(text, /\[LOCAL_PATH\]/);
});

test('空数据和单帧不产生 Infinity/NaN 或伪周期', () => {
  const report = summarizeIdlePresence({ samples: [{ bones: {} }], frameDts: [], events: [] });
  for (const motion of Object.values(report.motion)) {
    assert.equal(motion.rangeRad, null);
    assert.equal(motion.periodSec, null);
  }
  assert.equal(report.timing.p95FrameMs, null);
  assert.equal(report.timing.maxFrameMs, 0);
});
