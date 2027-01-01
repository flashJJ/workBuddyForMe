import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestPack, hashOf, installConfirmed } from './capability-test-helpers';
import {
  createUpgradeTestContext,
  installAndEnable,
  upgradeWithConfirmation,
} from './capability-upgrade-test-helpers';
import { compareCapabilityVersions } from './upgrade';
import {
  catchError,
  childPack,
  mcpPack,
  namedSkillPack,
  skillPack,
} from './__tests__/upgrade-guard-fixtures';

type TestContext = ReturnType<typeof createUpgradeTestContext>;

describe('v2.12 能力包升级守卫与回滚', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = createUpgradeTestContext();
  });
  afterEach(() => ctx.close());

  it('版本比较：三段归一化、非法格式拒绝', () => {
    expect(compareCapabilityVersions('2', '1.0.9')).toBe(1);
    expect(compareCapabilityVersions('1.0', '1.0.0')).toBe(0);
    expect(compareCapabilityVersions('1.0.0', '2.0.0')).toBe(-1);
    expect(compareCapabilityVersions('1.0.0.1', '1.0.0')).toBeNull();
    expect(compareCapabilityVersions('v2.0', '1.0.0')).toBeNull();
  });

  it('同版本、降级、非法版本、id 不符均拒绝', () => {
    const installed = installConfirmed(ctx.service, skillPack('1.0.0'));
    const sameVersion = catchError(() => ctx.service.upgrade(installed.id, skillPack('1.0.0')));
    expect(sameVersion).toMatchObject({ code: 'CAPABILITY_VERSION_NOT_NEWER', status: 422 });
    expect((sameVersion?.details as { repairAvailable?: boolean }).repairAvailable).toBe(false);

    const downgrade = catchError(() =>
      ctx.service.upgrade(installed.id, skillPack('0.9.0', '旧内容')),
    );
    expect(downgrade).toMatchObject({ code: 'CAPABILITY_DOWNGRADE_CONFIRM_REQUIRED', status: 422 });
    expect(downgrade?.details).toMatchObject({ targetVersion: '0.9.0' });

    expect(() => ctx.service.upgrade(installed.id, skillPack('v2.0'))).toThrow(/版本格式非法/);

    const otherId = buildTestPack(
      {
        id: 'com.test.guard.other',
        version: '2.0.0',
        kind: 'skill',
        name: '别的包',
        permissions: ['skill:install'],
        entry: 'payload/skill.json',
        dependencies: [],
        checksums: { 'payload/skill.json': hashOf(JSON.stringify({ name: 'other', description: 'x' })) },
      },
      { 'payload/skill.json': JSON.stringify({ name: 'other', description: 'x' }) },
    );
    expect(() => ctx.service.upgrade(installed.id, otherId)).toThrow(/清单 id 与目标不一致/);
  });

  it('降级需确认且目标版本一致；确认后成功并标记 direction', () => {
    const installed = installConfirmed(ctx.service, skillPack('2.0.0', 'v2 内容'));
    expect(installed.version).toBe('2.0.0');

    const mismatch = catchError(() =>
      ctx.service.upgrade(installed.id, skillPack('1.0.0', '旧内容'), {
        confirmDowngrade: true,
        expectedVersion: '2.0.0',
      }),
    );
    expect(mismatch).toMatchObject({ code: 'CAPABILITY_DOWNGRADE_TARGET_MISMATCH', status: 422 });

    const after = upgradeWithConfirmation(ctx.service, installed.id, skillPack('1.0.0', '旧内容'), {
      confirmDowngrade: true,
      expectedVersion: '1.0.0',
    });
    expect(after.upgrade.direction).toBe('downgrade');
    expect(after.capability.version).toBe('1.0.0');
  });

  it('同版本内容变化：repair=true 修复安装，内容一致时拒绝', () => {
    const installed = installAndEnable(ctx.service, skillPack('1.0.0', '旧内容'));
    const probe = catchError(() => ctx.service.upgrade(installed.id, skillPack('1.0.0', '新内容')));
    expect(probe).toMatchObject({ code: 'CAPABILITY_VERSION_NOT_NEWER', status: 422 });
    expect((probe?.details as { repairAvailable?: boolean }).repairAvailable).toBe(true);

    const repaired = upgradeWithConfirmation(ctx.service, installed.id, skillPack('1.0.0', '新内容'), {
      repair: true,
    });
    expect(repaired.upgrade.direction).toBe('repair');
    expect(ctx.skills.list().find((item) => item.name === 'guard-skill')?.manifest?.description).toBe(
      '新内容',
    );
    const installedManifest = ctx.service.list().find((item) => item.id === installed.id);
    expect(installedManifest?.version).toBe('1.0.0');

    const identical = catchError(() =>
      ctx.service.upgrade(installed.id, skillPack('1.0.0', '新内容'), { repair: true }),
    );
    expect(identical).toMatchObject({ code: 'CAPABILITY_VERSION_NOT_NEWER' });
  });

  it('启用中的从属包声明旧版本：升级 409 并返回依赖方 id', () => {
    const installed = installAndEnable(ctx.service, skillPack('1.0.0'));
    const child = installAndEnable(ctx.service, childPack('1.0.0'));
    const error = catchError(() =>
      upgradeWithConfirmation(ctx.service, installed.id, skillPack('2.0.0')),
    );
    expect(error).toMatchObject({ code: 'CAPABILITY_DEPENDENTS_ACTIVE', status: 409 });
    expect((error?.details as { dependents?: string[] }).dependents).toEqual([child.id]);
    expect(ctx.service.list().find((item) => item.id === installed.id)?.version).toBe('1.0.0');
  });

  it('降级遇到启用中的反向依赖：409 拒绝且不自动禁用依赖方', () => {
    const parent = installAndEnable(ctx.service, skillPack('2.0.0', 'v2 内容'));
    const child = installAndEnable(ctx.service, childPack('2.0.0'));
    const error = catchError(() =>
      upgradeWithConfirmation(ctx.service, parent.id, skillPack('1.0.0', '旧内容'), {
        confirmDowngrade: true,
        expectedVersion: '1.0.0',
      }),
    );
    expect(error).toMatchObject({ code: 'CAPABILITY_DEPENDENTS_ACTIVE', status: 409 });
    expect((error?.details as { dependents?: string[] }).dependents).toEqual([child.id]);
    expect(ctx.service.list().find((item) => item.id === child.id)?.status).toBe('enabled');
  });

  it('禁用从属包不阻塞升级，但响应列出受影响包', () => {
    const installed = installAndEnable(ctx.service, skillPack('1.0.0'));
    const child = installAndEnable(ctx.service, childPack('1.0.0'));
    ctx.service.disable(child.id);
    const after = upgradeWithConfirmation(ctx.service, installed.id, skillPack('2.0.0'));
    expect(after.upgrade.affectedDisabledDependents).toEqual([child.id]);
    expect(after.capability.version).toBe('2.0.0');
  });

  it('新版本启用失败：恢复旧包、旧版本与可用状态', () => {
    const installed = installAndEnable(ctx.service, mcpPack('1.0.0'));
    expect(installed.effectRef).toBe('server-1');
    ctx.failNextCreate();
    expect(() =>
      upgradeWithConfirmation(ctx.service, installed.id, mcpPack('2.0.0')),
    ).toThrow(/已回滚到旧版本/);

    const row = ctx.service.list().find((item) => item.id === installed.id)!;
    expect(row.version).toBe('1.0.0');
    expect(row.status).toBe('enabled');
    expect(row.effectRef).toBe('server-2');
    const backup = join(ctx.root, 'capabilities', '.backup');
    expect(existsSync(backup) ? readdirSync(backup).length : 0).toBe(0);

    const retried = upgradeWithConfirmation(ctx.service, installed.id, mcpPack('2.0.0'));
    expect(retried.capability.version).toBe('2.0.0');
  });

  it('require 策略下未签名升级 422', () => {
    const installed = installConfirmed(ctx.service, skillPack('1.0.0'));
    ctx.signature.capabilitySignaturePolicy = 'require';
    expect(() => ctx.service.upgrade(installed.id, skillPack('2.0.0'))).toThrow(/有效签名/);
    expect(ctx.service.list().find((item) => item.id === installed.id)?.version).toBe('1.0.0');
  });

  it('v4.0：coreVersion 高于当前应用时拒绝安装', () => {
    const error = catchError(() =>
      installConfirmed(
        ctx.service,
        namedSkillPack('com.test.future', '未来技能', '1.0.0', [], '99.0.0'),
      ),
    );
    expect(error).toMatchObject({ status: 422 });
    expect(error?.message).toMatch(/应用版本/);
    expect(ctx.service.list().some((item) => item.id === 'com.test.future')).toBe(false);
  });

  it('v4.0：升级引入依赖环时拒绝，旧版本保持不变', () => {
    const b = installAndEnable(ctx.service, namedSkillPack('com.test.cycle.b', 'cycle-b', '1.0.0'));
    installAndEnable(
      ctx.service,
      namedSkillPack('com.test.cycle.a', 'cycle-a', '1.0.0', [
        { id: 'com.test.cycle.b' },
      ]),
    );
    const error = catchError(() =>
      upgradeWithConfirmation(
        ctx.service,
        b.id,
        namedSkillPack('com.test.cycle.b', 'cycle-b', '2.0.0', [
          { id: 'com.test.cycle.a' },
        ]),
      ),
    );
    expect(error?.message).toMatch(/存在环/);
    expect(ctx.service.list().find((item) => item.id === b.id)?.version).toBe('1.0.0');
  });
});
