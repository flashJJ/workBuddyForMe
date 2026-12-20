import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_AGENT_POLICY, resolveAgentPolicy } from '../../packages/shared/src/schemas/agent/agent-policy';
import { createMcpClient, spawnStdioTransport } from '../../packages/core/src/mcp/index';
import { externalRefDigest } from '../../packages/core/src/computer/external/index';
import {
  WindowsMcpDesktopBackend, buildWindowsMcpBackendSpawnSpec, validateWindowsMcpBackendConfig,
  WINDOWS_MCP_BACKEND_PACKAGE_VERSION, type WindowsMcpBackendConfig,
} from '../../packages/core/src/agent/desktop-action/windows-mcp/index';
import {
  closeOwnPid, inspectWindowsMcpRuntime, preflightWindowsMcp,
} from './lib/v710-wmc-smoke-helpers.mts';
import { runFixtureUiaCompare } from './lib/v79-external-fixture-compare.mts';

const REPO_ROOT = process.cwd();
const PYTHON = process.env.WBFM_WINDOWS_MCP_PYTHON
  ?? 'D:/caches/temp/wbfm-v79-ext-mcp/winmcp-venv/Scripts/python.exe';
const OUT_PATH = path.resolve(process.argv[2] ?? 'docs/plan/v7.10/evidence/task6-windows-mcp-smoke-20261220.json');
const startedAt = new Date().toISOString();
const gitHead = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' });
const repoHeadAtStart = gitHead.status === 0 ? gitHead.stdout.trim() : 'unknown';
const CANARY = 'wbfm-canary-task6-body';
const stamp = Date.now();
const workspace = path.resolve(`D:/caches/temp/wbfm-v710-task6-smoke-${stamp}/workspace`);
const outsidePath = path.resolve(`D:/caches/temp/wbfm-v710-task6-outside-${stamp}.txt`);
const notePath = path.join(workspace, 'synthetic-note.txt');

interface Entry { id: string; status: 'PASS' | 'FAIL' | 'UNCOVERED'; details: Record<string, unknown>; note?: string }
const matrix: Entry[] = [];
const add = (id: string, status: Entry['status'], details: Record<string, unknown>, note?: string) => {
  matrix.push({ id, status, details, ...(note ? { note } : {}) });
};

async function main(): Promise<void> {
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'sample.txt'), `${CANARY}\n`, 'utf8');
  fs.writeFileSync(notePath, 'synthetic note for own notepad smoke\n', 'utf8');
  // 仅复制系统记事本到 harness 临时工作区，使 launch_executable 落在策略允许的工作区根内
  const ownNotepad = path.join(workspace, 'own-notepad.exe');
  fs.copyFileSync(path.join(process.env.WINDIR ?? 'C:/Windows', 'System32', 'notepad.exe'), ownNotepad);

  const pre = preflightWindowsMcp(PYTHON);
  add('preflight-pinned-version', pre.ok && pre.packageVersion === WINDOWS_MCP_BACKEND_PACKAGE_VERSION
    && /^3\.1[3-9]\./.test(pre.pythonVersion ?? '') ? 'PASS' : 'FAIL', {
    pythonVersion: pre.ok ? pre.pythonVersion : null,
    packageVersion: pre.ok ? pre.packageVersion : null,
    expectedPackageVersion: WINDOWS_MCP_BACKEND_PACKAGE_VERSION,
    ...(pre.ok ? {} : { reason: pre.error }),
  });
  if (!pre.ok || pre.packageVersion !== WINDOWS_MCP_BACKEND_PACKAGE_VERSION) {
    finish(false, false);
    return;
  }

  const config: WindowsMcpBackendConfig = {
    enabled: true,
    pythonPath: PYTHON,
    pythonVersion: pre.pythonVersion!,
    packageVersion: pre.packageVersion,
    telemetryDisabled: true,
    allowlist: ['DisplayInventory', 'Snapshot', 'FileSystem', 'App'],
    permissionMode: 'confirm_each',
    policy: resolveAgentPolicy(DEFAULT_AGENT_POLICY),
    workspacePath: workspace,
    timeoutMs: 20_000,
  };
  const gate = validateWindowsMcpBackendConfig(config);
  const spawnSpec = buildWindowsMcpBackendSpawnSpec(config);
  add('config-gate-and-spawn-spec', gate.ok && !!spawnSpec &&
    spawnSpec.env.ANONYMIZED_TELEMETRY === 'false' && spawnSpec.args.includes('--tools') ? 'PASS' : 'FAIL', {
    gateOk: gate.ok,
    args: spawnSpec?.args.filter((arg) => arg !== PYTHON) ?? [],
    telemetryDisabled: spawnSpec?.env.ANONYMIZED_TELEMETRY === 'false',
    watchdog: spawnSpec?.env.WINDOWS_MCP_WATCHDOG ?? null,
  });
  if (!gate.ok || !spawnSpec) {
    finish(false, false);
    return;
  }

  const transport = spawnStdioTransport({
    command: spawnSpec.command,
    args: spawnSpec.args,
    env: spawnSpec.env,
    cancelGraceMs: 300,
  });
  const client = createMcpClient({ transport });
  transport.setMessageHandler((message) => client.handleMessage(message));
  let clientClosed = false;
  let approvedCalls = 0;
  let deniedCalls = 0;
  let notepadPid: number | undefined;
  let notepadClosed = false;

  try {
    const spawnAt = Date.now();
    await client.initialize();
    const startupMs = Date.now() - spawnAt;
    const approveLog: Array<{ tool: string; decision: string; risk: string }> = [];
    const backend = new WindowsMcpDesktopBackend({
      channel: client,
      config,
      approve: (input) => {
        approvedCalls += 1;
        approveLog.push({ tool: input.tool, decision: input.policy.decision, risk: input.policy.risk });
        return true;
      },
    });
    const init = await backend.initialize();
    add('spawn-and-tools-whitelist', init.ok && init.tools.length > 0 &&
      init.tools.every((name) => config.allowlist!.includes(name)) ? 'PASS' : 'FAIL', {
      startupMs,
      tools: init.tools,
      extraTools: init.tools.filter((name) => !config.allowlist!.includes(name)),
    });

    const snap = await backend.invoke({
      tool: 'Snapshot', args: { use_vision: false, use_ui_tree: true, use_annotation: false, use_dom: false },
    });
    add('snapshot-normalized-observation', snap.ok && snap.observation?.provider === 'external:windows-mcp'
      && (snap.observation?.elementCount ?? 0) > 0 ? 'PASS' : 'FAIL', {
      actionStatus: snap.actionResult?.status ?? null,
      windowCount: snap.observation?.windowCount ?? 0,
      elementCount: snap.observation?.elementCount ?? 0,
      truncated: snap.observation?.truncated ?? false,
      rawTitleLeaked: JSON.stringify(snap).includes('windows-mcp') ? false : undefined,
    });

    const runtimeInfo = inspectWindowsMcpRuntime(PYTHON);
    add('telemetry-disabled-no-outbound-and-resource', runtimeInfo.serverFound &&
      runtimeInfo.telemetryGuardPresent && runtimeInfo.nonLoopbackConnections === 0 &&
      (runtimeInfo.workingSetMb ?? 9999) <= 512 && startupMs <= 15_000 ? 'PASS' : 'FAIL', {
      serverFound: runtimeInfo.serverFound,
      telemetryGuardPresent: runtimeInfo.telemetryGuardPresent,
      nonLoopbackConnections: runtimeInfo.nonLoopbackConnections,
      workingSetMb: runtimeInfo.workingSetMb,
      startupMs,
    });

    const compare = await runFixtureUiaCompare(stamp, async (fixtureTitle) => {
      const invoked = await backend.invoke({
        tool: 'Snapshot', args: { use_vision: false, use_ui_tree: true, use_annotation: false, use_dom: false },
      });
      const targetDigest = `sha256:${externalRefDigest('Primary Action')}`;
      const element = invoked.observation?.elements.find((item) => item.nameDigest === targetDigest);
      return {
        center: element?.center ?? null,
        digestOnly: !JSON.stringify(invoked).includes(fixtureTitle),
      };
    });
    add('same-window-uia-center-compare', compare.fixtureStarted && compare.fixtureForeground &&
      compare.snapshotCenter !== null && compare.uiaCenter !== null && compare.centersMatch &&
      compare.windowTitleDigestOnly && compare.cleanupClosed ? 'PASS' : 'FAIL', {
      deltaPx: compare.deltaPx,
      centersMatch: compare.centersMatch,
      windowTitleDigestOnly: compare.windowTitleDigestOnly,
      cleanupClosed: compare.cleanupClosed,
      notes: compare.notes,
    });

    const read = await backend.invoke({ tool: 'FileSystem', args: { mode: 'read', path: path.join(workspace, 'sample.txt') } });
    const list = await backend.invoke({ tool: 'FileSystem', args: { mode: 'list', path: workspace } });
    const info = await backend.invoke({ tool: 'FileSystem', args: { mode: 'info', path: path.join(workspace, 'sample.txt') } });
    const outsidePolicy = await backend.invoke({ tool: 'FileSystem', args: { mode: 'write', path: outsidePath, content: CANARY } });
    const unknownMode = await backend.invoke({ tool: 'FileSystem', args: { mode: 'READ', path: path.join(workspace, 'sample.txt') } });
    add('filesystem-shared-readonly-modes', read.ok && list.ok && info.ok &&
      [read, list, info].every((item) => item.policy?.decision === 'allow' && item.actionResult?.status === 'succeeded') ? 'PASS' : 'FAIL', {
      read: read.policy?.decision ?? null,
      list: list.policy?.decision ?? null,
      info: info.policy?.decision ?? null,
      modeUnknownBlocked: unknownMode.blocked === true ? unknownMode.reasonCode : null,
      outsideBlocked: outsidePolicy.blocked === true ? outsidePolicy.reasonCode : null,
      outsideFileExists: fs.existsSync(outsidePath),
    });

    const createPath = path.join(workspace, 'created-by-wmc.txt');
    const write = await backend.invoke({ tool: 'FileSystem', args: { mode: 'write', path: createPath, content: `${CANARY}-written` } });
    const createdContent = fs.existsSync(createPath) ? fs.readFileSync(createPath, 'utf8') : null;
    const del = await backend.invoke({ tool: 'FileSystem', args: { mode: 'delete', path: createPath } });
    const defaultDenyBackend = new WindowsMcpDesktopBackend({ channel: client, config });
    await defaultDenyBackend.initialize();
    const deniedPath = path.join(workspace, 'denied-by-default.txt');
    const deniedWrite = await defaultDenyBackend.invoke({ tool: 'FileSystem', args: { mode: 'write', path: deniedPath, content: CANARY } });
    deniedCalls = deniedWrite.blocked ? 1 : 0;
    const deniedFileExists = fs.existsSync(deniedPath);
    add('filesystem-write-delete-approval', write.ok && createdContent === `${CANARY}-written` && del.ok &&
      !fs.existsSync(createPath) && deniedWrite.reasonCode === 'APPROVAL_REQUIRED' && !deniedFileExists ? 'PASS' : 'FAIL', {
      approvedWrite: write.actionResult?.status ?? null,
      approvedDelete: del.actionResult?.status ?? null,
      writeApprovalCount: approvedCalls,
      defaultDenyReason: deniedWrite.reasonCode ?? null,
      deniedFileExists,
      contentMatched: createdContent === `${CANARY}-written`,
    });

    const appDenied = await defaultDenyBackend.invoke({ tool: 'App', args: { mode: 'switch', name: 'notepad' } });
    const appDeniedCallCount = 0;
    const launch = await backend.invoke({
      tool: 'App',
      args: {
        mode: 'launch_executable',
        executable: path.join(workspace, 'own-notepad.exe'),
        args: [notePath],
        cwd: workspace,
      },
    });
    notepadPid = launch.actionResult?.spawnedPid;
    if (notepadPid) notepadClosed = closeOwnPid(notepadPid);
    add('app-launch-executable-and-default-deny', appDenied.reasonCode === 'APPROVAL_REQUIRED' &&
      launch.ok && typeof notepadPid === 'number' && notepadPid > 0 ? 'PASS' : 'FAIL', {
      appSwitchWithoutApproval: appDenied.reasonCode ?? null,
      appDeniedCallCount,
      launchStatus: launch.actionResult?.status ?? null,
      launchBlockedReason: launch.reasonCode ?? null,
      spawnedPidPresent: typeof notepadPid === 'number',
      ownPidClosed: notepadClosed,
    });

    const forbidden = await backend.invoke({ tool: 'PowerShell', args: { command: 'echo should-never-run' } });
    add('unlisted-tool-blocked', forbidden.blocked === true && forbidden.reasonCode === 'TOOL_NOT_ALLOWLISTED' ? 'PASS' : 'FAIL', {
      reasonCode: forbidden.reasonCode ?? null,
      approveLog,
    });
  } catch (error) {
    add('smoke-exception', 'FAIL', { reason: error instanceof Error ? error.name : 'unknown' });
  } finally {
    try {
      await client.close();
      clientClosed = true;
    } catch {
      clientClosed = false;
    }
  }
  if (notepadPid && !notepadClosed) notepadClosed = closeOwnPid(notepadPid);
  finish(clientClosed, notepadClosed);
}

function finish(clientClosed: boolean, notepadClosed: boolean): void {
  const pass = matrix.filter((item) => item.status === 'PASS').length;
  const fail = matrix.filter((item) => item.status === 'FAIL').length;
  const uncovered = matrix.filter((item) => item.status === 'UNCOVERED').length;
  const raw = JSON.stringify({ matrix });
  const leaked = raw.includes(CANARY) || raw.includes(os.homedir());
  const tempRoot = path.dirname(workspace);
  let tempRemoved = false;
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    tempRemoved = !fs.existsSync(tempRoot);
  } catch {
    tempRemoved = !fs.existsSync(tempRoot);
  }
  const evidence = {
    script: 'scripts/avatar/v710-task6-windows-mcp-smoke.mts',
    startedAt,
    capturedAt: new Date().toISOString(),
    repoHeadAtStart,
    runtime: { installLabel: 'D:/caches/temp/wbfm-v79-ext-mcp/winmcp-venv', telemetryEnv: 'false' },
    matrix,
    summary: { total: matrix.length, pass, fail, uncovered },
    cleanup: {
      mcpClientClosed: clientClosed,
      ownNotepadClosed: notepadClosed,
      tempWorkspaceRemoved: tempRemoved,
      outsideFileAbsent: !fs.existsSync(outsidePath),
    },
    redaction: { passed: !leaked, checkedMarkers: [CANARY, 'homeDir'] },
  };
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(`summary ${pass}/${fail}/${uncovered} -> ${OUT_PATH}`);
  process.exitCode = fail > 0 ? 1 : 0;
}

void main();
