import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import {
  PET_ATTENTION_MAX_TTL_MS,
  PET_ATTENTION_TARGET_CHANNEL,
  PET_ATTENTION_TARGET_QUERY_CHANNEL,
  type PetAttentionEnvelope,
} from '@wbfm/shared/pet';
import { PetManager } from '../pet-manager';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 2, observedAt: 1,
  displays: [{
    displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
    workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1,
  }],
};
const base = { attentionId: 'a1', generation: 1, observedAt: 1000, expiresAt: 2000 };
const yaw = { ...base, kind: 'yaw' as const, source: 'task' as const, yaw: 0.4 };
const point = {
  ...base, kind: 'screen-point' as const, source: 'user' as const,
  point: {
    space: 'dipGlobal' as const, x: 100, y: 200, displayId: '1',
    scaleFactor: 1, geometryVersion: 2, observedAt: 1000,
  },
};

function attentionEvents(send: ReturnType<typeof vi.fn>): PetAttentionEnvelope[] {
  return send.mock.calls
    .filter(([channel]) => channel === PET_ATTENTION_TARGET_CHANNEL)
    .map(([, envelope]) => envelope as PetAttentionEnvelope);
}

describe('v7.7 Task 5：main→pet 外部注意力目标通道', () => {
  let dir: string;
  let main: ReturnType<typeof createFakeMain>;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-attention-'));
    main = createFakeMain();
    vi.spyOn(Date, 'now').mockReturnValue(1500);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function setup() {
    let pet = createFakePetWindow();
    const manager = new PetManager({
      userDataDir: dir, boot: null, getMainWindow: () => main,
      createWindow: () => {
        pet = createFakePetWindow();
        return pet.win;
      },
      getCursor: () => ({ x: 0, y: 0 }),
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>, clearInterval: vi.fn(),
      getDisplayGeometry: () => geometry,
      getWindowDisplayId: () => '1',
    });
    const ipcKit = createFakeIpc();
    manager.registerIpc(ipcKit.ipc);
    return { manager, ipcKit, getPet: () => pet };
  }

  it('主进程推送只读目标事件；仅当前 pet sender 可经 IPC 读取', async () => {
    const { manager, ipcKit, getPet } = setup();
    await manager.open('haru');
    expect(manager.setExternalAttentionTarget(point)).toBe(true);
    const sent = attentionEvents(getPet().wc.send as ReturnType<typeof vi.fn>);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({ windowGeneration: 1, geometryVersion: 2, target: point });

    expect(await ipcKit.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL, getPet().wc)).toEqual(sent[0]);
    expect(await ipcKit.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL, main.webContents)).toBeNull();
    expect(await ipcKit.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL, { id: 'other' })).toBeNull();
  });

  it('非法 payload、超大 TTL、旧 generation 被拒且不关窗/不改已有目标', async () => {
    const { manager, getPet } = setup();
    await manager.open('haru');
    const newer = { ...yaw, generation: 3, attentionId: 'a3' };
    expect(manager.setExternalAttentionTarget(newer)).toBe(true);
    const send = getPet().wc.send as ReturnType<typeof vi.fn>;
    const count = attentionEvents(send).length;

    expect(manager.setExternalAttentionTarget({ ...yaw, generation: 2, attentionId: 'a2' })).toBe(false);
    expect(manager.setExternalAttentionTarget({ ...yaw, source: 'debug' })).toBe(false);
    expect(manager.setExternalAttentionTarget({ ...yaw, expiresAt: 1000 + PET_ATTENTION_MAX_TTL_MS + 1 })).toBe(false);
    expect(manager.setExternalAttentionTarget({ ...point, point: { ...point.point, x: 2_000_000 } })).toBe(false);
    expect(manager.setExternalAttentionTarget('not-an-object')).toBe(false);
    expect(attentionEvents(send)).toHaveLength(count);
    expect(manager.getExternalAttentionTarget()?.target).toEqual(newer);
    expect(manager.isOpen()).toBe(true);
    expect(getPet().win.close).not.toHaveBeenCalled();
  });

  it('关窗/重开与换模型清理旧目标，不写入新会话', async () => {
    const { manager, getPet } = setup();
    await manager.open('haru');
    expect(manager.setExternalAttentionTarget(yaw)).toBe(true);
    const firstPet = getPet();
    await manager.close();
    expect(manager.getExternalAttentionTarget()).toBeNull();

    await manager.open('haru');
    const reopened = getPet();
    expect(reopened).not.toBe(firstPet);
    expect(attentionEvents(reopened.wc.send as ReturnType<typeof vi.fn>)).toHaveLength(0);
    expect(manager.getExternalAttentionTarget()).toBeNull();

    expect(manager.setExternalAttentionTarget({ ...yaw, generation: 2, attentionId: 'b2' })).toBe(true);
    const swap = manager.open('vrm:other');
    expect(attentionEvents(reopened.wc.send as ReturnType<typeof vi.fn>).at(-1)).toMatchObject({
      windowGeneration: 3, geometryVersion: 2, target: null,
    });
    manager.confirmModel('vrm:other');
    await expect(swap).resolves.toBe(true);
    expect(manager.getExternalAttentionTarget()).toBeNull();
  });

  it('显示几何变化清理目标并订阅可替换/释放', async () => {
    const { manager, getPet } = setup();
    let listener: (() => void) | null = null;
    const unsubscribe = vi.fn();
    manager.setDisplayGeometrySubscriber((cb) => {
      listener = cb;
      return unsubscribe;
    });
    await manager.open('haru');
    expect(manager.setExternalAttentionTarget(point)).toBe(true);
    listener!();
    const send = getPet().wc.send as ReturnType<typeof vi.fn>;
    expect(attentionEvents(send).at(-1)).toEqual({
      windowGeneration: 1, geometryVersion: 2, target: null,
    });
    expect(manager.getExternalAttentionTarget()).toBeNull();
    // 无活动目标时再次触发不重复推送清除事件
    listener!();
    expect(attentionEvents(send)).toHaveLength(2);

    manager.setDisplayGeometrySubscriber(() => () => undefined);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    manager.setDisplayGeometrySubscriber(null);
  });
});
