import { createHash } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { ApiError } from '@wbfm/shared/errors';
import {
  CAPABILITY_ENTRY_BY_KIND,
  CAPABILITY_REQUIRED_PERMISSION,
  CAPABILITY_SUPPORTED_KINDS,
  capabilityManifestSchema,
  type CapabilityKind,
  type CapabilityManifest,
} from '@wbfm/shared/schemas';
import { assertZipUncompressedBudget } from '../ingestion/office/zip-budget';

/** v2.10 能力包 ZIP 解析与校验（纯函数，服务层只做落盘与 effect） */

export const CAPABILITY_MANIFEST_FILE = 'wbfm-capability.json';

/** 能力包解压后总体积上限：上传压缩包 ≤20MB，正常文本类包远低于此值 */
export const CAPABILITY_MAX_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;

export interface ParsedCapability {
  manifest: CapabilityManifest;
  files: Record<string, Uint8Array>;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertSafePath(path: string): void {
  if (
    path.includes('\\') ||
    path.includes('\0') ||
    path.includes(':') ||
    path.startsWith('/') ||
    path.split('/').includes('..')
  ) {
    throw ApiError.validation(`能力包包含非法路径：${path}`);
  }
}

export function parseCapabilityZip(
  buffer: Uint8Array,
  maxUncompressedBytes: number = CAPABILITY_MAX_UNCOMPRESSED_BYTES,
): ParsedCapability {
  // 解压前先按中央目录核对总体积：能力包同样可能被做成压缩炸弹
  assertZipUncompressedBudget(buffer, maxUncompressedBytes, '能力包');
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(buffer);
  } catch {
    throw ApiError.validation('能力包不是有效的 ZIP');
  }

  const manifestRaw = files[CAPABILITY_MANIFEST_FILE];
  if (!manifestRaw) throw ApiError.validation(`缺少 ${CAPABILITY_MANIFEST_FILE}`);

  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(manifestRaw));
  } catch {
    throw ApiError.validation(`${CAPABILITY_MANIFEST_FILE} 不是合法 JSON`);
  }
  // v7.71 U6-2：越权桌面 capability 默认拒绝（即使未来扩展权限枚举也不得经由清单放行）
  const rawPermissions = raw && typeof raw === 'object'
    ? (raw as { permissions?: unknown }).permissions
    : undefined;
  if (Array.isArray(rawPermissions)) {
    const forbidden = rawPermissions.find(
      (item) => typeof item === 'string' && /^desktop[:.-]/i.test(item),
    );
    if (forbidden) throw ApiError.validation(`能力包不允许声明桌面能力：${String(forbidden)}`);
  }
  const parsed = capabilityManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.validation(
      `能力包清单校验失败：${parsed.error.issues.map((i) => i.message).join('；')}`,
    );
  }
  const manifest = parsed.data;

  if (!CAPABILITY_SUPPORTED_KINDS.includes(manifest.kind)) {
    throw ApiError.validation(`该能力类型尚未接入：${manifest.kind}`);
  }
  const required = CAPABILITY_REQUIRED_PERMISSION[manifest.kind];
  if (!manifest.permissions.includes(required)) {
    throw ApiError.validation(`缺少必需权限：${required}`);
  }
  if (manifest.entry !== CAPABILITY_ENTRY_BY_KIND[manifest.kind]) {
    throw ApiError.validation(
      `${manifest.kind} 能力包的 entry 必须为 ${CAPABILITY_ENTRY_BY_KIND[manifest.kind]}`,
    );
  }

  for (const key of Object.keys(files)) {
    if (key === CAPABILITY_MANIFEST_FILE) continue;
    assertSafePath(key);
    if (!key.startsWith('payload/')) {
      throw ApiError.validation(`能力包根目录只允许 ${CAPABILITY_MANIFEST_FILE} 与 payload/**`);
    }
  }

  const payloadFiles = Object.keys(files).filter(
    (key) => key.startsWith('payload/') && !key.endsWith('/'),
  );
  if (!payloadFiles.includes(manifest.entry)) {
    throw ApiError.validation(`entry 指向的文件不存在：${manifest.entry}`);
  }
  for (const file of payloadFiles) {
    const expected = manifest.checksums[file];
    if (!expected) throw ApiError.validation(`checksums 缺少文件：${file}`);
    if (sha256(files[file]!) !== expected) {
      throw ApiError.validation(`校验和不匹配：${file}`);
    }
  }
  const extra = Object.keys(manifest.checksums).filter((file) => !payloadFiles.includes(file));
  if (extra.length > 0) throw ApiError.validation(`checksums 声明了不存在的文件：${extra.join(', ')}`);

  const entryLimit = ENTRY_SIZE_LIMITS[manifest.kind];
  if (entryLimit && files[manifest.entry]!.byteLength > entryLimit) {
    throw ApiError.validation(`entry 文件超过大小上限：${manifest.entry}`);
  }
  if (manifest.kind === 'pet-action') {
    for (const file of payloadFiles) {
      if (file.toLowerCase().endsWith('.vrma') && files[file]!.byteLength > MOTION_MAX_BYTES) {
        throw ApiError.validation(`动作文件超过 10MB 上限：${file}`);
      }
    }
  }

  return { manifest, files };
}

/** 每类 payload 主文件的体积上限（VRMA 单独按动作文件上限） */
const ENTRY_SIZE_LIMITS: Partial<Record<CapabilityKind, number>> = {
  workflow: 256 * 1024,
  'pet-action': 32 * 1024,
  'motion-pack': 256 * 1024,
  'scene-pack': 512 * 1024,
  'content-pack': 256 * 1024,
  'prop-pack': 64 * 1024,
};

const MOTION_MAX_BYTES = 10 * 1024 * 1024;
