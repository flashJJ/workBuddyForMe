import { describe, expect, it, vi } from 'vitest';
import { createDatabase } from '@wbfm/database';
import { createPetConfigBridge } from './config-bridge';

describe('真机修复：桌宠配置桥（对话工具写入语音设置并即时同步舒适度）', () => {
  it('读取默认配置；修改 scale/opacity/quiet 会持久化并立刻通知桌面端', async () => {
    const db = createDatabase(':memory:');
    try {
      const applyComfort = vi.fn(async () => {});
      const bridge = createPetConfigBridge(db, applyComfort);
      const initial = bridge.read();
      expect(initial).toMatchObject({ petSize: 'md', petScale: 1, petOpacity: 1, petQuietMode: false });

      const next = await bridge.update({ petScale: 1.2, petQuietMode: true });
      expect(next).toMatchObject({ petScale: 1.2, petQuietMode: true });
      expect(applyComfort).toHaveBeenCalledTimes(1);
      expect(applyComfort).toHaveBeenCalledWith({ scale: 1.2, opacity: 1, quiet: true });
      expect(bridge.read()).toMatchObject({ petScale: 1.2, petQuietMode: true });

      const resized = await bridge.update({ petSize: 'sm' });
      expect(resized.petSize).toBe('sm');
      // 只改模型取景大小不触发窗口缩放通道（宠窗轮询设置后会自行 refit）
      expect(applyComfort).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('行为配置写入可读回；桌面通道失败时仍保留持久化结果', async () => {
    const db = createDatabase(':memory:');
    try {
      const failing = vi.fn(async () => {
        throw new Error('pet window closed');
      });
      const bridge = createPetConfigBridge(db, failing);
      const updated = await bridge.update({ petClickThrough: true, proactiveIdleSeconds: 90 });
      expect(updated).toMatchObject({ petClickThrough: true, proactiveIdleSeconds: 90 });
      expect(bridge.read()).toMatchObject({ petClickThrough: true, proactiveIdleSeconds: 90 });
      expect(failing).not.toHaveBeenCalled();

      const comfort = await bridge.update({ petOpacity: 0.5 });
      expect(comfort.petOpacity).toBe(0.5);
      expect(failing).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });
});
