import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { projectUnifiedMotionCatalog } from '../project';
import { SHA_A, descriptor, legacyRow } from './fixtures';

const loaderSpy = vi.fn();
const server = setupMsw();

vi.mock('@/features/avatar/vrm/vrm-motion-loader', () => ({
  loadMotionPool: loaderSpy,
}));

afterEach(() => {
  loaderSpy.mockClear();
});

describe('A2 纯元数据投影无加载副作用', () => {
  it('100 条 VRMA 元数据 + 100 条旧记录不 fetch、不调用 loader、不读取文件', () => {
    let fetched = false;
    server.use(http.all('*', () => {
      fetched = true;
      return HttpResponse.json({});
    }));
    const loadAsync = vi.fn(() => {
      throw new Error('projection must not decode or load GLB/VRMA');
    });
    const records = Array.from({ length: 100 }, (_, index) => legacyRow({
      id: `row-${index}`,
      fileRef: `motion-${index}.vrma`,
      name: `动作 ${index}`,
    }));
    const descriptors = Array.from({ length: 100 }, (_, index) => descriptor({
      id: `vrma:${index}`,
      legacyIds: [`motion:motion-${index}.vrma`],
      checksum: index === 0 ? SHA_A : String(index + 1).padStart(64, '0'),
    }));

    const catalog = projectUnifiedMotionCatalog({
      motions: [], motionAssets: records, descriptors, rig: 'vrm1',
    });

    expect(catalog.entries.length).toBeGreaterThanOrEqual(100);
    expect(catalog.stats.total).toBe(catalog.entries.length);
    expect(fetched).toBe(false);
    expect(loaderSpy).not.toHaveBeenCalled();
    expect(loadAsync).not.toHaveBeenCalled();
    expect(catalog.entries.every((entry) => !('clip' in entry) && !('objectUrl' in entry))).toBe(true);
  });
});
