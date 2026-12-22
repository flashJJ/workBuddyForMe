/** MCP 能力目录类型与档位枚举（从 constants/mcp-presets.ts 拆出以控行数）。 */
export const MCP_CATALOG_TIERS = ['recommended', 'optional', 'credential'] as const;
export type McpCatalogTier = (typeof MCP_CATALOG_TIERS)[number];

export const MCP_CATALOG_REQUIREMENTS = ['node', 'uv', 'chrome'] as const;
export type McpCatalogRequirement = (typeof MCP_CATALOG_REQUIREMENTS)[number];

/** 安装时需要用户补的字段；安装器把 token 替换进 args / env / headers */
export interface McpCatalogField {
  token: string;
  label: string;
  placeholder: string;
  kind: 'directory' | 'text' | 'secret';
  required: boolean;
}

export interface McpCatalogEntry {
  id: string;
  /** 服务器命名空间（工具前缀 mcp:<name>:<tool>） */
  name: string;
  title: string;
  description: string;
  tier: McpCatalogTier;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  fields?: McpCatalogField[];
  /** v2.24：远程 OAuth 服务器（无静态 Headers，安装后走授权流程） */
  auth?: 'oauth';
  requires: readonly McpCatalogRequirement[];
  /** 运行 npx / uvx 所需的最低 Node 主版本（仅提示，由服务端预检） */
  nodeMinMajor?: number;
  docsUrl: string;
  license: string;
  note?: string;
}
