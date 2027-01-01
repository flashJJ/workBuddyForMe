import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSettingsRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../cipher';
import { SEARCH_CREDENTIALS_SETTINGS_KEY } from '../protected-stores';
import { createSecretRotationService } from '../rotate';
import { createSearchCredentialStore } from '../../services/search/search-credentials';
import {
  assertSealedWithActive,
  BRAVE_KEY,
  PROVIDER_KEY,
  rawSnapshot,
  readRing,
  seedAll,
  TAVILY_KEY,
  verifyStores,
} from './rotate-fixtures';

describe('SEC-06 主密钥轮换失败路径', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-rotate-fail-')));
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('搜索条目失败时不裁剪旧 key，旧密文仍可解；重试成功后恢复并裁剪', () => {
    const base = createWebCipher();
    const state = { failPlain: null as string | null };
    const cipher: SecretCipher = {
      mode: 'web',
      isAvailable: () => true,
      encrypt: (plaintext) => {
        if (state.failPlain === plaintext) throw new Error('模拟加密失败');
        return base.encrypt(plaintext);
      },
      decrypt: (ciphertext) => base.decrypt(ciphertext),
      rotateKey: () => base.rotateKey!(),
      finalizeKeyRotation: (clean) => base.finalizeKeyRotation!(clean),
      syncLegacyKey: () => base.syncLegacyKey!(),
    };
    const seeded = seedAll(db, cipher);
    const before = rawSnapshot(db, seeded);
    const k1 = readRing().activeKeyId;

    state.failPlain = BRAVE_KEY;
    const failedRound = createSecretRotationService({ db, cipher }).rotate();
    expect(failedRound).toMatchObject({
      mode: 'web',
      total: 10,
      rotated: 9,
      skipped: 0,
      failed: 1,
      failedProviders: [],
      legacyKeySynced: false,
    });
    expect(failedRound.stores.find((item) => item.store === 'search-credentials')).toMatchObject({
      total: 2,
      rotated: 1,
      skipped: 0,
      failed: 1,
      failedEntries: ['search-credentials:brave'],
    });
    expect(failedRound.incompleteStores).toEqual(['search-credentials']);
    expect(failedRound.keyId).toBeTruthy();
    const ringAfterFailure = readRing();
    expect(ringAfterFailure.keys).toHaveLength(2);
    expect(ringAfterFailure.keys.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([k1, failedRound.keyId]),
    );
    const afterFailure = rawSnapshot(db, seeded);
    expect(afterFailure.searchBrave).toBe(before.searchBrave);
    assertSealedWithActive(afterFailure.provider, PROVIDER_KEY);
    assertSealedWithActive(afterFailure.webhook, seeded.webhookSecret);
    // 重启后照常走真实存储 API：失败条目靠保留下来的旧 key 解密
    verifyStores(db, createWebCipher(), seeded, false);

    state.failPlain = null;
    const recovered = createSecretRotationService({ db, cipher }).rotate();
    expect(recovered).toMatchObject({
      mode: 'web',
      total: 10,
      rotated: 10,
      skipped: 0,
      failed: 0,
      legacyKeySynced: true,
    });
    expect(recovered.incompleteStores).toEqual([]);
    expect(readRing().keys).toHaveLength(2);
    const afterRecover = rawSnapshot(db, seeded);
    expect(afterRecover.searchBrave).not.toBe(before.searchBrave);
    assertSealedWithActive(afterRecover.searchBrave, BRAVE_KEY);
    verifyStores(db, createWebCipher(), seeded, true);
  });

  it('存在坏密文时结果显式标记 skipped 与 incompleteStores，不谎报全部成功', () => {
    const cipher = createWebCipher();
    seedAll(db, cipher);
    const settings = createSettingsRepository(db);
    const stored = settings.getJson<Record<string, string>>(SEARCH_CREDENTIALS_SETTINGS_KEY, {});
    // 模拟历史轮换遗留的不可解密文（坏密文）
    settings.setJson(SEARCH_CREDENTIALS_SETTINGS_KEY, { ...stored, brave: 'wbfm.v1.broken' });

    const result = createSecretRotationService({ db, cipher }).rotate();
    expect(result).toMatchObject({
      mode: 'web',
      total: 10,
      rotated: 9,
      skipped: 1,
      failed: 0,
      legacyKeySynced: true,
    });
    expect(result.incompleteStores).toEqual(['search-credentials']);
    expect(result.stores.find((item) => item.store === 'search-credentials')).toMatchObject({
      total: 2,
      rotated: 1,
      skipped: 1,
      failed: 0,
      skippedEntries: ['search-credentials:brave'],
    });
    const fresh = createWebCipher();
    expect(createSearchCredentialStore({ db, cipher: fresh }).get('brave')).toBeNull();
    expect(createSearchCredentialStore({ db, cipher: fresh }).get('tavily')).toBe(TAVILY_KEY);
    expect(readRing().keys).toHaveLength(2);
  });
});
