import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_AGENT_POLICY,
  resolveAgentPolicy,
  type AgentPermissionMode,
  type AgentPolicy,
} from '@wbfm/shared/schemas';
import { isPathInside } from '../../workspace';
import { evaluateDesktopActionPolicy } from '../desktop-action-policy';
import { createPolicyFixture } from './fixtures';

const fixture = createPolicyFixture();
afterAll(() => fixture.cleanup());
const BASE_POLICY: AgentPolicy = resolveAgentPolicy(DEFAULT_AGENT_POLICY);

function evalFile(
  args: Record<string, unknown>,
  options: {
    permissionMode?: AgentPermissionMode;
    workspacePath?: string | null;
    policy?: AgentPolicy;
  } = {},
) {
  return evaluateDesktopActionPolicy({
    server: 'windows-mcp',
    toolName: 'FileSystem',
    permissionMode: options.permissionMode ?? 'confirm_each',
    args,
    workspacePath: options.workspacePath === undefined ? fixture.workspace : options.workspacePath,
    policy: options.policy ?? BASE_POLICY,
  });
}

describe('v7.10 Task 1 TR-1.1：路径 realpath/相对路径/穿越/前缀相似/符号链接', () => {
  it('相对路径按工作区解析；.. 越界与兄弟前缀路径被拒绝', () => {
    const relative = evalFile({ mode: 'read', path: 'inside.txt' });
    expect(relative).toMatchObject({ decision: 'allow', binding: { path: fixture.insideFile } });
    expect(evalFile({ mode: 'read', path: './inside.txt' }).binding.path).toBe(fixture.insideFile);
    expect(evalFile({ mode: 'read', path: '../Docs/inside.txt' }).decision).toBe('allow');

    for (const escape of [
      '../DocsSecret/secret.txt',
      '../outside/out.txt',
      fixture.secretSiblingFile,
      fixture.outsideFile,
      '../..',
    ]) {
      expect(evalFile({ mode: 'read', path: escape }), escape).toMatchObject({
        decision: 'deny',
        reasonCode: 'WORKSPACE_ESCAPE',
        layer: 'path',
      });
    }
    // 前缀相似必须按分隔符边界判定：D:\DocsSecret 不属于 D:\Docs
    expect(isPathInside('D:\\Docs', 'D:\\DocsSecret\\x.txt', 'win32')).toBe(false);
    expect(isPathInside('D:\\Docs', 'D:\\Docs\\x.txt', 'win32')).toBe(true);
  });

  it('符号链接目录逃逸被拒绝（含链接下不存在的新文件）', () => {
    expect(fixture.linkOutCreated).toBe(true);
    const viaExisting = join(fixture.workspaceLinkOut, 'out.txt');
    const viaNewLeaf = join(fixture.workspaceLinkOut, 'new.txt');
    for (const target of [viaExisting, viaNewLeaf]) {
      expect(evalFile({ mode: 'read', path: target }), `read ${target}`).toMatchObject({
        decision: 'deny', reasonCode: 'WORKSPACE_ESCAPE',
      });
      expect(evalFile({ mode: 'write', path: target }), `write ${target}`).toMatchObject({
        decision: 'deny', reasonCode: 'WORKSPACE_ESCAPE',
      });
    }
    // 工作区不存在时路径动作一律失败关闭
    expect(evalFile({ mode: 'read', path: fixture.insideFile }, { workspacePath: null }))
      .toMatchObject({ decision: 'deny', reasonCode: 'WORKSPACE_REQUIRED' });
    expect(evalFile({ mode: 'read', path: 'inside.txt' }, { workspacePath: null }))
      .toMatchObject({ decision: 'deny', reasonCode: 'WORKSPACE_REQUIRED' });
  });

  it('敏感目录（默认与策略自定义）拒绝访问', () => {
    const sshDir = join(fixture.workspace, '.ssh');
    mkdirSync(sshDir, { recursive: true });
    writeFileSync(join(sshDir, 'id_rsa'), 'secret');
    expect(evalFile({ mode: 'read', path: join(sshDir, 'id_rsa') })).toMatchObject({
      decision: 'deny', reasonCode: 'SENSITIVE_PATH', layer: 'path', matchedRule: 'sensitive-path',
    });
    expect(evalFile({ mode: 'delete', path: join(sshDir, 'id_rsa') })).toMatchObject({
      decision: 'deny', reasonCode: 'SENSITIVE_PATH',
    });
    const privateDir = join(fixture.workspace, 'private-data');
    mkdirSync(privateDir, { recursive: true });
    const privateFile = join(privateDir, 'a.txt');
    writeFileSync(privateFile, 'p');
    const customPolicy = resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      paths: { ...DEFAULT_AGENT_POLICY.paths, sensitiveNames: ['private-data'] },
    });
    expect(evalFile({ mode: 'read', path: privateFile }, { policy: customPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'SENSITIVE_PATH' });
  });

  it('deniedRoots/allowedRoots 复用现有 agent policy 语义', () => {
    const deniedDir = join(fixture.workspace, 'denied');
    mkdirSync(deniedDir, { recursive: true });
    const deniedFile = join(deniedDir, 'a.txt');
    writeFileSync(deniedFile, 'd');
    const deniedPolicy = resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      paths: { ...DEFAULT_AGENT_POLICY.paths, deniedRoots: [deniedDir] },
    });
    expect(evalFile({ mode: 'read', path: deniedFile }, { policy: deniedPolicy }))
      .toMatchObject({
        decision: 'deny', reasonCode: 'PATH_DENIED', matchedRule: `path:${deniedDir}`,
      });

    const onlyOutside = resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      paths: { ...DEFAULT_AGENT_POLICY.paths, allowedRoots: [fixture.outside] },
    });
    expect(evalFile({ mode: 'read', path: fixture.insideFile }, { policy: onlyOutside }))
      .toMatchObject({ decision: 'deny', reasonCode: 'PATH_NOT_ALLOWED' });

    const allowWorkspace = resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      paths: { ...DEFAULT_AGENT_POLICY.paths, allowedRoots: [fixture.workspace] },
    });
    expect(evalFile({ mode: 'read', path: fixture.insideFile }, { policy: allowWorkspace }).decision)
      .toBe('allow');
    // allowedRoots 之外的敏感/越界仍拒绝
    expect(evalFile({ mode: 'read', path: fixture.outsideFile }, { policy: allowWorkspace }))
      .toMatchObject({ decision: 'deny', reasonCode: 'PATH_NOT_ALLOWED' });
  });

  it('非法路径与路径字段类型拒绝；copy/move 需要完整双路径', () => {
    for (const bad of ['', ' inside.txt', 'inside.txt ', 'a\0b', 'C:foo']) {
      expect(evalFile({ mode: 'read', path: bad }), JSON.stringify(bad))
        .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_PATH' });
    }
    for (const bad of [1, null, true, {}, [1], ['inside.txt', 2]]) {
      expect(evalFile({ mode: 'read', path: bad }), JSON.stringify(bad))
        .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ARGS' });
    }
    expect(evalFile({ mode: 'read' })).toMatchObject({ decision: 'deny', reasonCode: 'PATH_REQUIRED' });
    expect(evalFile({ mode: 'read', path: [] })).toMatchObject({ decision: 'deny', reasonCode: 'PATH_REQUIRED' });
    expect(evalFile({ mode: 'copy', path: fixture.insideFile }))
      .toMatchObject({ decision: 'deny', reasonCode: 'PATH_REQUIRED' });
    expect(evalFile({ mode: 'copy', paths: [fixture.insideFile, 2] }))
      .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ARGS' });
    expect(evalFile({ mode: 'copy', paths: [fixture.insideFile, fixture.insideFile2] }))
      .toMatchObject({ decision: 'ask', binding: { paths: [fixture.insideFile, fixture.insideFile2] } });
    expect(evalFile({ mode: 'move', from: fixture.insideFile, to: '../outside/out.txt' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'WORKSPACE_ESCAPE' });
  });

  it('full_access 也不能绕过路径策略', () => {
    expect(evalFile({ mode: 'read', path: fixture.outsideFile }, { permissionMode: 'full_access' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'WORKSPACE_ESCAPE' });
    expect(evalFile({ mode: 'write', path: fixture.secretSiblingFile }, { permissionMode: 'full_access' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'WORKSPACE_ESCAPE' });
  });
});
