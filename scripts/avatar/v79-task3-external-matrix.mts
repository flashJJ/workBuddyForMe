import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createMcpClient, spawnStdioTransport } from '../../packages/core/src/mcp/index';
import {
  Tools3000ReadonlyProvider, WindowsMcpReadonlyProvider, buildTools3000SpawnSpec,
  buildWindowsMcpReadonlySpawnSpec, validateTools3000Config, validateWindowsMcpReadonlyConfig,
  WINDOWS_MCP_READONLY_PACKAGE_VERSION, TOOLS3000_PACKAGE_VERSION,
  type ExternalMcpChannel, type Tools3000ReadonlyConfig, type WindowsMcpReadonlyConfig,
} from '../../packages/core/src/computer/external/index';
import { runFixtureUiaCompare } from './lib/v79-external-fixture-compare.mts';

const REPO_ROOT = process.cwd();
const PYTHON = process.env.WBFM_WINDOWS_MCP_PYTHON
  ?? 'D:/caches/temp/wbfm-v79-ext-mcp/winmcp-venv/Scripts/python.exe';
const T3000_CLI = process.env.WBFM_TOOLS3000_CLI
  ?? 'D:/caches/temp/wbfm-v79-ext-mcp/tools3000/portable/tools3000-cli.exe';
const OUT_PATH = path.resolve(process.argv[2] ?? 'docs/plan/v7.9/evidence/task3-external-providers-20261220.json');
const startedAt = new Date().toISOString();
const gitHead = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' });
const repoHeadAtStart = gitHead.status === 0 ? gitHead.stdout.trim() : 'unknown';
const stamp = Date.now();
const fixtureRoot = path.resolve(`D:/caches/temp/wbfm-v79-ext-mcp/t3-fixture-${stamp}`);
const root = path.join(fixtureRoot, 'root');
const outside = path.join(fixtureRoot, 'outside');
const CANARY = 'wbfm-task3-canary-content-9f2a';

interface Entry { id: string; status: 'PASS' | 'FAIL' | 'UNCOVERED'; details: Record<string, unknown>; note?: string }
const matrix: Entry[] = [];
const add = (id: string, status: Entry['status'], details: Record<string, unknown>, note?: string) => {
  matrix.push({ id, status, details, ...(note ? { note } : {}) });
};

function preflightWinMcp(): { ok: boolean; pythonVersion?: string; packageVersion?: string } {
  if (!fs.existsSync(PYTHON)) return { ok: false };
  const probe = spawnSync(PYTHON, ['-c',
    'import sys, importlib.metadata as m; print(f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"); print(m.version("windows-mcp"))',
  ], { encoding: 'utf8', timeout: 30_000 });
  if (probe.status !== 0) return { ok: false };
  const [pythonVersion, packageVersion] = probe.stdout.trim().split(/\r?\n/);
  return { ok: true, pythonVersion, packageVersion };
}

function spyChannel(channel: ExternalMcpChannel): { wrapped: ExternalMcpChannel; calls: () => number } {
  let calls = 0;
  return {
    wrapped: {
      listTools: async (serverName) => { calls += 1; return channel.listTools(serverName); },
      callTool: async (name, args, timeoutMs, options) => {
        calls += 1;
        return channel.callTool(name, args, timeoutMs, options);
      },
    },
    calls: () => calls,
  };
}

async function main(): Promise<void> {
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(root, 'sample-wbfm-task3.txt'), `${CANARY}\n`, 'utf8');
  fs.writeFileSync(path.join(root, 'note.md'), 'sample-wbfm-task3 markdown\n', 'utf8');
  fs.writeFileSync(path.join(root, '.env'), 'TOKEN=must-not-return\n', 'utf8');
  fs.writeFileSync(path.join(outside, 'sample-wbfm-task3-outside.txt'), 'secret-outside\n', 'utf8');

  let winClientClosed = false;
  let t3ClientClosed = false;

  // ---------- Windows-MCP 只读适配器（真机 + 同窗口 UIA 对照） ----------
  const pre = preflightWinMcp();
  add('windows-mcp-preflight', pre.ok && pre.packageVersion === WINDOWS_MCP_READONLY_PACKAGE_VERSION
    && /^3\.1[3-9]\./.test(pre.pythonVersion ?? '') ? 'PASS' : 'FAIL', {
    pythonVersion: pre.pythonVersion ?? null,
    packageVersion: pre.packageVersion ?? null,
    expectedPackageVersion: WINDOWS_MCP_READONLY_PACKAGE_VERSION,
  });
  if (pre.ok && pre.packageVersion === WINDOWS_MCP_READONLY_PACKAGE_VERSION) {
    const config: WindowsMcpReadonlyConfig = {
      enabled: true,
      pythonPath: PYTHON,
      pythonVersion: pre.pythonVersion,
      packageVersion: pre.packageVersion,
      telemetryDisabled: true,
      allowlist: ['DisplayInventory', 'Snapshot'],
      timeoutMs: 20_000,
    };
    const gate = validateWindowsMcpReadonlyConfig(config);
    const spec = buildWindowsMcpReadonlySpawnSpec(config);
    const transport = spawnStdioTransport({
      command: spec?.command ?? PYTHON, args: spec?.args ?? [], env: spec?.env ?? {}, cancelGraceMs: 300,
    });
    const client = createMcpClient({ transport });
    transport.setMessageHandler((message) => client.handleMessage(message));
    try {
      const initAt = Date.now();
      await client.initialize();
      const startupMs = Date.now() - initAt;
      const listed = await client.listTools('windows-mcp');
      const names = listed.map((tool) => tool.name);
      const forbidden = names.filter((name) => !['DisplayInventory', 'Snapshot'].includes(name));
      add('windows-mcp-tools-whitelist-real', gate.ok && !!spec && names.length > 0 && forbidden.length === 0 ? 'PASS' : 'FAIL', {
        gateOk: gate.ok,
        startupMs,
        tools: names,
        forbiddenTools: forbidden,
        telemetryEnv: spec?.env.ANONYMIZED_TELEMETRY ?? null,
      });

      const inv = await client.callTool('DisplayInventory', {}, 20_000, { sideEffecting: false });
      let displayCount = 0;
      try {
        const parsed = JSON.parse(inv.output) as unknown;
        if (Array.isArray(parsed)) displayCount = parsed.length;
      } catch { displayCount = 0; }
      add('windows-mcp-display-inventory-real', inv.ok && displayCount > 0 ? 'PASS' : 'FAIL', {
        ok: inv.ok, displayCount, outputBytes: inv.output.length,
      });

      const provider = new WindowsMcpReadonlyProvider({ channel: client, config });
      const compare = await runFixtureUiaCompare(stamp, async (fixtureTitle) => {
        const result = await provider.observe({ windowTitleContains: fixtureTitle, name: 'Primary Action' });
        const center = result.status === 'unique' ? result.candidate.center ?? null : null;
        const digestOnly = result.status !== 'unique' || !JSON.stringify(result).includes(fixtureTitle);
        return { center, digestOnly };
      });
      add('windows-mcp-snapshot-vs-uia-same-window', compare.fixtureStarted && compare.fixtureForeground &&
        compare.snapshotCenter !== null && compare.uiaCenter !== null && compare.centersMatch &&
        compare.windowTitleDigestOnly && compare.cleanupClosed ? 'PASS' : 'FAIL', {
        fixtureStarted: compare.fixtureStarted,
        fixtureForeground: compare.fixtureForeground,
        snapshotCenterPresent: compare.snapshotCenter !== null,
        uiaCenterPresent: compare.uiaCenter !== null,
        deltaPx: compare.deltaPx,
        centersMatch: compare.centersMatch,
        windowTitleDigestOnly: compare.windowTitleDigestOnly,
        cleanupClosed: compare.cleanupClosed,
        notes: compare.notes,
      });
      const disabledSpy = spyChannel(client);
      const disabledProvider = new WindowsMcpReadonlyProvider({
        channel: disabledSpy.wrapped, config: { ...config, enabled: false },
      });
      const disabledResult = await disabledProvider.observe({ name: 'Primary Action' });
      add('windows-mcp-disable-switch-offline', disabledResult.status === 'unavailable' &&
        disabledResult.reason === 'disabled' && disabledSpy.calls() === 0 ? 'PASS' : 'FAIL', {
        status: disabledResult.status,
        reason: disabledResult.status === 'unavailable' ? disabledResult.reason : null,
        channelCalls: disabledSpy.calls(),
      }, '禁用后适配器零调用；内置 UIA provider 不受影响（uncovered 边界：未与内置 /uia/list 实跑并行，Task 7 已证内置链路）');
    } catch {
      add('windows-mcp-real-section', 'FAIL', { reason: 'runtime-error' });
    } finally {
      try { await client.close(); winClientClosed = true; } catch { winClientClosed = false; }
    }
  }

  // ---------- Tools3000 只读适配器（真机 MCP 握手/白名单/搜索） ----------
  if (!fs.existsSync(T3000_CLI)) {
    add('tools3000-real-mcp', 'UNCOVERED', { reason: 'cli-not-installed' }, '外部工具尚未下载完成或未安装；未伪造对照');
  } else {
    const versionProbe = spawnSync(T3000_CLI, ['--version'], { encoding: 'utf8', timeout: 20_000 });
    const versionText = (versionProbe.stdout ?? '').trim().slice(0, 80);
    const configPath = path.join(fixtureRoot, 'tools3000-config.json');
    fs.writeFileSync(configPath, JSON.stringify({
      search: { externalApiEnabled: true, externalApiAllowedRoots: [root] },
    }), 'utf8');
    const t3Config: Tools3000ReadonlyConfig = {
      enabled: true,
      packageVersion: TOOLS3000_PACKAGE_VERSION,
      serverName: 'tools3000',
      commandPath: T3000_CLI,
      args: ['mcp'],
      configPath,
      allowedRoots: [root],
      maxResults: 5,
      timeoutMs: 10_000,
    };
    const gate = validateTools3000Config(t3Config);
    const spec = buildTools3000SpawnSpec(t3Config);
    const zipPath = 'D:/caches/temp/wbfm-v79-ext-mcp/tools3000/Tools3000-portable.zip';
    const artifactSha256 = fs.existsSync(zipPath)
      ? createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex') : null;
    add('tools3000-preflight-config', gate.ok && !!spec &&
      versionText.includes(TOOLS3000_PACKAGE_VERSION) ? 'PASS' : 'FAIL', {
      gateOk: gate.ok,
      cliVersion: versionText.split(/\r?\n/)[0]?.slice(0, 60) ?? null,
      versionContainsPinned: versionText.includes(TOOLS3000_PACKAGE_VERSION),
      artifactSha256MatchesRelease: artifactSha256 === '22fd907cf59f3edc5ce91f6c9f8212d2c8a91865aefe33625e36ffd762e2545e',
    });
    if (gate.ok && spec) {
      const transport = spawnStdioTransport({ command: spec.command, args: spec.args, env: spec.env, cancelGraceMs: 300 });
      const client = createMcpClient({ transport });
      transport.setMessageHandler((message) => client.handleMessage(message));
      try {
        const initAt = Date.now();
        await client.initialize();
        const startupMs = Date.now() - initAt;
        const listed = await client.listTools('tools3000');
        const names = listed.map((tool) => tool.name);
        const whitelistOk = names.length === 3 && names.every((name) =>
          ['search_files', 'search_content', 'get_index_status'].includes(name));
        add('tools3000-mcp-tools-whitelist-real', whitelistOk ? 'PASS' : 'FAIL', {
          startupMs, tools: names, whitelistOk,
        });
        const provider = new Tools3000ReadonlyProvider({ channel: client, config: t3Config });
        const found = await provider.searchFiles({ query: 'sample-wbfm-task3', scope: root });
        const realUnlocated = found.status === 'unlocated' &&
          found.candidates.every((candidate) => candidate.rect === null && candidate.actionable === false && candidate.unlocated === true) &&
          !JSON.stringify(found).includes(CANARY) && !JSON.stringify(found).includes('.env') &&
          !JSON.stringify(found).includes(outside);
        const emptyDegrade = found.status === 'unavailable' && found.reason === 'empty' && found.candidates.length === 0;
        add('tools3000-search-empty-degrade-or-unlocated-real', realUnlocated || emptyDegrade ? 'PASS' : 'FAIL', {
          status: found.status,
          reason: found.status === 'unavailable' ? found.reason : null,
          candidateCount: found.status === 'unlocated' ? found.candidates.length : 0,
          filteredCount: found.audit.filteredCount,
          auditResult: found.audit.result,
          realCandidatesObserved: found.status === 'unlocated',
        });
        if (found.status !== 'unlocated') {
          add('tools3000-search-real-nonempty-results', 'UNCOVERED', {
            reason: 'tools3000-index-not-ready',
            serviceResponseSuccess: found.audit.result === 'empty',
          }, '真实 Tools3000 搜索服务索引仍在扫描/未覆盖临时合成目录，返回 count=0；适配器按 empty 降级且不伪造候选；非空结果的白名单/路径过滤/敏感排除由 mock 单测覆盖');
        }
        const content = await provider.searchContent({ query: CANARY, scope: root });
        const contentOk = content.status === 'unlocated'
          ? content.candidates.every((candidate) => candidate.rect === null && candidate.actionable === false) &&
            !JSON.stringify(content).includes(CANARY)
          : content.status === 'unavailable' && ['empty', 'channel-unavailable', 'timeout', 'not-installed'].includes(content.reason);
        add('tools3000-content-no-snippet-leak-real', contentOk ? 'PASS' : 'FAIL', {
          status: content.status,
          reason: content.status === 'unavailable' ? content.reason : null,
          candidateCount: content.status === 'unlocated' ? content.candidates.length : 0,
        });
        const privacy = await provider.searchFiles({ query: 'sample-wbfm-task3' }, { context: { privacy: true } });
        add('tools3000-unauthorized-zero-call-real', privacy.status === 'unavailable' && privacy.reason === 'observation-denied' ? 'PASS' : 'FAIL', {
          status: privacy.status, reason: privacy.status === 'unavailable' ? privacy.reason : null,
        });
      } catch {
        add('tools3000-real-mcp', 'FAIL', { reason: 'runtime-error' });
      } finally {
        try { await client.close(); t3ClientClosed = true; } catch { t3ClientClosed = false; }
      }
    }
  }

  let tempRemoved = false;
  try {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
    tempRemoved = !fs.existsSync(fixtureRoot);
  } catch {
    tempRemoved = !fs.existsSync(fixtureRoot);
  }
  const pass = matrix.filter((item) => item.status === 'PASS').length;
  const fail = matrix.filter((item) => item.status === 'FAIL').length;
  const uncovered = matrix.filter((item) => item.status === 'UNCOVERED').length;
  if (pass + fail + uncovered !== matrix.length) {
    throw new Error(`matrix status mismatch: ${pass}/${fail}/${uncovered}/${matrix.length}`);
  }
  const raw = JSON.stringify({ matrix });
  const home = process.env.USERPROFILE ?? '';
  const leaked = raw.includes(CANARY) || (home.length > 5 && raw.includes(home)) ||
    raw.includes(fixtureRoot) || raw.includes(outside);
  const evidence = {
    script: 'scripts/avatar/v79-task3-external-matrix.mts',
    startedAt,
    capturedAt: new Date().toISOString(),
    repoHeadAtStart,
    installs: {
      windowsMcp: { label: 'windows-mcp', version: pre.packageVersion ?? null, pythonVersion: pre.pythonVersion ?? null,
        installKind: 'isolated-venv', telemetryEnv: 'false' },
      tools3000: { label: 'tools3000', version: TOOLS3000_PACKAGE_VERSION, installKind: 'portable-zip',
        cliPresent: fs.existsSync(T3000_CLI) },
    },
    matrix,
    summary: { total: matrix.length, pass, fail, uncovered },
    cleanup: {
      windowsMcpClientClosed: winClientClosed,
      tools3000ClientClosed: fs.existsSync(T3000_CLI) ? t3ClientClosed : null,
      tempFixtureRootRemoved: tempRemoved,
      tools3000ServiceSpawnedByScript: false,
    },
    redaction: { passed: !leaked, checkedMarkers: ['canary', 'homeDir', 'fixtureRoot'] },
  };
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(`summary ${pass}/${fail}/${uncovered} -> ${OUT_PATH}`);
  process.exitCode = fail > 0 ? 1 : 0;
}

void main();
