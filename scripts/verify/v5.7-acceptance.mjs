import '../playwright-guard.mjs';
/**
 * v5.7 自动化验收（CDP / Playwright）。
 * 前提：dev Electron 已用 --remote-debugging-port 启动，并设置 WBFM_DEBUG_PORT 环境变量。
 * 运行：$env:WBFM_DEBUG_PORT='<dev CDP 端口>'; node scripts/verify/v5.7-acceptance.mjs
 *
 * 说明：dev 页面切换较慢，设置项统一走内部 API；桌宠行为与 OBS 页面走真实 DOM。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const DEBUG_PORT = process.env.WBFM_DEBUG_PORT;
if (!DEBUG_PORT) throw new Error('请设置 WBFM_DEBUG_PORT（dev Electron 的 CDP 端口）');
const DATA_ROOT = process.env.WBFM_DATA_ROOT ?? path.join(os.homedir(), '.workbuddy-for-me');
const OUT = path.join('test-results', 'v5.7-acceptance');
const report = [];
let failed = 0;

fs.mkdirSync(OUT, { recursive: true });

function check(name, ok, detail = '') {
  report.push({ name, ok, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitFor(fn, timeout = 15_000, interval = 250) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, interval));
  }
  return false;
}

async function api(page, apiPath, method, body) {
  return page.evaluate(
    async ({ apiPath, method, body }) => {
      const headers = { 'content-type': 'application/json' };
      const token = window.wbfm?.token;
      if (token) headers['x-wbfm-token'] = token;
      const res = await fetch(apiPath, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      return { status: res.status, text };
    },
    { apiPath, method, body },
  );
}

async function rpc(body, token) {
  const res = await fetch(`${BASE}/api/pet/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, json };
}

function readEndpoints() {
  return JSON.parse(fs.readFileSync(path.join(DATA_ROOT, 'pet-endpoints.json'), 'utf8'));
}

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`);
const pages = browser.contexts().flatMap((c) => c.pages());
const main = pages.find((p) => p.url().includes('127.0.0.1') && !p.url().includes('/pet?') && !p.url().startsWith('chrome-error'));
if (!main) throw new Error('主窗未找到');
const BASE = new URL(main.url()).origin;
// 全新 profile（打包态验收常见）：首次向导会挡住输入框，先跳过
if (await main.locator('[role="dialog"]').count()) {
  const skip = main.locator('[role="dialog"]').getByRole('button', { name: /跳过|Skip/ });
  if (await skip.count()) {
    await skip.first().click().catch(() => undefined);
    await main.waitForTimeout(800);
  }
}
let pet = pages.find((p) => p.url().includes('/pet?') && !p.url().startsWith('chrome-error'));

// A0 桌宠窗缺失/加载失败：直接导航修复（dev 重启后常见 ERR_CONNECTION_REFUSED）
if (!pet) {
  const broken = pages.find((p) => p.url().startsWith('chrome-error'));
  if (broken) {
    await broken.goto(`${BASE}/pet?model=haru`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    pet = broken;
  } else {
    await main.evaluate(() => window.wbfm?.pet?.open('haru'));
    await main.waitForTimeout(15_000);
    pet = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith('chrome-error') || p.url().includes('/pet?'));
    if (pet?.url().startsWith('chrome-error')) {
      await pet.goto(`${BASE}/pet?model=haru`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    }
  }
}
if (pet) await pet.waitForSelector('[data-presence]', { timeout: 120_000 }).catch(() => undefined);
check('A0 主窗与桌宠窗可见', Boolean(main && pet && !pet.url().startsWith('chrome-error')), `pet=${pet?.url()}`);

// A1 通过内部 API 开启陪伴 + 打字（等价设置页开关）
const put = await api(main, '/api/voice/settings', 'PUT', {
  petPresenceEnabled: true,
  petTypingEnabled: true,
});
const get = await api(main, '/api/voice/settings', 'GET');
let settings = null;
try {
  settings = JSON.parse(get.text)?.data ?? null;
} catch {
  settings = null;
}
check(
  'A1 陪伴信号 + 打字节奏已开启',
  put.status === 200 && settings?.petPresenceEnabled === true && settings?.petTypingEnabled === true,
  `put=${put.status} presence=${settings?.petPresenceEnabled} typing=${settings?.petTypingEnabled}`,
);

// 重载桌宠页，确保拿到最新 settings
await pet.goto(`${BASE}/pet?model=haru`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
await pet.waitForSelector('[data-presence]', { timeout: 120_000 });
await pet.screenshot({ path: path.join(OUT, 'pet-presence.png') });

// A2 真实键盘输入（SendKeys 走 OS 钩子）→ 桌宠 data-typing
await main.goto(`${BASE}/chat`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
// 未配置模型的新 profile 没有聊天输入框；键入只依赖 OS 焦点，直接聚焦窗口即可
const composer = main.locator('textarea').first();
if (await composer.count()) {
  await composer.click();
} else {
  await main.evaluate(() => document.body.focus());
}
await main.bringToFront();
await main.evaluate(() => window.focus());
await new Promise((r) => setTimeout(r, 500));

const presenceNow = await pet.evaluate(
  () => document.querySelector('[data-presence]')?.getAttribute('data-presence') ?? 'away',
);
if (presenceNow === 'away') {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = [System.Drawing.Point]::new(300,300)',
    ],
    { timeout: 10_000 },
  );
  await main.waitForTimeout(8_000);
}

const before = await pet.evaluate(
  () => document.querySelector('[data-presence]')?.getAttribute('data-typing') ?? 'missing',
);
await pet.screenshot({ path: path.join(OUT, 'pet-typing-before.png') });
try {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      "$ws=New-Object -ComObject WScript.Shell; $p=Get-Process -Name WorkBuddyForMe -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending | Select-Object -First 1; if ($p) { $ws.AppActivate($p.Id) | Out-Null }; Start-Sleep -Milliseconds 500; $ws.SendKeys('abcdefghij')",
    ],
    { timeout: 20_000 },
  );
} catch (error) {
  check('A2 SendKeys 发送', false, String(error).slice(0, 200));
}

const typingOn = await waitFor(
  async () =>
    (await pet.evaluate(
      () => document.querySelector('[data-presence]')?.getAttribute('data-typing') ?? '0',
    )) === '1',
  8_000,
  200,
);
check('A2 键入后桌宠进入 typing 状态', typingOn, `before=${before}`);
const indicatorOn = (await pet.locator('[data-testid="pet-typing-indicator"]').count()) > 0;
check('A2 桌宠显示输入指示', indicatorOn);
await pet.screenshot({ path: path.join(OUT, 'pet-typing-on.png') });

const typingOff = await waitFor(
  async () =>
    (await pet.evaluate(
      () => document.querySelector('[data-presence]')?.getAttribute('data-typing') ?? '1',
    )) === '0',
  12_000,
  400,
);
const indicatorOff = (await pet.locator('[data-testid="pet-typing-indicator"]').count()) === 0;
check('A2 停止输入后 typing 回落且指示消失', typingOff && indicatorOff);
await pet.screenshot({ path: path.join(OUT, 'pet-typing-off.png') });

// A3 Pet MCP：通过内部 API 开启
const mcpOn = await api(main, '/api/pet/endpoints', 'PATCH', { target: 'mcp', enabled: true });
const endpointReady = await waitFor(() => {
  try {
    const state = readEndpoints();
    return state.mcp.enabled && state.mcp.token.length > 0;
  } catch {
    return false;
  }
}, 10_000);
check('A3 Pet MCP 已启用并生成 token', mcpOn.status === 200 && endpointReady);
const token = endpointReady ? readEndpoints().mcp.token : '';

const init = await rpc(
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'v57-acceptance', version: '1.0' },
    },
  },
  token,
);
check('A3 initialize 200', init.status === 200 && Boolean(init.json?.result));
const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, token);
const toolNames = (list.json?.result?.tools ?? []).map((t) => t.name);
const expected = [
  'pet_status',
  'pet_open',
  'pet_close',
  'pet_say',
  'pet_play_action',
  'pet_set_comfort',
  'pet_switch_model',
];
check('A3 tools/list 返回 7 工具', expected.every((n) => toolNames.includes(n)), toolNames.join(','));

async function call(name, args = {}) {
  const res = await rpc(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } },
    token,
  );
  return { status: res.status, result: res.json?.result, error: res.json?.error };
}

const status = await call('pet_status');
const statusText = status.result?.content?.[0]?.text ?? '';
check('A3 pet_status', status.status === 200 && statusText.includes('modelId'), statusText.slice(0, 120));
const currentModel = JSON.parse(statusText || '{}').modelId || 'haru';

check('A3 pet_open', (await call('pet_open', { modelId: currentModel })).status === 200);
check('A3 pet_say', (await call('pet_say', { text: 'v5.7 验收' })).status === 200);
check(
  'A3 pet_play_action',
  (await call('pet_play_action', { quickAction: 'play-eat-rice' })).status === 200,
);
check(
  'A3 pet_set_comfort',
  (await call('pet_set_comfort', { scale: 1.05, quiet: false })).status === 200,
);
await call('pet_set_comfort', { scale: 1, quiet: false });
check(
  'A3 pet_switch_model',
  (await call('pet_switch_model', { modelId: currentModel })).status === 200,
);
check('A3 pet_close', (await call('pet_close')).status === 200);

const closedSay = await call('pet_say', { text: 'closed' });
check(
  'A3 关闭后说话返回工具错误（409 语义）',
  closedSay.result?.isError === true,
  closedSay.result?.content?.[0]?.text?.slice(0, 120),
);
await call('pet_open', { modelId: currentModel });
await waitFor(async () => {
  const found = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => p.url().includes('/pet?') || p.url().startsWith('chrome-error'));
  if (found) pet = found;
  return Boolean(found);
}, 20_000, 500);

const badToken = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, 'wrong-token');
check('A3 错误 token 401', badToken.status === 401);

await api(main, '/api/pet/endpoints', 'PATCH', { target: 'mcp', enabled: false });
await waitFor(() => {
  try {
    return readEndpoints().mcp.enabled === false;
  } catch {
    return false;
  }
}, 5_000);
const disabled = await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/list' }, token);
check('A3 关闭后 404', disabled.status === 404);
await api(main, '/api/pet/endpoints', 'PATCH', { target: 'mcp', enabled: true });
await waitFor(() => {
  try {
    return readEndpoints().mcp.enabled === true;
  } catch {
    return false;
  }
}, 5_000);

const auditFile = path.join(DATA_ROOT, 'logs', 'pet-mcp.jsonl');
check(
  'A3 审计写入 pet-mcp.jsonl',
  fs.existsSync(auditFile) && fs.readFileSync(auditFile, 'utf8').includes('pet_say'),
);

// A4 OBS：通过内部 API 开启
const obsOn = await api(main, '/api/pet/endpoints', 'PATCH', { target: 'obs', enabled: true });
await waitFor(() => {
  try {
    return readEndpoints().obs.enabled === true;
  } catch {
    return false;
  }
}, 5_000);
const obsState = readEndpoints();
const obsUrl = `${BASE}/pet/obs?token=${obsState.obs.token}`;
check('A4 OBS 地址已生成', obsOn.status === 200 && obsState.obs.token.length > 0);

const obsRes = await fetch(obsUrl);
check('A4 OBS 有效 token 200', obsRes.status === 200, `HTTP ${obsRes.status}`);
const badObs = await fetch(`${BASE}/pet/obs?token=wrong-token`);
check('A4 OBS 错误 token 403', badObs.status === 403, `HTTP ${badObs.status}`);

// OBS 复用桌宠窗导航（Electron CDP 不支持 context.newPage）
await pet.goto(obsUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 });
const obsStage = await pet
  .getByTestId('pet-obs-stage')
  .waitFor({ timeout: 120_000 })
  .then(() => true)
  .catch(() => false);
const obsDom = await pet.evaluate(() => ({
  hit: document.querySelectorAll('[data-testid^="pet-hit"]').length,
  subtitle: document.querySelectorAll('[data-testid="pet-subtitle-bubble"]').length,
  menu: document.querySelectorAll('[data-testid="motion-content-menu"]').length,
}));
check(
  'A4 OBS 只读舞台无命中盒/气泡/菜单',
  obsStage && obsDom.hit === 0 && obsDom.subtitle === 0 && obsDom.menu === 0,
  JSON.stringify(obsDom),
);
await pet.screenshot({ path: path.join(OUT, 'pet-obs.png') });
// 回到桌宠页，避免影响后续人工查看
await pet.goto(`${BASE}/pet?model=haru`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
await pet.waitForSelector('[data-presence]', { timeout: 120_000 }).catch(() => undefined);

await api(main, '/api/pet/endpoints', 'PATCH', { target: 'obs', enabled: false });
await waitFor(() => {
  try {
    return readEndpoints().obs.enabled === false;
  } catch {
    return false;
  }
}, 5_000);
const obsDisabled = await fetch(obsUrl);
check('A4 关闭 OBS 后 404', obsDisabled.status === 404, `HTTP ${obsDisabled.status}`);
await api(main, '/api/pet/endpoints', 'PATCH', { target: 'obs', enabled: true });

// A5 SearXNG 健康与 JSON（打包态隔离环境可用 WBFM_ACCEPTANCE_SKIP_SEARXNG=1 跳过）
if (process.env.WBFM_ACCEPTANCE_SKIP_SEARXNG === '1') {
  check('A5 已跳过（WBFM_ACCEPTANCE_SKIP_SEARXNG=1）', true);
} else {
let healthOk = false;
let jsonOk = false;
try {
  healthOk = (await fetch('http://127.0.0.1:4444/healthz', { signal: AbortSignal.timeout(5_000) })).ok;
  const res = await fetch('http://127.0.0.1:4444/search?q=ping&format=json&engines=baidu', {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await res.json();
  jsonOk = res.ok && Array.isArray(payload.results);
} catch (error) {
  check('A5 SearXNG 探活异常', false, String(error).slice(0, 160));
}
check('A5 SearXNG healthz/JSON 可用', healthOk && jsonOk, `health=${healthOk} json=${jsonOk}`);
}

// 汇总
report.push({ name: 'SUMMARY', ok: failed === 0, detail: `${failed} failed` });
fs.writeFileSync(
  path.join(OUT, 'report.json'),
  JSON.stringify({ at: new Date().toISOString(), failed, report }, null, 2),
);
const md = [
  '# v5.7 自动化验收报告',
  '',
  `结果：${failed === 0 ? 'PASS' : `FAIL（${failed} 项）`}`,
  '',
  '| 项 | 结果 | 详情 |',
  '|---|---|---|',
  ...report.map((r) => `| ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.detail ?? ''} |`),
  '',
  '截图：`test-results/v5.7-acceptance/`',
].join('\n');
fs.writeFileSync(path.join(OUT, 'report.md'), md);
console.log(`\nREPORT ${path.join(OUT, 'report.md')}`);
await browser.close();
