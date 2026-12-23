import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CATALOG_PATH = path.join(HERE, 'joint-limits.json');
const SUPPORTED_SCHEMA_VERSIONS = new Set(['wbfm-joint-limits/v0.2.0']);
const SIDE_SCOPES = new Set(['both', 'all', 'left', 'right', 'axial']);
const CONFIDENCE_LEVELS = new Set(['low', 'medium', 'high']);
const REQUIRED_JOINT_IDS = [
  'cervical-spine-head',
  'thoracic-lumbar-pelvis',
  'shoulder-girdle',
  'elbow-forearm',
  'wrist-hand',
  'fingers-thumb',
  'hip-pelvis',
  'knee',
  'ankle-foot-toes',
];

let defaultCatalog;

function fail(message) {
  throw new Error(`[joint-limits] ${message}`);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateGuardValue(value, fieldPath) {
  if (Array.isArray(value)) {
    if (value.length === 2 && value.every((item) => typeof item === 'number')) {
      const [min, max] = value;
      if (min > max) fail(`${fieldPath} 区间倒置：[${min}, ${max}]`);
    }
    value.forEach((item, index) => validateGuardValue(item, `${fieldPath}[${index}]`));
    return;
  }
  if (!isObject(value)) return;

  for (const [key, child] of Object.entries(value)) {
    const childPath = `${fieldPath}.${key}`;
    if (key.endsWith('DegMax') && typeof child === 'number') {
      if (!Number.isFinite(child) || child < 0 || child > 180) {
        fail(`${childPath}=${child} 超出合理角度范围 [0,180]`);
      }
    }
    if (key.endsWith('DegMin') && typeof child === 'number' && child < 0) {
      fail(`${childPath}=${child} 不能为负数`);
    }
    validateGuardValue(child, childPath);
  }
}

function validateSourceRefs(refs, sourceIds, fieldPath) {
  if (!Array.isArray(refs) || refs.length === 0) fail(`${fieldPath} 必须是非空来源数组`);
  for (const ref of refs) {
    if (!sourceIds.has(ref)) fail(`${fieldPath} 引用未知来源：${ref}`);
  }
}

export function validateJointLimits(raw) {
  if (!isObject(raw)) fail('目录根节点必须是 JSON 对象');
  if (!SUPPORTED_SCHEMA_VERSIONS.has(raw.schemaVersion)) {
    fail(`不支持的 schemaVersion：${raw.schemaVersion}（当前支持 ${[...SUPPORTED_SCHEMA_VERSIONS].join(', ')}）`);
  }
  if (typeof raw.status !== 'string' || !raw.status) fail('status 不能为空');

  if (!Array.isArray(raw.sources) || raw.sources.length < 10) {
    fail('sources 至少需要 10 条权威来源');
  }
  const sourceIds = new Set();
  for (const source of raw.sources) {
    if (!source?.id || !source.title || !source.publisher) fail(`来源元数据不完整：${JSON.stringify(source?.id)}`);
    if (sourceIds.has(source.id)) fail(`来源 ID 重复：${source.id}`);
    sourceIds.add(source.id);
    if (!/^https:\/\//.test(source.url || '')) fail(`来源 ${source.id} 的 url 必须是 https://`);
  }

  if (!Array.isArray(raw.joints) || raw.joints.length < REQUIRED_JOINT_IDS.length) {
    fail(`joints 至少需要 ${REQUIRED_JOINT_IDS.length} 个关节组`);
  }
  const jointIds = new Set();
  for (const joint of raw.joints) {
    if (!joint?.id) fail('存在缺少 id 的关节组');
    if (jointIds.has(joint.id)) fail(`关节 ID 重复：${joint.id}`);
    jointIds.add(joint.id);
    if (!Array.isArray(joint.vrmBones) || joint.vrmBones.length === 0) fail(`关节 ${joint.id} 缺少 vrmBones`);
    if (!Array.isArray(joint.dof) || joint.dof.length === 0) fail(`关节 ${joint.id} 缺少 dof`);

    joint.dof.forEach((dof, index) => {
      const dofPath = `joints.${joint.id}.dof[${index}]`;
      if (!dof.id || !dof.semantic) fail(`${dofPath} 缺少 id/semantic`);
      if (dof.animationGuard) validateGuardValue(dof.animationGuard, `${dofPath}.animationGuard`);
      if (Array.isArray(dof.coupling)) {
        dof.coupling.forEach((coupling, couplingIndex) => {
          if (coupling?.source && !sourceIds.has(coupling.source)) {
            fail(`${dofPath}.coupling[${couplingIndex}] 引用未知来源：${coupling.source}`);
          }
        });
      }
    });

    if (Array.isArray(joint.couplings)) {
      joint.couplings.forEach((coupling, index) => {
        if (coupling?.source && !sourceIds.has(coupling.source)) {
          fail(`joints.${joint.id}.couplings[${index}] 引用未知来源：${coupling.source}`);
        }
      });
    }
  }

  for (const requiredId of REQUIRED_JOINT_IDS) {
    if (!jointIds.has(requiredId)) fail(`缺少必需关节组：${requiredId}`);
  }

  if (!Array.isArray(raw.metrics) || raw.metrics.length < 9) fail('metrics 至少需要 9 个可计算指标');
  const metricIds = new Set();
  for (const metric of raw.metrics) {
    if (!metric?.metricId) fail('存在缺少 metricId 的指标');
    if (metricIds.has(metric.metricId)) fail(`metricId 重复：${metric.metricId}`);
    metricIds.add(metric.metricId);
    if (!jointIds.has(metric.jointId)) fail(`指标 ${metric.metricId} 引用未知关节：${metric.jointId}`);
    if (!metric.probeId) fail(`指标 ${metric.metricId} 缺少 probeId`);
    if (!SIDE_SCOPES.has(metric.sideScope)) fail(`指标 ${metric.metricId} 的 sideScope 非法：${metric.sideScope}`);
    if (!CONFIDENCE_LEVELS.has(metric.confidence)) fail(`指标 ${metric.metricId} 的 confidence 非法：${metric.confidence}`);
    validateSourceRefs(metric.sourceRefs, sourceIds, `metrics.${metric.metricId}.sourceRefs`);
  }

  return raw;
}

export function loadJointLimits(options = {}) {
  const filePath = options.filePath || DEFAULT_CATALOG_PATH;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(`无法读取/解析关节约束目录 ${filePath}：${error.message}`);
  }
  return validateJointLimits(raw);
}

function catalogOrDefault(catalog) {
  if (catalog) return catalog;
  defaultCatalog ??= loadJointLimits();
  return defaultCatalog;
}

export function listJoints(catalog) {
  return catalogOrDefault(catalog).joints;
}

export function getJoint(jointId, catalog) {
  const found = listJoints(catalog).find((joint) => joint.id === jointId);
  if (!found) fail(`未知关节：${jointId}`);
  return found;
}

export function listMetrics(jointId, catalog) {
  const resolved = catalogOrDefault(catalog);
  if (jointId === undefined || jointId === null) return resolved.metrics;
  return resolved.metrics.filter((metric) => metric.jointId === jointId);
}

export function getMetric(metricId, catalog) {
  const found = listMetrics(undefined, catalog).find((metric) => metric.metricId === metricId);
  if (!found) fail(`未知指标：${metricId}`);
  return found;
}

export function resolveSource(sourceId, catalog) {
  const found = catalogOrDefault(catalog).sources.find((source) => source.id === sourceId);
  if (!found) fail(`未知来源：${sourceId}`);
  return found;
}
