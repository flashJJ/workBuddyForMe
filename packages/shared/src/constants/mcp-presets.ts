/**
 * v2.24：MCP 能力目录（推荐 / 可选 / 需凭证三档）。
 *
 * 与旧版「预置服务器」的区别：
 * - 显式声明运行依赖（Node / uv / Chrome）与最低 Node 主版本，安装前可预检；
 * - 参数用 {{token}} 占位，安装时由用户填目录或密钥，不再写死 D:/docs；
 * - 远程服务器走 http + headers，stdio 服务器兼容 Windows 的 npx.cmd 包装。
 */
import type { McpCatalogEntry, McpCatalogTier } from './mcp-catalog/types';
import { MCP_CATALOG } from './mcp-catalog/entries';

export * from './mcp-catalog/types';
export { MCP_CATALOG };

/** 按档位筛选（推荐档优先展示） */
export function catalogByTier(tier: McpCatalogTier): McpCatalogEntry[] {
  return MCP_CATALOG.filter((entry) => entry.tier === tier);
}

/** 目录项是否必填字段齐全 */
export function missingCatalogFields(entry: McpCatalogEntry, values: Record<string, string>): string[] {
  return (entry.fields ?? [])
    .filter((field) => field.required && !(values[field.token] ?? '').trim())
    .map((field) => field.label);
}
