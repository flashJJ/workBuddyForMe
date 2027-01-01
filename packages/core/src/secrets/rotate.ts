import { ApiError } from '@wbfm/shared/errors';
import type { SecretRotationResult } from '@wbfm/shared/schemas';
import type { DatabaseInstance } from '@wbfm/database';
import type { SecretCipher } from './cipher';
import {
  createProtectedSecretStores,
  type ProtectedSecretStoreName,
  type RotatableSecretEntry,
} from './protected-stores';

/**
 * SEC-06：凭证轮换覆盖全部受 SecretCipher 保护的存储。
 * - providers.api_key_cipher、search-credentials（Brave/Tavily）、voice-cloud-credentials
 *   （secretId/secretKey）、mcp-oauth-token:* 与 mcp-oauth-pending:*、flow-webhook
 *   （workflow_triggers.secret_cipher）、mcp-servers（mcp_servers.env/headers）；
 * - 先解密全部可解密条目，再轮换 Web 主密钥，最后逐条重加密写回；
 * - 单条解密失败计入 skipped（坏密文保留），单条加密/写回失败计入 failed（旧密文保留）；
 * - Web 仅在 failed=0 时裁剪 keyring 并同步旧 master.key；failed>0 时保留新旧 key，
 *   否则旧 key 写入但未重封装的密文在裁剪后将不可解。
 */
export interface SecretRotationStoreResult {
  store: ProtectedSecretStoreName;
  total: number;
  rotated: number;
  skipped: number;
  failed: number;
  /** 未重封装条目的安全定位标识（`store:id`，不含明文/密文），用于排查与审计 */
  skippedEntries: string[];
  failedEntries: string[];
}

export interface SecretRotationOutcome extends SecretRotationResult {
  /**
   * 本次覆盖的全部受保护存储明细；聚合计数 total/rotated/skipped/failed 为各存储之和。
   * 按密文条目计数（搜索凭据、语音凭据按加密字段各计 1 条）；skippedProviders/failedProviders
   * 仍只包含 Provider id，以兼容既有 API。
   */
  stores: SecretRotationStoreResult[];
  /** 存在 skipped/failed 条目的存储；全部条目重封装成功时为空数组 */
  incompleteStores: ProtectedSecretStoreName[];
}

export interface SecretRotationService {
  rotate(): SecretRotationOutcome;
}

interface PlannedEntry {
  store: ProtectedSecretStoreName;
  entry: RotatableSecretEntry;
  plain: string | null;
}

function decryptOrNull(cipher: SecretCipher, ciphertext: string): string | null {
  try {
    return cipher.decrypt(ciphertext);
  } catch {
    return null;
  }
}

export function createSecretRotationService({
  db,
  cipher,
}: {
  db: DatabaseInstance;
  cipher: SecretCipher;
}): SecretRotationService {
  return {
    rotate() {
      if (cipher.isAvailable && !cipher.isAvailable()) {
        throw new ApiError('SECRET_ROTATION_UNAVAILABLE', '凭证加密能力不可用');
      }

      const planned: PlannedEntry[] = [];
      const storeTotals = new Map<ProtectedSecretStoreName, number>();
      for (const store of createProtectedSecretStores(db)) {
        let entries: RotatableSecretEntry[];
        try {
          entries = store.entries();
        } catch (error) {
          throw new ApiError(
            'SECRET_ROTATION_FAILED',
            `读取待轮换密文失败（${store.name}）：${error instanceof Error ? error.message : String(error)}`,
          );
        }
        storeTotals.set(store.name, entries.length);
        for (const entry of entries) {
          planned.push({
            store: store.name,
            entry,
            plain: decryptOrNull(cipher, entry.ciphertext),
          });
        }
      }

      const mode = cipher.mode ?? 'web';
      let keyId: string | null = null;
      if (mode === 'web' && cipher.rotateKey) {
        try {
          keyId = cipher.rotateKey();
        } catch (error) {
          throw new ApiError(
            'SECRET_ROTATION_FAILED',
            `主密钥轮换失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      const rotatedByStore = new Map<ProtectedSecretStoreName, number>();
      const skippedEntries: PlannedEntry[] = [];
      const failedEntries: PlannedEntry[] = [];
      for (const item of planned) {
        if (item.plain === null) {
          skippedEntries.push(item);
          continue;
        }
        try {
          const next = cipher.encrypt(item.plain);
          item.entry.write(next);
          rotatedByStore.set(item.store, (rotatedByStore.get(item.store) ?? 0) + 1);
        } catch {
          failedEntries.push(item);
        }
      }

      let legacyKeySynced: boolean | null = null;
      if (mode === 'web') {
        try {
          cipher.finalizeKeyRotation?.(failedEntries.length === 0);
        } catch {
          /* 裁剪失败不影响解密：keyring 仍保留 fallback，下次轮换可再裁剪 */
        }
        legacyKeySynced = failedEntries.length === 0 ? Boolean(cipher.syncLegacyKey?.()) : false;
      }

      const stores: SecretRotationStoreResult[] = [];
      for (const [store, total] of storeTotals) {
        const storeSkipped = skippedEntries.filter((item) => item.store === store);
        const storeFailed = failedEntries.filter((item) => item.store === store);
        stores.push({
          store,
          total,
          rotated: rotatedByStore.get(store) ?? 0,
          skipped: storeSkipped.length,
          failed: storeFailed.length,
          skippedEntries: storeSkipped.map((item) => `${store}:${item.entry.id}`),
          failedEntries: storeFailed.map((item) => `${store}:${item.entry.id}`),
        });
      }

      return {
        mode,
        total: planned.length,
        rotated: planned.length - skippedEntries.length - failedEntries.length,
        skipped: skippedEntries.length,
        failed: failedEntries.length,
        skippedProviders: skippedEntries
          .filter((item) => item.store === 'providers')
          .map((item) => item.entry.id),
        failedProviders: failedEntries
          .filter((item) => item.store === 'providers')
          .map((item) => item.entry.id),
        keyId,
        legacyKeySynced,
        stores,
        incompleteStores: stores
          .filter((item) => item.skipped > 0 || item.failed > 0)
          .map((item) => item.store),
      };
    },
  };
}
