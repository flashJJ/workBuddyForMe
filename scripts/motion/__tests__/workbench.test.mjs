import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectVrmaBuffer } from '../inspect-vrma.mjs';
import {
  MODELS,
  discoverActions,
  findAction,
  bakeActionVrma,
  summarizeReport,
  analyzeAction,
} from '../workbench/lib.mjs';
import { createWorkbenchServer } from '../workbench/server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('自动发现：扫描 sources、pilots 与内置 booth VRMA，动作信息完整', () => {
  const actions = discoverActions();
  const ids = actions.map((action) => action.id);
  for (const expected of ['wbfm-wave', 'wbfm-bow', 'wbfm-clap', 'self.gesture.beckon', 'self.gesture.please']) {
    assert.ok(ids.includes(expected), `缺少动作：${expected}`);
  }
  for (const expected of ['booth/r3_926_spin', 'booth/r3_926_jump-clap', 'booth/r3_926_shy-scratch', 'booth/r3_926_wave-both', 'booth/r3_926_look-around', 'booth/r3_641_airplane01', 'booth/r3_641_airplane02']) {
    assert.ok(ids.includes(expected), `缺少内置候选：${expected}`);
  }
  assert.deepEqual(ids, [...ids].sort((a, b) => a.localeCompare(b)));
  for (const action of actions) {
    assert.ok(action.title);
    assert.ok(fs.existsSync(path.join(ROOT, action.source)), `源文件不存在：${action.source}`);
    assert.ok(action.durationMs > 0);
    assert.ok(['source', 'pilot', 'builtin'].includes(action.sourceKind));
  }
  assert.equal(findAction('self.gesture.please').durationMs, 2400);
  assert.equal(findAction('booth/r3_926_spin').sourceKind, 'builtin');
  assert.equal(findAction('booth/r3_926_spin').title, 'BOOTH · 原地转圈');
  assert.throws(() => findAction('not-exist'), /未知动作/);
});

test('动态烘焙：please 源 JSON 直接生成合法 VRMA', () => {
  const { action, buffer } = bakeActionVrma('self.gesture.please');
  assert.equal(action.id, 'self.gesture.please');
  const inspect = inspectVrmaBuffer(buffer, { file: 'please.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2.4);
  assert.equal(inspect.humanoidBones, 55);
});

test('报告摘要：压缩 semantic/expectation findings', () => {
  const summary = summarizeReport({
    vrm: { rig: 'vrm0' },
    summary: { errors: 0, warnings: 1, infos: 3, calibrationRequired: 1, samples: 10 },
    findings: [
      { ruleId: 'semantic-met', metricId: 'palm-opposition', message: 'ok' },
      { ruleId: 'semantic-unmet', metricId: 'finger-direction', message: 'bad' },
      { ruleId: 'expectation-met', metricId: 'finger-direction', message: 'ok' },
      { ruleId: 'expectation-unmet', metricId: 'thumb-direction', message: 'bad' },
      { ruleId: 'expectation-ignored', metricId: 'foo', message: 'ignored' },
      { ruleId: 'semantic-probe', metricId: 'hand-contact-height-m', message: 'probe' },
    ],
  });
  assert.equal(summary.rig, 'vrm0');
  assert.equal(summary.warnings, 1);
  assert.deepEqual(summary.expectations, { met: 1, unmet: 1, ignored: 1 });
  assert.deepEqual(summary.semantic.met, ['palm-opposition']);
  assert.deepEqual(summary.semantic.unmet, ['finger-direction']);
  assert.deepEqual(summary.semantic.probes, ['hand-contact-height-m']);
  assert.equal(summary.highlights.length, 5);
});

test('服务端：actions / 动态 VRMA / 报告 / 404 与路径边界', { skip: !fs.existsSync(MODELS.vrm0) }, async (t) => {
  const server = createWorkbenchServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const actionsRes = await fetch(`${base}/api/actions`);
  assert.equal(actionsRes.status, 200);
  const { actions } = await actionsRes.json();
  assert.ok(actions.some((action) => action.id === 'self.gesture.please'));

  const vrmaRes = await fetch(`${base}/motions/${encodeURIComponent('self.gesture.beckon')}.vrma`);
  assert.equal(vrmaRes.status, 200);
  const buffer = Buffer.from(await vrmaRes.arrayBuffer());
  assert.equal(inspectVrmaBuffer(buffer, { file: 'beckon.vrma' }).ok, true);

  const sourceRes = await fetch(`${base}/sources/${encodeURIComponent('self.gesture.please')}.json`);
  assert.equal(sourceRes.status, 200);
  assert.equal((await sourceRes.json()).id, 'self.gesture.please');

  const builtinRes = await fetch(`${base}/motions/${encodeURIComponent('booth/r3_926_spin')}.vrma`);
  assert.equal(builtinRes.status, 200);
  const builtinBuffer = Buffer.from(await builtinRes.arrayBuffer());
  assert.equal(inspectVrmaBuffer(builtinBuffer, { file: 'r3_926_spin.vrma' }).ok, true);
  const builtinReportRes = await fetch(`${base}/api/report/${encodeURIComponent('booth/r3_926_spin')}?rig=vrm0`);
  assert.equal(builtinReportRes.status, 200);
  const builtinReport = await builtinReportRes.json();
  assert.equal(builtinReport.rig, 'vrm0');
  assert.equal(builtinReport.errors, 0);
  assert.equal(builtinReport.warnings >= 0, true);

  const reportRes = await fetch(`${base}/api/report/${encodeURIComponent('self.gesture.please')}?rig=vrm0`);
  assert.equal(reportRes.status, 200);
  const report = await reportRes.json();
  assert.equal(report.rig, 'vrm0');
  assert.equal(report.errors, 0);
  assert.equal(report.warnings, 0);
  assert.equal(report.expectations.unmet, 0);
  assert.deepEqual(report.semantic.unmet, []);
  assert.ok(report.semantic.met.includes('palm-opposition'));

  const missingRes = await fetch(`${base}/motions/not-exist.vrma`);
  assert.equal(missingRes.status, 404);
  assert.match((await missingRes.json()).error, /未知动作/);

  const badRigRes = await fetch(`${base}/api/report/${encodeURIComponent('self.gesture.please')}?rig=vrm9`);
  assert.equal(badRigRes.status, 400);

  const traversalRes = await fetch(`${base}/node_modules/../package.json`);
  assert.equal(traversalRes.status, 404);
});

test('分析入口：please 在 VRM0 上摘要全通过', { skip: !fs.existsSync(MODELS.vrm0) }, async () => {
  const summary = await analyzeAction({ id: 'self.gesture.please', rig: 'vrm0' });
  assert.equal(summary.errors, 0);
  assert.equal(summary.warnings, 0);
  assert.equal(summary.expectations.unmet, 0);
  assert.deepEqual(summary.semantic.unmet, []);
  assert.ok(summary.semantic.met.includes('palm-opposition'));
  assert.ok(summary.highlights.length > 0);
});
