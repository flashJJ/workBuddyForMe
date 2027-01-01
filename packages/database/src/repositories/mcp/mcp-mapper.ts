import type { McpServerConfig } from '@wbfm/shared/types';
import type { McpTransport } from '@wbfm/shared/constants';

/** v7.70 SEC-07：MCP 仓库凭据列（env/headers）的加解密契约，由 core 注入 SecretCipher */
export interface McpSecretCodec {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string | null;
}

/** 整列密文标记；旧数据（明文 JSON 对象）没有该前缀，读取时自动兼容 */
export const MCP_SECRET_VALUE_PREFIX = 'wbfm.mcp.v1:';

/** v0.6 MCP 服务器行：args/env/headers 为 JSON 文本，读取容错 */
export interface McpServerRow {
  id: string;
  transport: McpTransport;
  name: string;
  command: string;
  args: string;
  env: string;
  url: string;
  headers: string;
  enabled: number;
  created_at: string;
  updated_at: string;
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string): Record<string, string> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

/** 把 env/headers 对象加密为单列密文；空对象不含凭据，保持 '{}' 便于旧版本/轮换扫描跳过 */
export function encodeMcpSecretObject(
  value: Record<string, string>,
  codec: McpSecretCodec,
): string {
  if (Object.keys(value).length === 0) return '{}';
  return `${MCP_SECRET_VALUE_PREFIX}${codec.encrypt(JSON.stringify(value))}`;
}

function decodeJsonObject(raw: string, codec: McpSecretCodec): Record<string, string> {
  if (!raw.startsWith(MCP_SECRET_VALUE_PREFIX)) return parseJsonObject(raw);
  const plain = codec.decrypt(raw.slice(MCP_SECRET_VALUE_PREFIX.length));
  return plain === null ? {} : parseJsonObject(plain);
}

export function mapMcpServer(row: McpServerRow, codec: McpSecretCodec): McpServerConfig {
  return {
    id: row.id,
    transport: row.transport,
    name: row.name,
    command: row.command,
    args: parseJsonArray<string>(row.args),
    env: decodeJsonObject(row.env, codec),
    url: row.url,
    headers: decodeJsonObject(row.headers, codec),
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
