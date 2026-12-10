import test from 'node:test';
import assert from 'node:assert/strict';
import { findOptionalUniqueWindow, findUniqueWindow, formatWindowIdentities, sanitizeWindowUrl } from './cdp-window-identity.mjs';

const windows = [
  { role: 'main', roleSupported: true, url: 'http://127.0.0.1:42337/chat', innerWidth: 1440, innerHeight: 900 },
  { role: 'pet', roleSupported: true, url: 'http://127.0.0.1:42337/pet?model=haru', innerWidth: 270, innerHeight: 480 },
  { role: 'pet-chat', roleSupported: true, url: 'http://127.0.0.1:42337/chat', innerWidth: 423, innerHeight: 642 },
  { role: 'stage', roleSupported: true, url: 'http://127.0.0.1:42337/chat', innerWidth: 351, innerHeight: 624 },
];

test('只按主进程角色选主窗，裸 /chat 的其他窗口不能冒充', () => {
  const main = findUniqueWindow(windows, 'main');
  assert.equal(main.role, 'main');
  assert.equal(findUniqueWindow(windows, 'stage').role, 'stage');
});

test('零个候选直接失败，错误包含脱敏 target 清单', () => {
  assert.throws(
    () => findUniqueWindow(windows.filter((win) => win.role !== 'main'), 'main'),
    /未找到唯一 main/,
  );
});

test('可选角色允许零个，但多个仍直接失败', () => {
  assert.equal(findOptionalUniqueWindow(windows, 'stage').role, 'stage');
  assert.equal(findOptionalUniqueWindow(windows.filter((win) => win.role !== 'stage'), 'stage'), null);
  assert.throws(
    () => findOptionalUniqueWindow([...windows, { ...windows[3] }], 'stage'),
    /找到 2 个 stage/,
  );
});

test('多个同角色候选直接失败，不选择第一个', () => {
  const duplicated = [...windows, { ...windows[0], url: 'http://127.0.0.1:42337/meetings' }];
  assert.throws(() => findUniqueWindow(duplicated, 'main'), /找到 2 个 main/);
});

test('target 摘要移除 query，避免 OBS token 等敏感参数进入日志', () => {
  const safe = sanitizeWindowUrl('http://127.0.0.1:42337/pet/obs?token=secret');
  assert.equal(safe, 'http://127.0.0.1:42337/pet/obs');
  assert.equal(formatWindowIdentities([{ ...windows[0], url: 'http://127.0.0.1/chat?token=secret' }])[0].url,
    'http://127.0.0.1/chat');
});

test('旧壳无 roleSupported 时返回 unknown，不能按 URL 猜测', () => {
  assert.throws(() => findUniqueWindow([{ ...windows[0], role: 'unknown', roleSupported: false }], 'main'), /禁止回退/);
  const summary = formatWindowIdentities(windows);
  assert.equal(summary.length, 4);
  assert.deepEqual(summary[2].viewport, [423, 642]);
});
