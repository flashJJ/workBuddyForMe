import { describe, expect, it, vi } from 'vitest';
import {
  buildWindowsMcpReadonlySpawnSpec,
  validateWindowsMcpReadonlyConfig,
  WindowsMcpReadonlyProvider,
  WINDOWS_MCP_READONLY_PACKAGE_VERSION,
  type WindowsMcpReadonlyConfig,
} from '../windows-mcp-readonly';
import {
  parseWindowsMcpSnapshot,
  windowsMcpElementsToCandidates,
} from '../windows-mcp-snapshot';
import type { ExternalMcpChannel } from '../types';
import { WindowUiaObservationProvider } from '../../observation-provider';

const BASE_CONFIG: WindowsMcpReadonlyConfig = {
  enabled: true,
  pythonPath: 'D:/caches/temp/wbfm-v79-ext-mcp/winmcp-venv/Scripts/python.exe',
  pythonVersion: '3.13.16',
  packageVersion: WINDOWS_MCP_READONLY_PACKAGE_VERSION,
  telemetryDisabled: true,
  allowlist: ['DisplayInventory', 'Snapshot'],
  timeoutMs: 3000,
};

const SNAPSHOT = `
    Cursor Position: (10, 20)
    Visible Displays: 0:\\\\.\\DISPLAY1 (0,0,1920,1080) primary

    Focused Window:
    Name     Depth  Status   Width  Height  Handle
    ------   -----  -------  -----  ------  ------
    Synthetic Fixture  0  Normal  800  600  1001

    UI Tree:
    desktop
    ├── window "Synthetic Fixture"
    │   ├── (120, 240) 按钮 "Primary Action"  [action: click]
    │   ├── (300, 400) 文本 "Body Secret"  [value:"hidden"]
    │   └── (500, 520) window "Child"
    ├── window "Other Window"
    │   └── (10, 20) button "Cancel"  [action: click]
`;

function channel(overrides: Partial<ExternalMcpChannel> = {}): ExternalMcpChannel {
  return {
    listTools: vi.fn(async () => [{ name: 'DisplayInventory' }, { name: 'Snapshot' }]),
    callTool: vi.fn(async () => ({ ok: true, isError: false, output: SNAPSHOT })),
    ...overrides,
  };
}

describe('v7.9 Task 3: Windows-MCP 只读适配器', () => {
  it('配置校验：默认 disabled、固定版本、Python>=3.13、遥测必须关闭、白名单限制', () => {
    expect(validateWindowsMcpReadonlyConfig({})).toEqual({ ok: false, reason: 'disabled' });
    expect(validateWindowsMcpReadonlyConfig({ ...BASE_CONFIG, packageVersion: 'latest' }))
      .toEqual({ ok: false, reason: 'version-unpinned' });
    expect(validateWindowsMcpReadonlyConfig({ ...BASE_CONFIG, telemetryDisabled: false }))
      .toEqual({ ok: false, reason: 'telemetry-not-disabled' });
    expect(validateWindowsMcpReadonlyConfig({ ...BASE_CONFIG, pythonVersion: '3.12.10' }))
      .toEqual({ ok: false, reason: 'python-too-old' });
    expect(validateWindowsMcpReadonlyConfig({ ...BASE_CONFIG, allowlist: ['Snapshot', 'Click'] }))
      .toEqual({ ok: false, reason: 'tools-invalid' });
    expect(validateWindowsMcpReadonlyConfig({ ...BASE_CONFIG, allowlist: [] }))
      .toEqual({ ok: false, reason: 'tools-invalid' });
    expect(validateWindowsMcpReadonlyConfig(BASE_CONFIG)).toMatchObject({ ok: true });

    const spec = buildWindowsMcpReadonlySpawnSpec(BASE_CONFIG);
    expect(spec).toMatchObject({
      command: BASE_CONFIG.pythonPath,
      args: ['-m', 'windows_mcp', 'serve', '--tools', 'DisplayInventory,Snapshot'],
      env: { ANONYMIZED_TELEMETRY: 'false', WINDOWS_MCP_WATCHDOG: 'off', WINDOWS_MCP_DISABLE_FLASH: '1' },
    });
    expect(buildWindowsMcpReadonlySpawnSpec({ ...BASE_CONFIG, enabled: false })).toBeNull();
  });

  it('Snapshot 解析：保留中心点与 provider 引用摘要，不伪造矩形，不输出原始标题/值', () => {
    const parsed = parseWindowsMcpSnapshot(SNAPSHOT);
    expect(parsed).not.toBeNull();
    expect(parsed!.windows.map((win) => win.title)).toEqual(['Synthetic Fixture', 'Other Window']);
    expect(parsed!.windows[0]!.elements).toHaveLength(3);
    expect(parsed!.windows[0]!.elements[0]).toMatchObject({
      role: '按钮', name: 'Primary Action', center: { x: 120, y: 240 }, action: 'click',
    });
    expect(parsed!.windows[1]!.elements[0]).toMatchObject({ role: 'button', name: 'Cancel' });
    const { candidates, total } = windowsMcpElementsToCandidates(parsed!.windows[0]!.elements);
    expect(total).toBe(3);
    expect(candidates[0]).toMatchObject({
      provider: 'external:windows-mcp',
      kind: 'button',
      label: 'Primary Action',
      center: { x: 120, y: 240, space: 'physicalGlobal' },
      rect: null,
      actionable: false,
      verificationState: 'unverified',
    });
    expect(candidates[1]!.kind).toBe('text');
    expect(candidates[0]!.rawRef).toMatch(/^snapshot:\d+:[a-f0-9]{16}$/);
    expect(candidates[0]!.windowTitleDigest).toMatch(/^sha256:[a-f0-9]{16}$/);
    expect(JSON.stringify(candidates)).not.toContain('Synthetic Fixture');
    expect(JSON.stringify(candidates)).not.toContain('hidden');
  });

  it('未启用/未授权/额外工具/缺失/超时/取消均 fail-closed 且不调用写或未知工具', async () => {
    const disabledChannel = channel();
    const disabled = new WindowsMcpReadonlyProvider({
      channel: disabledChannel, config: { ...BASE_CONFIG, enabled: false },
    });
    expect(await disabled.observe({ name: 'Primary Action' }))
      .toMatchObject({ status: 'unavailable', reason: 'disabled' });
    expect(disabledChannel.listTools).not.toHaveBeenCalled();
    expect(disabledChannel.callTool).not.toHaveBeenCalled();

    const privacyChannel = channel();
    const provider = new WindowsMcpReadonlyProvider({ channel: privacyChannel, config: BASE_CONFIG });
    expect(await provider.observe({ name: 'Primary Action' }, { context: { privacy: true } }))
      .toMatchObject({ status: 'unavailable', reason: 'observation-denied' });
    expect(privacyChannel.listTools).not.toHaveBeenCalled();
    expect(privacyChannel.callTool).not.toHaveBeenCalled();

    const extraChannel = channel({
      listTools: vi.fn(async () => [{ name: 'Snapshot' }, { name: 'Click' }]),
    });
    const extra = new WindowsMcpReadonlyProvider({ channel: extraChannel, config: BASE_CONFIG });
    expect(await extra.observe({})).toMatchObject({ status: 'unavailable', reason: 'whitelist-violation' });
    expect(extra.recentConfigState().disabledReason).toBe('whitelist-violation');
    expect(extraChannel.callTool).not.toHaveBeenCalled();

    const missingChannel = channel({
      listTools: vi.fn(async () => { throw new Error('spawn ENOENT'); }),
    });
    expect(await new WindowsMcpReadonlyProvider({ channel: missingChannel, config: BASE_CONFIG }).observe({}))
      .toMatchObject({ status: 'unavailable', reason: 'not-installed' });

    const cancelledChannel = channel({
      callTool: vi.fn(async () => ({ ok: false, isError: true, status: 'cancelled' as const, output: 'cancelled' })),
    });
    expect(await new WindowsMcpReadonlyProvider({ channel: cancelledChannel, config: BASE_CONFIG }).observe({}))
      .toMatchObject({ status: 'unavailable', reason: 'cancelled' });

    const timeoutChannel = channel({
      callTool: vi.fn(async () => { throw new Error('request timeout'); }),
    });
    expect(await new WindowsMcpReadonlyProvider({ channel: timeoutChannel, config: BASE_CONFIG }).observe({}))
      .toMatchObject({ status: 'unavailable', reason: 'timeout' });
  });

  it('过滤与多义/截断：唯一匹配、歧义确认、审计不含原始标题/名称；内置 UIA 不受外部禁用影响', async () => {
    const okChannel = channel();
    const provider = new WindowsMcpReadonlyProvider({ channel: okChannel, config: BASE_CONFIG });
    const unique = await provider.observe({ windowTitleContains: 'Synthetic', name: 'Primary' });
    expect(unique).toMatchObject({ status: 'unique', provider: 'external:windows-mcp' });
    if (unique.status === 'unique') {
      expect(unique.candidate.label).toBe('Primary Action');
      expect(unique.candidate.rect).toBeNull();
      expect(unique.candidate.actionable).toBe(false);
    }
    expect(okChannel.callTool).toHaveBeenCalledWith(
      'Snapshot',
      expect.objectContaining({ use_vision: false, use_ui_tree: true, use_annotation: false }),
      3000,
      expect.objectContaining({ sideEffecting: false }),
    );
    expect(JSON.stringify(unique.audit)).not.toContain('Synthetic');
    expect(JSON.stringify(unique.audit)).not.toContain('Primary');

    const ambiguous = await provider.observe({ windowTitleContains: 'Synthetic' });
    expect(ambiguous).toMatchObject({ status: 'needs_confirmation', reason: 'ambiguous-name' });
    if (ambiguous.status === 'needs_confirmation') expect(ambiguous.candidates).toHaveLength(3);

    const truncatedChannel = channel({
      callTool: vi.fn(async () => ({
        ok: true, isError: false,
        output: `${SNAPSHOT}\n... [truncated: reached the 500-element capture limit]`,
      })),
    });
    const truncated = await new WindowsMcpReadonlyProvider({ channel: truncatedChannel, config: BASE_CONFIG })
      .observe({ windowTitleContains: 'Synthetic', name: 'Primary' });
    expect(truncated).toMatchObject({ status: 'needs_confirmation', reason: 'result-truncated' });

    // 内置 UIA provider 不依赖外部 provider，外部 disabled 时仍可独立工作
    const builtin = new WindowUiaObservationProvider({
      channel: {
        windowList: vi.fn(async () => ({
          windows: [{
            handle: '1234', title: 'Notepad', processName: 'notepad', processId: 42,
            rect: { x: 0, y: 0, width: 800, height: 600 }, isForeground: true,
            spatialRect: {
              space: 'dipGlobal' as const, x: 0, y: 0, width: 800, height: 600,
              displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: 1000,
            },
          }],
        })),
        uiaList: vi.fn(),
      },
      now: () => 1000,
    });
    expect(await builtin.observe({ kind: 'window', titleQuery: 'Notepad' }))
      .toMatchObject({ status: 'unique' });
  });
});
