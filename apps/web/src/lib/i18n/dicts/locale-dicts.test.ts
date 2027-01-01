import { describe, expect, it } from 'vitest';
import {
  createLocaleTranslator,
  getLoadedDict,
  isLocaleDictLoaded,
  preloadLocaleDict,
} from './locale-dicts';

describe('词典按需加载（ARC-06）', () => {
  it('zh-CN 同步可用；en-US 预加载后缓存并可用于翻译', async () => {
    expect(isLocaleDictLoaded('zh-CN')).toBe(true);
    expect(createLocaleTranslator('zh-CN')('common.actions.save')).toBe('保存');
    expect(getLoadedDict('zh-CN')).toBe(await preloadLocaleDict('zh-CN'));

    const loaded = await preloadLocaleDict('en-US');
    expect(loaded).toBe(getLoadedDict('en-US'));
    expect(isLocaleDictLoaded('en-US')).toBe(true);
    expect(createLocaleTranslator('en-US')('common.actions.save')).toBe('Save');
    await expect(preloadLocaleDict('en-US')).resolves.toBe(loaded);
  });
});
