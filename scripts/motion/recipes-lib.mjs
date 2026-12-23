import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HUMANOID_REST,
  EXPRESSION_PRESETS,
  PALM_RELATIONS,
  EXPECTATION_OPS,
} from './procedural-to-vrma.mjs';
import { SUPPORTED_EXPECTATIONS } from './analysis/rules-expectations.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
export const DEFAULT_RECIPES_DIR = path.join(HERE, 'recipes');
export const RECIPE_SCHEMA_VERSION = 'wbfm-motion-recipe/v0.1.0';

const ROOT_KEYS = new Set([
  'schemaVersion', 'id', 'title', 'summary', 'status', 'tags', 'relatedActions',
  'semantic', 'parameters', 'targets', 'phases', 'solvedByRig', 'antiPatterns', 'notes',
]);
const STATUSES = new Set(['active', 'draft', 'deprecated']);
const PARAMETER_TYPES = new Set(['number', 'enum', 'string', 'boolean']);
const PHASE_ROLES = new Set(['anticipation', 'action', 'hold', 'recovery', 'settle']);
const RIG_NAMES = new Set(['vrm0', 'vrm1']);
const RATIO_EPSILON = 1e-9;
const ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const PARAM_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9]*$/;
const CYCLE_METRIC = 'contact-cycle-count';

let defaultRecipes;

function fail(message) {
  throw new Error(`[motion-recipes] ${message}`);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertOnlyKeys(object, allowed, fieldPath) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) fail(`${fieldPath} 含未知字段：${key}`);
  }
}

function assertNonEmptyStringArray(value, fieldPath) {
  if (!Array.isArray(value) || value.length === 0) fail(`${fieldPath} 必须是非空数组`);
  const seen = new Set();
  value.forEach((item, index) => {
    if (!isNonEmptyString(item)) fail(`${fieldPath}[${index}] 必须是非空字符串`);
    if (seen.has(item)) fail(`${fieldPath} 存在重复项：${item}`);
    seen.add(item);
  });
}

function validateSemantic(semantic) {
  if (!isObject(semantic) || Object.keys(semantic).length === 0) {
    fail('semantic 必须是非空对象');
  }
  if (semantic.intent !== undefined && !isNonEmptyString(semantic.intent)) {
    fail('semantic.intent 必须是非空字符串');
  }
  if (semantic.palmRelation !== undefined && !PALM_RELATIONS.includes(semantic.palmRelation)) {
    fail(`semantic.palmRelation 非法：${semantic.palmRelation}`);
  }
  if (semantic.contact !== undefined) {
    const contact = semantic.contact;
    if (!isObject(contact)) fail('semantic.contact 必须是对象');
    if (contact.parts !== undefined) {
      if (!Array.isArray(contact.parts) || contact.parts.some((part) => !isNonEmptyString(part))) {
        fail('semantic.contact.parts 必须是字符串数组');
      }
    }
    for (const key of ['axis', 'height', 'fingers']) {
      if (contact[key] !== undefined && !isNonEmptyString(contact[key])) {
        fail(`semantic.contact.${key} 必须是非空字符串`);
      }
    }
    if (contact.maxDistanceM !== undefined) {
      if (typeof contact.maxDistanceM !== 'number' || !Number.isFinite(contact.maxDistanceM) || contact.maxDistanceM < 0) {
        fail('semantic.contact.maxDistanceM 必须是 >= 0 的数值');
      }
    }
  }
  if (semantic.emotion !== undefined) {
    const emotion = semantic.emotion;
    if (!isObject(emotion)) fail('semantic.emotion 必须是对象');
    if (!EXPRESSION_PRESETS.includes(emotion.preset)) {
      fail(`semantic.emotion.preset 非法：${emotion.preset}`);
    }
    if (emotion.minWeight !== undefined) {
      if (typeof emotion.minWeight !== 'number' || !Number.isFinite(emotion.minWeight) || emotion.minWeight < 0 || emotion.minWeight > 1) {
        fail('semantic.emotion.minWeight 必须在 [0,1] 内');
      }
    }
  }
  if (semantic.rhythm !== undefined) {
    const rhythm = semantic.rhythm;
    if (!isObject(rhythm)) fail('semantic.rhythm 必须是对象');
    if (rhythm.cycles !== undefined && (!Number.isInteger(rhythm.cycles) || rhythm.cycles < 1)) {
      fail('semantic.rhythm.cycles 必须是 >= 1 的整数');
    }
    if (rhythm.periodMs !== undefined && (typeof rhythm.periodMs !== 'number' || !Number.isFinite(rhythm.periodMs) || rhythm.periodMs <= 0)) {
      fail('semantic.rhythm.periodMs 必须是 > 0 的数值');
    }
  }
  if (semantic.visibleOutcome !== undefined && !isNonEmptyString(semantic.visibleOutcome)) {
    fail('semantic.visibleOutcome 必须是非空字符串');
  }
}

function validateParameters(parameters) {
  if (!Array.isArray(parameters) || parameters.length === 0) fail('parameters 必须是非空数组');
  const names = new Set();
  parameters.forEach((param, index) => {
    const fieldPath = `parameters[${index}]`;
    if (!isObject(param)) fail(`${fieldPath} 必须是对象`);
    assertOnlyKeys(param, new Set(['name', 'type', 'description', 'default', 'min', 'max', 'values']), fieldPath);
    if (typeof param.name !== 'string' || !PARAM_NAME_PATTERN.test(param.name)) {
      fail(`${fieldPath}.name 非法：${param.name}`);
    }
    if (names.has(param.name)) fail(`参数名重复：${param.name}`);
    names.add(param.name);
    if (!PARAMETER_TYPES.has(param.type)) fail(`${fieldPath}.type 非法：${param.type}`);
    if (!isNonEmptyString(param.description)) fail(`${fieldPath}.description 不能为空`);
    if (param.min !== undefined && (typeof param.min !== 'number' || !Number.isFinite(param.min))) {
      fail(`${fieldPath}.min 必须是数值`);
    }
    if (param.max !== undefined && (typeof param.max !== 'number' || !Number.isFinite(param.max))) {
      fail(`${fieldPath}.max 必须是数值`);
    }
    if (param.min !== undefined && param.max !== undefined && param.min > param.max) {
      fail(`${fieldPath} min > max`);
    }
    if (param.values !== undefined) assertNonEmptyStringArray(param.values, `${fieldPath}.values`);
    if (param.type === 'enum') {
      if (!Array.isArray(param.values) || param.values.length === 0) fail(`${fieldPath} enum 参数必须提供 values`);
      if (param.default !== undefined && !param.values.includes(param.default)) {
        fail(`${fieldPath}.default 不在 values 中：${param.default}`);
      }
    }
    if (param.type === 'number' && param.default !== undefined) {
      if (typeof param.default !== 'number' || !Number.isFinite(param.default)) {
        fail(`${fieldPath}.default 必须是数值`);
      }
      if (param.min !== undefined && param.default < param.min) fail(`${fieldPath}.default < min`);
      if (param.max !== undefined && param.default > param.max) fail(`${fieldPath}.default > max`);
    }
    if (param.type === 'string' && param.default !== undefined && typeof param.default !== 'string') {
      fail(`${fieldPath}.default 必须是字符串`);
    }
    if (param.type === 'boolean' && param.default !== undefined && typeof param.default !== 'boolean') {
      fail(`${fieldPath}.default 必须是布尔值`);
    }
  });
}

function validateTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0) fail('targets 必须是非空数组');
  targets.forEach((target, index) => {
    const fieldPath = `targets[${index}]`;
    if (!isObject(target)) fail(`${fieldPath} 必须是对象`);
    assertOnlyKeys(target, new Set(['metric', 'side', 'op', 'value', 'threshold', 'note']), fieldPath);
    if (!isNonEmptyString(target.metric)) fail(`${fieldPath}.metric 不能为空`);
    if (!EXPECTATION_OPS.includes(target.op)) fail(`${fieldPath}.op 非法：${target.op}`);
    if (typeof target.value !== 'number' || !Number.isFinite(target.value)) {
      fail(`${fieldPath}.value 必须是数值`);
    }
    if (target.threshold !== undefined && (typeof target.threshold !== 'number' || !Number.isFinite(target.threshold) || target.threshold <= 0)) {
      fail(`${fieldPath}.threshold 必须是 > 0 的数值`);
    }
    if (target.note !== undefined && typeof target.note !== 'string') fail(`${fieldPath}.note 必须是字符串`);

    const spec = SUPPORTED_EXPECTATIONS[target.metric];
    const sideMode = target.metric === CYCLE_METRIC ? 'none' : spec?.sideMode;
    if (!sideMode) fail(`${fieldPath} 引用了未知或未校准指标：${target.metric}`);
    if (sideMode === 'left-right' && !['left', 'right'].includes(target.side)) {
      fail(`${fieldPath} 指标 ${target.metric} 需要 side=left/right`);
    }
    if (sideMode === 'preset' && !EXPRESSION_PRESETS.includes(target.side)) {
      fail(`${fieldPath} 指标 ${target.metric} 需要 side=已登记表情 preset 名，实际：${target.side}`);
    }
    if (sideMode === 'none' && target.side !== undefined) {
      fail(`${fieldPath} 指标 ${target.metric} 不应带 side`);
    }
    if (target.metric === CYCLE_METRIC && target.threshold === undefined) {
      fail(`${fieldPath} 指标 ${target.metric} 需要 threshold（接触阈值，米）`);
    }
  });
}

function validatePhases(phases) {
  if (!Array.isArray(phases) || phases.length === 0) fail('phases 必须是非空数组');
  const ids = new Set();
  let expectedStart = 0;
  phases.forEach((phase, index) => {
    const fieldPath = `phases[${index}]`;
    if (!isObject(phase)) fail(`${fieldPath} 必须是对象`);
    assertOnlyKeys(phase, new Set(['id', 'role', 'startRatio', 'endRatio', 'description']), fieldPath);
    if (typeof phase.id !== 'string' || !ID_PATTERN.test(phase.id)) fail(`${fieldPath}.id 非法：${phase.id}`);
    if (ids.has(phase.id)) fail(`phase id 重复：${phase.id}`);
    ids.add(phase.id);
    if (!PHASE_ROLES.has(phase.role)) fail(`${fieldPath}.role 非法：${phase.role}`);
    if (!isNonEmptyString(phase.description)) fail(`${fieldPath}.description 不能为空`);
    for (const key of ['startRatio', 'endRatio']) {
      if (typeof phase[key] !== 'number' || !Number.isFinite(phase[key]) || phase[key] < 0 || phase[key] > 1) {
        fail(`${fieldPath}.${key} 必须在 [0,1] 内`);
      }
    }
    if (phase.startRatio >= phase.endRatio) {
      fail(`${fieldPath} startRatio 必须小于 endRatio`);
    }
    if (Math.abs(phase.startRatio - expectedStart) > RATIO_EPSILON) {
      fail(`${fieldPath}.startRatio=${phase.startRatio} 与上一阶段结束值 ${expectedStart} 不连续`);
    }
    expectedStart = phase.endRatio;
  });
  if (Math.abs(expectedStart - 1) > RATIO_EPSILON) {
    fail(`phases 必须覆盖到 1，当前结束于 ${expectedStart}`);
  }
}

function validateSolvedByRig(solvedByRig) {
  if (!isObject(solvedByRig) || Object.keys(solvedByRig).length === 0) {
    fail('solvedByRig 必须是非空对象');
  }
  for (const [rig, solution] of Object.entries(solvedByRig)) {
    const fieldPath = `solvedByRig.${rig}`;
    if (!RIG_NAMES.has(rig)) fail(`${fieldPath} 未知 rig（仅支持 vrm0/vrm1）`);
    if (!isObject(solution)) fail(`${fieldPath} 必须是对象`);
    assertOnlyKeys(solution, new Set(['reference', 'anchorBones', 'notes']), fieldPath);
    if (!isNonEmptyString(solution.reference)) fail(`${fieldPath}.reference 不能为空`);
    if (!isNonEmptyString(solution.notes)) fail(`${fieldPath}.notes 不能为空`);
    if (!isObject(solution.anchorBones) || Object.keys(solution.anchorBones).length === 0) {
      fail(`${fieldPath}.anchorBones 必须是非空对象`);
    }
    for (const [bone, angles] of Object.entries(solution.anchorBones)) {
      if (!(bone in HUMANOID_REST)) fail(`${fieldPath}.anchorBones 引用未知骨骼：${bone}`);
      if (!Array.isArray(angles) || angles.length !== 3) {
        fail(`${fieldPath}.anchorBones.${bone} 必须是 3 个欧拉角数值`);
      }
      angles.forEach((angle, angleIndex) => {
        if (typeof angle !== 'number' || !Number.isFinite(angle) || angle < -180 || angle > 180) {
          fail(`${fieldPath}.anchorBones.${bone}[${angleIndex}] 超出 [-180,180]`);
        }
      });
    }
  }
}

function validateAntiPatterns(antiPatterns) {
  if (!Array.isArray(antiPatterns) || antiPatterns.length === 0) fail('antiPatterns 必须是非空数组');
  const ids = new Set();
  antiPatterns.forEach((pattern, index) => {
    const fieldPath = `antiPatterns[${index}]`;
    if (!isObject(pattern)) fail(`${fieldPath} 必须是对象`);
    assertOnlyKeys(pattern, new Set(['id', 'description', 'guard']), fieldPath);
    if (typeof pattern.id !== 'string' || !ID_PATTERN.test(pattern.id)) fail(`${fieldPath}.id 非法：${pattern.id}`);
    if (ids.has(pattern.id)) fail(`antiPattern id 重复：${pattern.id}`);
    ids.add(pattern.id);
    if (!isNonEmptyString(pattern.description)) fail(`${fieldPath}.description 不能为空`);
    if (!isNonEmptyString(pattern.guard)) fail(`${fieldPath}.guard 不能为空`);
  });
}

export function validateRecipe(raw) {
  if (!isObject(raw)) fail('recipe 根节点必须是 JSON 对象');
  assertOnlyKeys(raw, ROOT_KEYS, 'recipe');
  if (raw.schemaVersion !== RECIPE_SCHEMA_VERSION) {
    fail(`不支持的 schemaVersion：${raw.schemaVersion}（当前支持 ${RECIPE_SCHEMA_VERSION}）`);
  }
  if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) fail(`id 非法：${raw.id}`);
  if (!isNonEmptyString(raw.title)) fail('title 不能为空');
  if (!isNonEmptyString(raw.summary)) fail('summary 不能为空');
  if (!STATUSES.has(raw.status)) fail(`status 非法：${raw.status}`);
  assertNonEmptyStringArray(raw.tags, 'tags');
  assertNonEmptyStringArray(raw.relatedActions, 'relatedActions');
  validateSemantic(raw.semantic);
  validateParameters(raw.parameters);
  validateTargets(raw.targets);
  validatePhases(raw.phases);
  validateSolvedByRig(raw.solvedByRig);
  validateAntiPatterns(raw.antiPatterns);
  if (raw.notes !== undefined && typeof raw.notes !== 'string') fail('notes 必须是字符串');
  return raw;
}

export function loadRecipes(options = {}) {
  const dirPath = options.dirPath || DEFAULT_RECIPES_DIR;
  const checkReferences = options.checkReferences !== false;
  let entries;
  try {
    entries = fs.readdirSync(dirPath);
  } catch (error) {
    fail(`无法读取 recipe 目录 ${dirPath}：${error.message}`);
  }
  const files = entries.filter((name) => name.endsWith('.json') && name !== 'schema.json').sort();
  const recipes = [];
  const ids = new Set();
  for (const name of files) {
    const filePath = path.join(dirPath, name);
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
      fail(`无法解析 recipe ${name}：${error.message}`);
    }
    try {
      validateRecipe(raw);
    } catch (error) {
      fail(`${name}：${error.message}`);
    }
    if (ids.has(raw.id)) fail(`recipe id 重复：${raw.id}（${name}）`);
    ids.add(raw.id);
    if (checkReferences) {
      for (const [rig, solution] of Object.entries(raw.solvedByRig)) {
        const referencePath = path.resolve(REPO_ROOT, solution.reference);
        if (!fs.existsSync(referencePath)) {
          fail(`${name} 的 ${rig} reference 不存在：${solution.reference}`);
        }
      }
    }
    recipes.push(raw);
  }
  return recipes.sort((a, b) => a.id.localeCompare(b.id));
}

function recipesOrDefault(recipes) {
  if (recipes) return recipes;
  defaultRecipes ??= loadRecipes();
  return defaultRecipes;
}

export function listRecipes(recipes) {
  return recipesOrDefault(recipes);
}

export function getRecipe(recipeId, recipes) {
  const found = listRecipes(recipes).find((recipe) => recipe.id === recipeId);
  if (!found) fail(`未知 recipe：${recipeId}`);
  return found;
}

export function queryRecipes(filters = {}, recipes) {
  const { tag, relatedAction, status, text } = filters;
  const needle = typeof text === 'string' ? text.trim().toLowerCase() : '';
  return listRecipes(recipes).filter((recipe) => {
    if (tag !== undefined && !recipe.tags.includes(tag)) return false;
    if (relatedAction !== undefined && !recipe.relatedActions.includes(relatedAction)) return false;
    if (status !== undefined && recipe.status !== status) return false;
    if (needle) {
      const haystack = [
        recipe.id, recipe.title, recipe.summary,
        ...recipe.tags, ...recipe.relatedActions,
        recipe.semantic?.intent ?? '',
        recipe.semantic?.visibleOutcome ?? '',
      ].join('\n').toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}
