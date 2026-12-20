import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTools3000SpawnSpec,
  parseTools3000SearchOutput,
  validateTools3000Config,
  TOOLS3000_PACKAGE_VERSION,
  TOOLS3000_SERVER_NAME,
  type Tools3000ReadonlyConfig,
} from '../tools3000-config';
import { Tools3000ReadonlyProvider } from '../tools3000';
import type { ExternalMcpChannel } from '../types';

const ROOT = path.resolve('D:/caches/temp/wbfm-tools3000-fixture');
const OTHER = path.resolve('D:/caches/temp/wbfm-tools3000-other');
const CONFIG: Tools3000ReadonlyConfig = {
  enabled: true,
  packageVersion: TOOLS3000_PACKAGE_VERSION,
  serverName: TOOLS3000_SERVER_NAME,
  commandPath: 'D:/caches/temp/wbfm-v79-ext-mcp/tools3000/tools3000-cli.exe',
  allowedRoots: [ROOT],
  maxResults: 2,
  timeoutMs: 2000,
};

const SEARCH_OUTPUT = JSON.stringify({
  results: [
    { path: path.join(ROOT, 'sample-alpha.txt'), name: 'sample-alpha.txt' },
    { path: path.join(ROOT, 'docs', 'sample-beta.md'), name: 'sample-beta.md' },
    { path: path.join(ROOT, 'sample-gamma.txt') },
    { path: path.join(ROOT, '.env') },
    { path: path.join(ROOT, '.ssh', 'id_rsa') },
    { path: path.join(OTHER, 'outside.txt') },
  ],
});

function channel(overrides: Partial<ExternalMcpChannel> = {}): ExternalMcpChannel {
  return {
    listTools: vi.fn(async () => [
      { name: 'search_files' }, { name: 'search_content' }, { name: 'get_index_status' },
    ]),
    callTool: vi.fn(async () => ({ ok: true, isError: false, output: SEARCH_OUTPUT })),
    ...overrides,
  };
}

describe('v7.9 Task 3: Tools3000 只读搜索适配器', () => {
  it('配置校验：默认 disabled、固定 server/版本、allowedRoots 与结果上限', () => {
    expect(validateTools3000Config({})).toEqual({ ok: false, reason: 'disabled' });
    expect(validateTools3000Config({ ...CONFIG, packageVersion: '1.4.4' }))
      .toEqual({ ok: false, reason: 'version-unpinned' });
    expect(validateTools3000Config({ ...CONFIG, serverName: 'other' }))
      .toEqual({ ok: false, reason: 'server-invalid' });
    expect(validateTools3000Config({ ...CONFIG, allowedRoots: [] }))
      .toEqual({ ok: false, reason: 'roots-invalid' });
    expect(validateTools3000Config({ ...CONFIG, maxResults: 51 }))
      .toEqual({ ok: false, reason: 'limit-invalid' });
    expect(validateTools3000Config(CONFIG)).toMatchObject({ ok: true });
    const spec = buildTools3000SpawnSpec({ ...CONFIG, configPath: 'D:/caches/temp/config.json' });
    expect(spec).toEqual({
      command: CONFIG.commandPath,
      args: ['mcp'],
      env: { TOOLS3000_CONFIG_PATH: 'D:/caches/temp/config.json' },
    });
    expect(parseTools3000SearchOutput('not-json')).toBeNull();
    expect(parseTools3000SearchOutput(JSON.stringify({ items: ['a.txt'] })))
      .toEqual({ entries: [{ path: 'a.txt' }] });
  });

  it('搜索结果恒为 unlocated：过滤 root 外与敏感路径、限制数量、不含绝对根路径/坐标', async () => {
    const ch = channel();
    const provider = new Tools3000ReadonlyProvider({ channel: ch, config: CONFIG });
    const result = await provider.searchFiles({ query: 'sample' });
    expect(result).toMatchObject({ provider: 'tools3000', status: 'unlocated' });
    if (result.status !== 'unlocated') throw new Error('expected unlocated');
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates.map((candidate) => candidate.label))
      .toEqual(['sample-alpha.txt', 'docs/sample-beta.md']);
    for (const candidate of result.candidates) {
      expect(candidate).toMatchObject({
        provider: 'tools3000',
        kind: 'file',
        rect: null,
        verificationState: 'unlocated',
        actionable: false,
        unlocated: true,
      });
      expect(candidate.rawRef).toMatch(/^tools3000:[a-f0-9]{16}$/);
    }
    expect(result.audit).toMatchObject({
      provider: 'tools3000', result: 'success', candidateCount: 2, filteredCount: 4,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(ROOT);
    expect(serialized).not.toContain('id_rsa');
    expect(serialized).not.toContain('.env');
    expect(serialized).not.toContain('approachAnchor');
    expect(ch.callTool).toHaveBeenCalledWith(
      'search_files',
      { query: 'sample', limit: 2 },
      2000,
      expect.objectContaining({ sideEffecting: false }),
    );
    expect(ch.callTool).toHaveBeenCalledTimes(1);
  });

  it('额外工具/写工具白名单拒绝；空结果/畸形/超时/未安装/未授权均降级且零越权调用', async () => {
    const extraChannel = channel({
      listTools: vi.fn(async () => [
        { name: 'search_files' }, { name: 'search_content' }, { name: 'read_file' },
      ]),
    });
    const extra = new Tools3000ReadonlyProvider({ channel: extraChannel, config: CONFIG });
    expect(await extra.searchFiles({ query: 'sample' }))
      .toMatchObject({ status: 'unavailable', reason: 'whitelist-violation' });
    expect(extraChannel.callTool).not.toHaveBeenCalled();

    const emptyChannel = channel({
      callTool: vi.fn(async () => ({ ok: true, isError: false, output: JSON.stringify({ results: [] }) })),
    });
    expect(await new Tools3000ReadonlyProvider({ channel: emptyChannel, config: CONFIG })
      .searchFiles({ query: 'sample' })).toMatchObject({ status: 'unavailable', reason: 'empty' });

    const malformedChannel = channel({
      callTool: vi.fn(async () => ({ ok: true, isError: false, output: '<html>bad</html>' })),
    });
    expect(await new Tools3000ReadonlyProvider({ channel: malformedChannel, config: CONFIG })
      .searchFiles({ query: 'sample' })).toMatchObject({ status: 'unavailable', reason: 'invalid-response' });

    const timeoutChannel = channel({
      callTool: vi.fn(async () => ({ ok: false, isError: true, output: 'request timeout' })),
    });
    expect(await new Tools3000ReadonlyProvider({ channel: timeoutChannel, config: CONFIG })
      .searchFiles({ query: 'sample' })).toMatchObject({ status: 'unavailable', reason: 'timeout' });

    const missingChannel = channel({
      listTools: vi.fn(async () => { throw new Error('spawn ENOENT'); }),
    });
    expect(await new Tools3000ReadonlyProvider({ channel: missingChannel, config: CONFIG })
      .searchFiles({ query: 'sample' })).toMatchObject({ status: 'unavailable', reason: 'not-installed' });

    const privacyChannel = channel();
    expect(await new Tools3000ReadonlyProvider({ channel: privacyChannel, config: CONFIG })
      .searchFiles({ query: 'sample' }, { context: { locked: true } }))
      .toMatchObject({ status: 'unavailable', reason: 'observation-denied' });
    expect(privacyChannel.listTools).not.toHaveBeenCalled();
    expect(privacyChannel.callTool).not.toHaveBeenCalled();

    const scopeChannel = channel();
    const provider = new Tools3000ReadonlyProvider({ channel: scopeChannel, config: CONFIG });
    expect(await provider.searchFiles({ query: 'sample', scope: OTHER }))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-query' });
    expect(await provider.searchFiles({ query: '' }))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-query' });
    expect(scopeChannel.listTools).not.toHaveBeenCalled();
    expect(scopeChannel.callTool).not.toHaveBeenCalled();
  });

  it('content 搜索同样只回 unlocated 路径且不携带片段正文', async () => {
    const ch = channel({
      callTool: vi.fn(async () => ({
        ok: true, isError: false,
        output: JSON.stringify({
          results: [{ path: path.join(ROOT, 'note.md'), snippet: 'marked-secret-body' }],
        }),
      })),
    });
    const provider = new Tools3000ReadonlyProvider({ channel: ch, config: CONFIG });
    const result = await provider.searchContent({ query: 'marked-secret-body', scope: ROOT });
    expect(result).toMatchObject({ provider: 'tools3000', status: 'unlocated' });
    if (result.status !== 'unlocated') throw new Error('expected unlocated');
    expect(result.candidates[0]).toMatchObject({ label: 'note.md', rect: null, actionable: false });
    expect(JSON.stringify(result)).not.toContain('marked-secret-body');
    expect(JSON.stringify(result)).not.toContain(ROOT);
    expect(ch.callTool).toHaveBeenCalledWith(
      'search_content',
      expect.objectContaining({ query: 'marked-secret-body', scope: ROOT, limit: 2 }),
      2000,
      expect.objectContaining({ sideEffecting: false }),
    );
  });
});
