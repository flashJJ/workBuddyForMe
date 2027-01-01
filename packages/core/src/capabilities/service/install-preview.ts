import { createHash } from 'node:crypto';
import { strFromU8 } from 'fflate';
import {
  isCapabilityInstallConfirmKind,
  type CapabilityInstallPreview,
  type CapabilityManifest,
  type CapabilityPreviewSecretEntry,
} from '@wbfm/shared/schemas';
import { verifyCapabilitySignature } from '../signature';
import { parseMcpEntryValue, parseSkillManifestValue } from '../effects/skill-mcp';
import type { SignatureContext } from './capability-support';

/**
 * v7.70 SEC-02：能力包安装预览（纯函数）。
 * - 只读解析 ZIP，不落盘、不创建 effect、不启动 MCP 进程；
 * - 高危类型返回可执行面（command/args/env/url/headers）与 ZIP 指纹；
 * - env/headers 中疑似密钥的值只在安装确认弹窗里打码展示。
 */

const SENSITIVE_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|COOKIE)/i;
const MAX_PLAIN_VALUE = 200;

export function capabilityFingerprint(buffer: Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function maskPreviewValue(
  name: string,
  value: string,
): CapabilityPreviewSecretEntry {
  if (SENSITIVE_NAME.test(name)) {
    return { name, value: value.length > 0 ? '******' : '', sensitive: true };
  }
  return {
    name,
    value: value.length > MAX_PLAIN_VALUE ? `${value.slice(0, MAX_PLAIN_VALUE)}…` : value,
    sensitive: false,
  };
}

function secretEntries(record: Record<string, string> | undefined): CapabilityPreviewSecretEntry[] {
  return Object.entries(record ?? {}).map(([name, value]) => maskPreviewValue(name, value));
}

function readEntryJson(files: Record<string, Uint8Array>, entry: string): unknown {
  const raw = files[entry];
  if (!raw) throw new Error(`能力包缺少 entry：${entry}`);
  return JSON.parse(strFromU8(raw));
}

export function buildInstallPreview(
  manifest: CapabilityManifest,
  files: Record<string, Uint8Array>,
  buffer: Uint8Array,
  context: SignatureContext,
): CapabilityInstallPreview {
  const signatureStatus =
    context.policy === 'off'
      ? 'unchecked'
      : verifyCapabilitySignature(manifest, context.keys).status;
  const preview: CapabilityInstallPreview = {
    id: manifest.id,
    version: manifest.version,
    kind: manifest.kind,
    name: manifest.name,
    description: manifest.description,
    permissions: manifest.permissions,
    ...(manifest.coreVersion ? { coreVersion: manifest.coreVersion } : {}),
    dependencies: manifest.dependencies,
    signatureStatus,
    ...(manifest.signatureKeyId ? { signatureKeyId: manifest.signatureKeyId } : {}),
    fingerprint: capabilityFingerprint(buffer),
    requiresConfirmation: isCapabilityInstallConfirmKind(manifest.kind),
    payloadFiles: Object.keys(files)
      .filter((key) => key.startsWith('payload/') && !key.endsWith('/'))
      .sort(),
  };

  if (manifest.kind === 'mcp') {
    // 预览即校验 MCP 配置：配置非法时在用户确认前就失败，且不会创建服务器。
    const config = parseMcpEntryValue(readEntryJson(files, manifest.entry));
    preview.mcp = {
      transport: config.transport,
      ...(config.command ? { command: config.command } : {}),
      args: config.args ?? [],
      env: secretEntries(config.env),
      ...(config.url ? { url: config.url } : {}),
      headers: secretEntries(config.headers),
    };
  }

  if (manifest.kind === 'skill') {
    // 安装不再自动启用；仍在预览/安装阶段校验技能清单，避免坏配置落到“已停用”。
    parseSkillManifestValue(readEntryJson(files, manifest.entry));
  }

  return preview;
}
