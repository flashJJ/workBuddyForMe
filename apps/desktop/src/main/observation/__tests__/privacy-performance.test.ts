import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OBSERVATION_AUDIT_RING_MAX } from '@wbfm/shared/schemas';
import { createObservationAuditRing } from '../audit';
import { ENABLED, FRAME, flush, makeScene, setup } from './runtime-fixtures';

const CWD = process.cwd();
const DESKTOP_ROOT = /[\\/]apps[\\/]desktop$/.test(CWD) ? CWD : path.resolve(CWD, 'apps/desktop');
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '../..');

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function readSourceTree(dir: string, skip: RegExp): string {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || skip.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(readSourceTree(full, skip));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(stripComments(fs.readFileSync(full, 'utf8')));
    }
  }
  return out.join('\n');
}

describe('observation privacy & performance budget（v7.67 M5）', () => {
  it('运行态/场景/审计响应不含帧 base64、data URL、标题/路径/URL 等敏感原文', async () => {
    const { runtime, timers, capture, onScene } = setup();
    capture.mockImplementationOnce(async () => FRAME);
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    const exposed = JSON.stringify({
      status: runtime.getStatus(),
      scene: runtime.getScene(),
      sceneEvent: onScene.mock.calls[0]?.[0],
    });
    expect(exposed).not.toContain('imageBase64');
    expect(exposed).not.toContain(FRAME.imageBase64);
    expect(exposed).not.toContain('data:image');
    expect(exposed).not.toContain('aGVsbG8=');
    expect(exposed).not.toContain('C:\\');
    expect(exposed).not.toContain('http://');
    expect(exposed).not.toContain('https://');
    expect(runtime.getScene()).toEqual(makeScene());
  });

  it('审计环严格白名单：仅 5 字段视图、≤64 滚动、非法 reason/token 拒绝', () => {
    const ring = createObservationAuditRing();
    for (let i = 0; i < 100; i += 1) {
      ring.push({
        at: 1_000 + i,
        provider: 'observation-runtime',
        kind: 'screenshot',
        decision: { allowed: i % 2 === 0, reason: i % 2 === 0 ? 'scheduled' : 'sensitive-app' },
        result: 'unavailable',
      });
    }
    expect(ring.size()).toBe(OBSERVATION_AUDIT_RING_MAX);
    const snapshot = ring.snapshot();
    expect(snapshot).toHaveLength(OBSERVATION_AUDIT_RING_MAX);
    expect(Object.keys(snapshot[0]!).sort()).toEqual(['allowed', 'at', 'kind', 'reason', 'result']);
    expect(snapshot.at(-1)?.at).toBe(1_099);
    const rejectedRaw = ring.push({
      at: 2_000,
      provider: 'observation-runtime',
      kind: 'screenshot',
      decision: { allowed: true, reason: 'Raw Error: secret title C:\\Users\\me\\file.txt' },
      result: 'unavailable',
    });
    // 非法 reason 不落原文：规范化 token 为 invalid-reason，原始错误/标题/路径被丢弃
    expect(rejectedRaw).not.toBeNull();
    expect(rejectedRaw?.reason).toBe('invalid-reason');
    expect(JSON.stringify(ring.snapshot())).not.toContain('secret title');
    expect(JSON.stringify(ring.snapshot())).not.toContain('C:\\\\Users');
    expect(ring.size()).toBe(OBSERVATION_AUDIT_RING_MAX);
  });

  it('长稳调度：每轮最多 1 个定时器（无堆积/秒级轮询），连续失败退避封顶 30 分钟，审计 ≤64', async () => {
    const { runtime, timers, capture, monitor } = setup();
    let calls = 0;
    capture.mockImplementation(async () => {
      calls += 1;
      if (calls % 2 === 0) throw new Error('Screen capture unavailable');
      return FRAME;
    });
    runtime.configure(ENABLED);
    expect(timers.count()).toBe(1);
    let maxDelay = 0;
    for (let i = 0; i < 80; i += 1) {
      timers.fire();
      await flush();
      expect(timers.count()).toBeLessThanOrEqual(1);
      maxDelay = Math.max(maxDelay, ...timers.delays());
    }
    expect(calls).toBe(80);
    expect(maxDelay).toBeLessThanOrEqual(30 * 60 * 1000);
    expect(runtime.getStatus().audits.length).toBeLessThanOrEqual(OBSERVATION_AUDIT_RING_MAX);
    expect(monitor.getSystemIdleTime()).toBe(0);
  });

  it('v7.70：单次入口 override 只可收紧，不能放宽主进程已存隐私或授权开关', async () => {
    const { runtime, capture, analyze } = setup();
    runtime.configure({ ...ENABLED, enabled: false, privacy: true });
    // override 声称 privacy=false 不能绕过已存隐私模式
    expect(await runtime.runOnce({
      enabled: false, petObservationIntervalSec: 300, petObservationScreenshot: true,
      petCloudVision: false, privacy: false,
    })).toBeNull();
    expect(capture).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({ allowed: false, reason: 'privacy' });

    // 主进程未授权截图时，override 不能单方面打开截图授权
    runtime.configure({ ...ENABLED, enabled: false, petObservationScreenshot: false, privacy: false });
    expect(await runtime.runOnce({
      enabled: true, petObservationIntervalSec: 300, petObservationScreenshot: true,
      petCloudVision: false, privacy: false,
    })).toBeNull();
    expect(capture).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({
      allowed: false, reason: 'screenshot-disabled',
    });

    // 主进程未授权云端视觉时，override 的 cloudVision=true 也不能放宽
    runtime.configure({ ...ENABLED, enabled: false, petObservationScreenshot: true, privacy: false });
    await runtime.runOnce({
      enabled: false, petObservationIntervalSec: 300, petObservationScreenshot: true,
      petCloudVision: true, privacy: false,
    });
    expect(analyze).toHaveBeenLastCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ petCloudVision: false }),
    }));
  });

  it('观察模块（desktop/core/web）无日志输出/磁盘写入/浏览器持久化调用', () => {
    const sources = [
      readSourceTree(path.join(REPO_ROOT, 'apps/desktop/src/main/observation'), /^__tests__$/),
      readSourceTree(path.join(REPO_ROOT, 'packages/core/src/observation'), /^__tests__$/),
      readSourceTree(path.join(REPO_ROOT, 'apps/web/src/features/pet/observation'), /^__tests__$/),
    ];
    const forbidden = [
      'console.',
      'writeFile',
      'appendFile',
      'createWriteStream',
      'localStorage',
      'sessionStorage',
      'indexedDB',
      'document.cookie',
    ];
    for (const source of sources) {
      for (const pattern of forbidden) expect(source).not.toContain(pattern);
    }
  });
});
