import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isPublicMirror } from './public-mirror.mjs';

function makeTree(dirs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-public-mirror-'));
  for (const dir of dirs) fs.mkdirSync(path.join(root, dir), { recursive: true });
  return root;
}

test('公开副本：仅有 docs/roadmap，无 docs/knowledge 与 docs/development.md', () => {
  const root = makeTree(['docs/roadmap']);
  try {
    assert.equal(isPublicMirror(root), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('私有检出：docs/knowledge 或 docs/development.md 任一存在都不算公开副本', () => {
  const withKnowledge = makeTree(['docs/roadmap', 'docs/knowledge']);
  const withDevelopment = makeTree(['docs/roadmap', 'docs/development.md']);
  try {
    assert.equal(isPublicMirror(withKnowledge), false);
    assert.equal(isPublicMirror(withDevelopment), false);
  } finally {
    fs.rmSync(withKnowledge, { recursive: true, force: true });
    fs.rmSync(withDevelopment, { recursive: true, force: true });
  }
});

test('缺 docs/roadmap 的精简检出不视为公开副本（避免误跳过文档门禁）', () => {
  const root = makeTree([]);
  try {
    assert.equal(isPublicMirror(root), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
