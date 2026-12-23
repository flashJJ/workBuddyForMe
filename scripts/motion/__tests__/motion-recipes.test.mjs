import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_RECIPES_DIR,
  RECIPE_SCHEMA_VERSION,
  validateRecipe,
  loadRecipes,
  listRecipes,
  getRecipe,
  queryRecipes,
} from '../recipes-lib.mjs';
import { SUPPORTED_EXPECTATIONS } from '../analysis/rules-expectations.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const SCHEMA_PATH = path.join(DEFAULT_RECIPES_DIR, 'schema.json');
const RAISED_PATH = path.join(DEFAULT_RECIPES_DIR, 'raised-hand-gesture.json');
const TWO_HAND_PATH = path.join(DEFAULT_RECIPES_DIR, 'two-hand-contact.json');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function cloneBase() {
  return readJson(RAISED_PATH);
}

function expectInvalid(mutator, pattern) {
  const recipe = cloneBase();
  mutator(recipe);
  assert.throws(() => validateRecipe(recipe), (error) => {
    assert.match(error.message, /^\[motion-recipes\] /);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

test('schema.json 可解析且与校验器版本一致', () => {
  const schema = readJson(SCHEMA_PATH);
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.$id, 'https://workbuddyforme.local/schemas/wbfm-motion-recipe/v0.1.0.json');
  assert.equal(schema.properties.schemaVersion.const, RECIPE_SCHEMA_VERSION);
  assert.equal(schema.additionalProperties, false);
  for (const key of schema.required) {
    assert.ok(schema.properties[key], `schema 缺少 required 字段定义：${key}`);
  }
  assert.deepEqual(Object.keys(schema.$defs).sort(), ['antiPattern', 'parameter', 'phase', 'rigSolution', 'target']);
});

test('默认目录：七个原型均为 active，targets 指标全部已校准', () => {
  const recipes = loadRecipes();
  assert.equal(recipes.length, 7);
  assert.deepEqual(recipes.map((recipe) => recipe.id), ['dejected-posture', 'finger-gesture', 'nuzzle-affection', 'raised-hand-gesture', 'sit-transition', 'tremble-fear', 'two-hand-contact']);
  for (const recipe of recipes) {
    assert.equal(recipe.schemaVersion, RECIPE_SCHEMA_VERSION);
    assert.equal(recipe.status, 'active');
    assert.equal(recipe.phases[0].startRatio, 0);
    assert.equal(recipe.phases.at(-1).endRatio, 1);
    for (const target of recipe.targets) {
      const calibrated = target.metric === 'contact-cycle-count' || Boolean(SUPPORTED_EXPECTATIONS[target.metric]);
      assert.ok(calibrated, `${recipe.id} 使用了未校准指标：${target.metric}`);
    }
    for (const solution of Object.values(recipe.solvedByRig)) {
      assert.ok(fs.existsSync(path.resolve(ROOT, solution.reference)), `reference 不存在：${solution.reference}`);
    }
  }
});

test('raised-hand-gesture：beckon 经验字段完整', () => {
  const recipe = getRecipe('raised-hand-gesture');
  assert.deepEqual(recipe.tags, ['gesture', 'one-hand', 'raised-arm']);
  assert.ok(recipe.relatedActions.includes('self.gesture.beckon'));
  assert.equal(recipe.semantic.palmRelation, 'down');
  assert.equal(recipe.semantic.emotion.preset, 'happy');
  assert.equal(recipe.semantic.emotion.minWeight, 0.4);
  assert.deepEqual(recipe.parameters.map((param) => param.name), ['side', 'palmRelation', 'fingerPose', 'cycles', 'durationMs']);
  assert.deepEqual(recipe.phases.map((phase) => phase.id), ['rest', 'raise', 'oscillate', 'lower']);
  assert.deepEqual(recipe.targets.map((target) => target.metric), ['palm-normal-y', 'hand-height-relative-head', 'expression-weight']);
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.rightUpperArm, [0, 63, 23]);
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.rightLowerArm, [0, 42, -94]);
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.rightHand, [4, 3, 41]);
  assert.deepEqual(recipe.solvedByRig.vrm1.anchorBones, recipe.solvedByRig.vrm0.anchorBones);
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['arm-too-high', 'fingers-splayed', 'thumb-curl', 'wrist-overload']);
});

test('dejected-posture：低落姿态字段完整', () => {
  const recipe = getRecipe('dejected-posture');
  assert.ok(recipe.relatedActions.includes('self.emotion.dejected'));
  assert.equal(recipe.semantic.intent, 'dejected-low-mood');
  assert.equal(recipe.semantic.palmRelation, 'any');
  assert.equal(recipe.semantic.emotion.preset, 'sad');
  assert.equal(recipe.semantic.emotion.minWeight, 0.5);
  assert.deepEqual(recipe.targets.map((target) => target.metric), ['expression-weight', 'head-chest-pitch-deg', 'hand-height-relative-head']);
  assert.deepEqual(recipe.phases.map((phase) => phase.id), ['rest', 'droop', 'hold', 'recover']);
  assert.equal(recipe.solvedByRig.vrm0.reference, 'scripts/motion/sources/gesture/dejected.json');
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.neck, [18, 0, 0]);
  assert.deepEqual(recipe.solvedByRig.vrm1.anchorBones, recipe.solvedByRig.vrm0.anchorBones);
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['neck-only-drop', 'arms-raised', 'stiff-face', 'over-bow', 'fast-nod']);
});

test('nuzzle-affection：依偎亲昵字段完整', () => {
  const recipe = getRecipe('nuzzle-affection');
  assert.ok(recipe.relatedActions.includes('self.emotion.nuzzle'));
  assert.equal(recipe.semantic.intent, 'nuzzle-affection');
  assert.equal(recipe.semantic.emotion.preset, 'happy');
  assert.deepEqual(recipe.targets.map((target) => target.metric), ['hand-height-relative-head', 'hand-height-relative-head', 'expression-weight']);
  assert.deepEqual(recipe.phases.map((phase) => phase.id), ['rest', 'nuzzle', 'recover']);
  assert.equal(recipe.solvedByRig.vrm0.reference, 'scripts/motion/sources/gesture/nuzzle.json');
  assert.deepEqual(recipe.solvedByRig.vrm1.anchorBones, recipe.solvedByRig.vrm0.anchorBones);
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['arms-too-low', 'head-stiff', 'face-flat']);
});

test('sit-transition：坐下/站起过渡字段完整', () => {
  const recipe = getRecipe('sit-transition');
  assert.deepEqual(recipe.relatedActions, ['self.posture.sit-down', 'self.posture.stand-up']);
  assert.deepEqual(recipe.targets.map((target) => target.metric), ['hips-height', 'hips-height-max', 'knee-flexion', 'knee-flexion']);
  assert.deepEqual(recipe.phases.map((phase) => phase.id), ['rest', 'transition', 'settle']);
  assert.equal(recipe.solvedByRig.vrm0.reference, 'scripts/motion/sources/gesture/sit-down.json');
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.leftUpperLeg, [-75, 0, 0]);
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['foot-slide', 'stiff-knees', 'too-low-hips']);
});

test('tremble-fear：害怕发抖字段完整', () => {
  const recipe = getRecipe('tremble-fear');
  assert.ok(recipe.relatedActions.includes('self.emotion.tremble'));
  assert.equal(recipe.semantic.emotion.preset, 'sad');
  assert.deepEqual(recipe.targets.map((target) => target.metric), ['hand-height-relative-head', 'hand-height-relative-head', 'expression-weight']);
  assert.deepEqual(recipe.phases.map((phase) => phase.id), ['rest', 'shake', 'recover']);
  assert.equal(recipe.solvedByRig.vrm0.reference, 'scripts/motion/sources/gesture/tremble.json');
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['arms-too-low', 'low-frequency-wave', 'face-flat']);
});

test('finger-gesture：OK/数数字段完整', () => {
  const recipe = getRecipe('finger-gesture');
  assert.deepEqual(recipe.relatedActions, ['self.gesture.ok', 'self.gesture.count-fingers']);
  assert.equal(recipe.semantic.palmRelation, 'forward');
  assert.deepEqual(recipe.targets.map((target) => target.metric), ['palm-normal-z', 'hand-height-relative-head', 'expression-weight']);
  assert.deepEqual(recipe.phases.map((phase) => phase.id), ['rest', 'gesture', 'recover']);
  assert.equal(recipe.solvedByRig.vrm0.reference, 'scripts/motion/sources/gesture/ok.json');
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.rightIndexProximal, [0, 0, 45]);
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['wrist-overload', 'thumb-ring-miss', 'count-sequence-skip']);
});

test('two-hand-contact：clap 经验字段完整', () => {
  const recipe = getRecipe('two-hand-contact');
  assert.ok(recipe.relatedActions.includes('wbfm-clap'));
  assert.equal(recipe.semantic.palmRelation, 'opposed');
  assert.equal(recipe.semantic.contact.axis, 'palm-to-palm');
  assert.equal(recipe.semantic.contact.maxDistanceM, 0.03);
  assert.equal(recipe.semantic.rhythm.cycles, 2);
  const metrics = recipe.targets.map((target) => target.metric);
  for (const metric of ['palm-opposition', 'palm-opposition-alignment', 'finger-direction-up', 'thumb-direction-up', 'hand-distance', 'expression-weight', 'contact-cycle-count']) {
    assert.ok(metrics.includes(metric), `缺少目标指标：${metric}`);
  }
  const cycleTarget = recipe.targets.find((target) => target.metric === 'contact-cycle-count');
  assert.equal(cycleTarget.threshold, 0.03);
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.leftHand, [15, -30, 30]);
  assert.deepEqual(recipe.solvedByRig.vrm0.anchorBones.rightHand, [15, 30, -30]);
  assert.deepEqual(recipe.antiPatterns.map((pattern) => pattern.id), ['back-of-hands', 'crossed-hands', 'no-contact', 'frozen-face', 'no-rhythm']);
});

test('查询：tag/relatedAction/status/text 过滤与未知 id 报错', () => {
  assert.deepEqual(queryRecipes({ tag: 'one-hand' }).map((recipe) => recipe.id), ['finger-gesture', 'raised-hand-gesture']);
  assert.deepEqual(queryRecipes({ relatedAction: 'wbfm-clap' }).map((recipe) => recipe.id), ['two-hand-contact']);
  assert.deepEqual(queryRecipes({ relatedAction: 'self.gesture.beckon' }).map((recipe) => recipe.id), ['raised-hand-gesture']);
  assert.equal(queryRecipes({ status: 'active' }).length, 7);
  assert.equal(queryRecipes({ status: 'draft' }).length, 0);
  assert.deepEqual(queryRecipes({ text: '掌心相向' }).map((recipe) => recipe.id), ['two-hand-contact']);
  assert.deepEqual(queryRecipes({ text: 'BECKON' }).map((recipe) => recipe.id), ['raised-hand-gesture']);
  assert.deepEqual(queryRecipes({ relatedAction: 'self.emotion.dejected' }).map((recipe) => recipe.id), ['dejected-posture']);
  assert.deepEqual(queryRecipes({ relatedAction: 'self.posture.stand-up' }).map((recipe) => recipe.id), ['sit-transition']);
  assert.equal(queryRecipes({ tag: 'one-hand', relatedAction: 'wbfm-clap' }).length, 0);
  assert.equal(listRecipes().length, 7);
  assert.throws(() => getRecipe('not-exist'), /未知 recipe：not-exist/);
});

test('负例：根字段、版本与基本元数据', () => {
  expectInvalid((recipe) => { recipe.schemaVersion = 'wbfm-motion-recipe/v9.9.9'; }, /schemaVersion/);
  expectInvalid((recipe) => { recipe.extra = true; }, /未知字段：extra/);
  expectInvalid((recipe) => { recipe.id = 'Bad_ID'; }, /id 非法/);
  expectInvalid((recipe) => { recipe.title = ' '; }, /title/);
  expectInvalid((recipe) => { recipe.status = 'wip'; }, /status 非法/);
  expectInvalid((recipe) => { recipe.tags = []; }, /tags/);
  expectInvalid((recipe) => { recipe.tags = ['gesture', 'gesture']; }, /重复/);
  expectInvalid((recipe) => { recipe.relatedActions = ['']; }, /relatedActions/);
  expectInvalid((recipe) => { recipe.notes = 42; }, /notes/);
  expectInvalid((recipe) => { recipe.semantic = {}; }, /semantic/);
  expectInvalid((recipe) => { recipe.semantic.palmRelation = 'sideways'; }, /palmRelation/);
  expectInvalid((recipe) => { recipe.semantic.emotion.preset = 'grin'; }, /emotion.preset/);
  expectInvalid((recipe) => { recipe.semantic.emotion.minWeight = 1.5; }, /minWeight/);
  expectInvalid((recipe) => { recipe.semantic.contact = { maxDistanceM: -1 }; }, /maxDistanceM/);
  expectInvalid((recipe) => { recipe.semantic.rhythm = { cycles: 0 }; }, /rhythm.cycles/);
  expectInvalid((recipe) => { recipe.semantic.rhythm = { periodMs: 0 }; }, /rhythm.periodMs/);
});

test('负例：parameters 约束', () => {
  expectInvalid((recipe) => { recipe.parameters = []; }, /parameters/);
  expectInvalid((recipe) => { recipe.parameters[1].name = recipe.parameters[0].name; }, /参数名重复/);
  expectInvalid((recipe) => { recipe.parameters[0].type = 'select'; }, /\.type 非法/);
  expectInvalid((recipe) => { recipe.parameters[0].values = []; }, /values/);
  expectInvalid((recipe) => { recipe.parameters[0].default = 'middle'; }, /default 不在 values/);
  expectInvalid((recipe) => { recipe.parameters[3].default = 5; }, /default > max/);
  expectInvalid((recipe) => { recipe.parameters[3].min = 5; recipe.parameters[3].max = 1; }, /min > max/);
  expectInvalid((recipe) => { recipe.parameters[0].unknown = 1; }, /未知字段/);
  expectInvalid((recipe) => { recipe.parameters[0].name = '1bad'; }, /\.name 非法/);
  expectInvalid((recipe) => { recipe.parameters[0].description = ''; }, /description/);
});

test('负例：targets 指标、op、side 与阈值', () => {
  expectInvalid((recipe) => { recipe.targets = []; }, /targets/);
  expectInvalid((recipe) => { recipe.targets[0].metric = 'vibes'; }, /未知或未校准指标/);
  expectInvalid((recipe) => { recipe.targets[0].op = '=='; }, /\.op 非法/);
  expectInvalid((recipe) => { recipe.targets[0].value = 'high'; }, /\.value/);
  expectInvalid((recipe) => { delete recipe.targets[0].side; }, /side=left\/right/);
  expectInvalid((recipe) => { recipe.targets[2].side = 'right'; }, /表情 preset/);
  expectInvalid((recipe) => {
    recipe.targets = [{ metric: 'hand-distance', side: 'both', op: '<=', value: 0.03 }];
  }, /不应带 side/);
  expectInvalid((recipe) => {
    recipe.targets = [{ metric: 'contact-cycle-count', op: '>=', value: 2 }];
  }, /threshold/);
  expectInvalid((recipe) => {
    recipe.targets = [{ metric: 'contact-cycle-count', op: '>=', value: 2, threshold: 0 }];
  }, /threshold/);
  expectInvalid((recipe) => { recipe.targets[0].extra = 1; }, /未知字段/);
});

test('负例：phases 连续覆盖与角色', () => {
  expectInvalid((recipe) => { recipe.phases = []; }, /phases/);
  expectInvalid((recipe) => { recipe.phases[0].startRatio = 0.1; }, /不连续/);
  expectInvalid((recipe) => { recipe.phases[1].startRatio = 0.2; }, /不连续/);
  expectInvalid((recipe) => { recipe.phases[1].endRatio = 0.5; recipe.phases[2].startRatio = 0.4; }, /不连续/);
  expectInvalid((recipe) => { recipe.phases[3].endRatio = 0.9; }, /覆盖到 1/);
  expectInvalid((recipe) => { recipe.phases[1].startRatio = 0.3; recipe.phases[1].endRatio = 0.3; }, /startRatio 必须小于 endRatio/);
  expectInvalid((recipe) => { recipe.phases[0].startRatio = -0.1; }, /\[0,1\]/);
  expectInvalid((recipe) => { recipe.phases[1].endRatio = 1.2; }, /\[0,1\]/);
  expectInvalid((recipe) => { recipe.phases[1].role = 'wave'; }, /role 非法/);
  expectInvalid((recipe) => { recipe.phases[1].id = recipe.phases[0].id; }, /phase id 重复/);
  expectInvalid((recipe) => { recipe.phases[0].id = 'Rest'; }, /\.id 非法/);
  expectInvalid((recipe) => { recipe.phases[0].extra = 1; }, /未知字段/);
});

test('负例：solvedByRig 与 antiPatterns', () => {
  expectInvalid((recipe) => { recipe.solvedByRig = {}; }, /solvedByRig/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm2 = recipe.solvedByRig.vrm0; }, /未知 rig/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm0.reference = ''; }, /reference/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm0.notes = ''; }, /notes/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm0.anchorBones.unknownBone = [0, 0, 0]; }, /未知骨骼/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm0.anchorBones.rightHand = [0, 0]; }, /3 个欧拉角/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm0.anchorBones.rightHand = [0, 0, 200]; }, /\[-180,180\]/);
  expectInvalid((recipe) => { recipe.solvedByRig.vrm0.anchorBones = {}; }, /anchorBones/);
  expectInvalid((recipe) => { recipe.antiPatterns = []; }, /antiPatterns/);
  expectInvalid((recipe) => { recipe.antiPatterns[1].id = recipe.antiPatterns[0].id; }, /antiPattern id 重复/);
  expectInvalid((recipe) => { recipe.antiPatterns[0].guard = ''; }, /guard/);
  expectInvalid((recipe) => { recipe.antiPatterns[0].description = ''; }, /description/);
  expectInvalid((recipe) => { recipe.antiPatterns[0].extra = 1; }, /未知字段/);
});

test('loader：临时目录校验重复 id、缺失 reference 与 schema.json 排除', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-recipes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = readJson(TWO_HAND_PATH);

  fs.writeFileSync(path.join(dir, 'schema.json'), JSON.stringify({ note: 'not a recipe' }));
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(base));
  const loaded = loadRecipes({ dirPath: dir });
  assert.deepEqual(loaded.map((recipe) => recipe.id), ['two-hand-contact']);

  fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(base));
  assert.throws(() => loadRecipes({ dirPath: dir }), /recipe id 重复：two-hand-contact/);

  fs.rmSync(path.join(dir, 'b.json'));
  const missingRef = structuredClone(base);
  missingRef.solvedByRig.vrm0.reference = 'scripts/motion/does-not-exist.json';
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(missingRef));
  assert.throws(() => loadRecipes({ dirPath: dir }), /reference 不存在/);
  assert.equal(loadRecipes({ dirPath: dir, checkReferences: false }).length, 1);

  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ ...base, schemaVersion: 'bad' }));
  assert.throws(() => loadRecipes({ dirPath: dir }), /a\.json：\[motion-recipes\]/);
});
