import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const catalogPath = path.resolve(here, '../joint-limits.json');
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));

test('关节约束目录具备版本、来源和完整关节组', () => {
  assert.equal(catalog.schemaVersion, 'wbfm-joint-limits/v0.2.0');
  assert.equal(catalog.status, 'reference-only-not-enforced');
  assert.ok(Array.isArray(catalog.sources) && catalog.sources.length >= 10);
  assert.ok(Array.isArray(catalog.joints) && catalog.joints.length >= 9);

  const ids = new Set();
  const sourceIds = new Set(catalog.sources.map((source) => source.id));
  for (const joint of catalog.joints) {
    assert.ok(joint.id, 'joint id 不能为空');
    assert.ok(!ids.has(joint.id), `joint id 重复：${joint.id}`);
    ids.add(joint.id);
    assert.ok(Array.isArray(joint.vrmBones) && joint.vrmBones.length > 0, `${joint.id} 缺少 VRM 骨映射`);
    assert.ok(Array.isArray(joint.dof) && joint.dof.length > 0, `${joint.id} 缺少自由度`);
    for (const dof of joint.dof) {
      assert.ok(dof.id && dof.semantic, `${joint.id} 存在缺少 id/semantic 的 DOF`);
      assert.ok(dof.medicalReference || dof.animationGuard || dof.coupling, `${joint.id}/${dof.id} 缺少依据或护栏`);
      const guard = dof.animationGuard;
      if (guard) {
        for (const [key, value] of Object.entries(guard)) {
          if (key.endsWith('DegMax') && typeof value === 'number') {
            assert.ok(value >= 0 && value <= 180, `${joint.id}/${dof.id}.${key}=${value} 超出合理角度`);
          }
          if (key.endsWith('Deg') && Array.isArray(value) && value.length === 2) {
            assert.ok(value[0] <= value[1], `${joint.id}/${dof.id}.${key} 区间倒置`);
          }
        }
      }
      for (const coupling of Array.isArray(dof.coupling) ? dof.coupling : []) {
        if (coupling.source) assert.ok(sourceIds.has(coupling.source), `${joint.id}/${dof.id} 引用未知来源 ${coupling.source}`);
      }
    }
    for (const coupling of Array.isArray(joint.couplings) ? joint.couplings : []) {
      if (coupling.source) assert.ok(sourceIds.has(coupling.source), `${joint.id} 引用未知来源 ${coupling.source}`);
    }
  }

  for (const required of [
    'cervical-spine-head', 'thoracic-lumbar-pelvis', 'shoulder-girdle', 'elbow-forearm',
    'wrist-hand', 'fingers-thumb', 'hip-pelvis', 'knee', 'ankle-foot-toes',
  ]) {
    assert.ok(ids.has(required), `缺少必需关节组：${required}`);
  }
});

test('每条外部来源都有标题和可访问 URL 形态', () => {
  for (const source of catalog.sources) {
    assert.ok(source.id && source.title && source.publisher, `来源元数据不完整：${source.id}`);
    assert.match(source.url, /^https:\/\//, `来源 URL 必须为 https：${source.id}`);
  }
});
