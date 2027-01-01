import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../cipher';
import { createSecretRotationService } from '../rotate';
import {
  assertSealedWithActive,
  BRAVE_KEY,
  MCP_ENV_VALUE,
  MCP_HEADER_VALUE,
  PENDING_STATE,
  PENDING_VERIFIER,
  PROVIDER_KEY,
  rawSnapshot,
  readRing,
  seedAll,
  TAVILY_KEY,
  TOKEN_ACCESS,
  verifyStores,
  VOICE_ID,
  VOICE_SECRET,
  type RawKey,
} from './rotate-fixtures';

describe('SEC-06 主密钥轮换跨存储覆盖', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-rotate-all-')));
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('Web：k1 写入的 Provider/搜索/语音/OAuth/Webhook 经两轮轮换仍可解，且每轮都切到新 active key', () => {
    const cipher = createWebCipher();
    const seeded = seedAll(db, cipher);
    const before = rawSnapshot(db, seeded);
    const k1 = readRing().activeKeyId;

    const first = createSecretRotationService({ db, cipher }).rotate();
    expect(first).toMatchObject({
      mode: 'web',
      total: 10,
      rotated: 10,
      skipped: 0,
      failed: 0,
      skippedProviders: [],
      failedProviders: [],
      legacyKeySynced: true,
    });
    expect(
      first.stores.map((item) => [item.store, item.total, item.rotated, item.skipped, item.failed]),
    ).toEqual([
      ['providers', 1, 1, 0, 0],
      ['search-credentials', 2, 2, 0, 0],
      ['voice-cloud-credentials', 2, 2, 0, 0],
      ['mcp-oauth', 2, 2, 0, 0],
      ['flow-webhook', 1, 1, 0, 0],
      ['mcp-servers', 2, 2, 0, 0],
    ]);
    expect(first.incompleteStores).toEqual([]);
    const afterFirst = rawSnapshot(db, seeded);
    for (const key of Object.keys(before) as RawKey[]) {
      expect(afterFirst[key]).not.toBe(before[key]);
    }
    assertSealedWithActive(afterFirst.provider, PROVIDER_KEY);
    assertSealedWithActive(afterFirst.searchBrave, BRAVE_KEY);
    assertSealedWithActive(afterFirst.searchTavily, TAVILY_KEY);
    assertSealedWithActive(afterFirst.voiceSecretId, VOICE_ID);
    assertSealedWithActive(afterFirst.voiceSecretKey, VOICE_SECRET);
    assertSealedWithActive(afterFirst.oauthToken, { accessToken: TOKEN_ACCESS });
    assertSealedWithActive(afterFirst.oauthPending, { codeVerifier: PENDING_VERIFIER });
    assertSealedWithActive(afterFirst.webhook, seeded.webhookSecret);
    assertSealedWithActive(afterFirst.mcpEnv, { MCP_ENV: MCP_ENV_VALUE });
    assertSealedWithActive(afterFirst.mcpHeaders, { Authorization: MCP_HEADER_VALUE });
    verifyStores(db, createWebCipher(), seeded, false);
    expect(readRing().keys).toHaveLength(2);

    const second = createSecretRotationService({ db, cipher }).rotate();
    expect(second).toMatchObject({
      mode: 'web',
      total: 10,
      rotated: 10,
      skipped: 0,
      failed: 0,
      legacyKeySynced: true,
    });
    expect(second.incompleteStores).toEqual([]);
    expect(second.keyId).not.toBe(first.keyId);
    const afterSecond = rawSnapshot(db, seeded);
    for (const key of Object.keys(before) as RawKey[]) {
      expect(afterSecond[key]).not.toBe(afterFirst[key]);
    }
    assertSealedWithActive(afterSecond.oauthPending, { state: PENDING_STATE });
    assertSealedWithActive(afterSecond.webhook, seeded.webhookSecret);
    assertSealedWithActive(afterSecond.mcpEnv, { MCP_ENV: MCP_ENV_VALUE });
    const ringAfterSecond = readRing();
    expect(ringAfterSecond.keys).toHaveLength(2);
    expect(ringAfterSecond.activeKeyId).toBe(second.keyId);
    // k1 已被干净裁剪；所有旧密文都已重封装，因此重启后依然全部可解
    expect(ringAfterSecond.keys.some((entry) => entry.id === k1)).toBe(false);
    verifyStores(db, createWebCipher(), seeded, false);

    // 幂等：再轮换一次仍完整覆盖，真实存储 API（含 pending 一次性事务）可读
    const third = createSecretRotationService({ db, cipher }).rotate();
    expect(third).toMatchObject({
      mode: 'web',
      total: 10,
      rotated: 10,
      skipped: 0,
      failed: 0,
      legacyKeySynced: true,
    });
    verifyStores(db, createWebCipher(), seeded, true);
  });

  it('Desktop：不换 keyring 也重封装全部受保护存储', () => {
    let seq = 0;
    const cipher: SecretCipher = {
      mode: 'desktop',
      isAvailable: () => true,
      encrypt: (plaintext) => `v${(seq += 1)}:${plaintext}`,
      decrypt: (ciphertext) => {
        const match = /^v\d+:([\s\S]+)$/.exec(ciphertext);
        return match?.[1] ?? null;
      },
    };
    const seeded = seedAll(db, cipher);
    const before = rawSnapshot(db, seeded);
    const result = createSecretRotationService({ db, cipher }).rotate();
    expect(result).toMatchObject({
      mode: 'desktop',
      total: 10,
      rotated: 10,
      skipped: 0,
      failed: 0,
      keyId: null,
      legacyKeySynced: null,
    });
    expect(result.incompleteStores).toEqual([]);
    const after = rawSnapshot(db, seeded);
    for (const key of Object.keys(before) as RawKey[]) {
      expect(after[key]).not.toBe(before[key]);
    }
    verifyStores(db, cipher, seeded, true);
  });
});
