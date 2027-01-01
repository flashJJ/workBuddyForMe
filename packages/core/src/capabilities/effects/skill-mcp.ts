import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ApiError } from '@wbfm/shared/errors';
import { MCP_SERVER_NAME_MAX, MCP_SERVER_NAME_PATTERN } from '@wbfm/shared/constants';
import { skillManifestSchema, type CapabilityManifest } from '@wbfm/shared/schemas';
import type { SkillService } from '../../skills/skill-service';

const mcpEntrySchema = z
  .object({
    // v7.70：与 API 创建共用命名空间校验，禁止冒号等字符破坏 mcp:<server>:<tool> 解析
    name: z
      .string()
      .trim()
      .min(1, '名称不能为空')
      .max(MCP_SERVER_NAME_MAX, `名称最长 ${MCP_SERVER_NAME_MAX} 字符`)
      .regex(MCP_SERVER_NAME_PATTERN, '仅允许字母/数字/下划线/中划线，且以字母或数字开头'),
    transport: z.enum(['stdio', 'http']),
    command: z.string().trim().min(1).optional(),
    args: z.array(z.string()).max(50).optional(),
    env: z.record(z.string(), z.string()).optional(),
    url: z.string().trim().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    enabled: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.transport === 'stdio' && !value.command) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'stdio 服务器必须提供 command' });
    }
    if (value.transport === 'http' && !value.url) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'http 服务器必须提供 url' });
    }
  });

export interface SkillEffectDeps {
  skills: SkillService;
  skillsDir: string;
}

export interface McpEffectDeps {
  mcp: {
    createServer: (input: z.infer<typeof mcpEntrySchema>) => { id: string };
    removeServer: (id: string) => void;
  };
}

function readEntry(packDir: string, entry: string): string {
  return readFileSync(join(packDir, entry), 'utf8');
}

/** v7.70 SEC-02：纯值校验技能清单；安装/预览与 enable 共用同一套 schema。 */
export function parseSkillManifestValue(raw: unknown) {
  const parsed = skillManifestSchema.safeParse(
    raw,
  );
  if (!parsed.success) {
    throw ApiError.validation(
      `技能清单校验失败：${parsed.error.issues.map((issue) => issue.message).join('；')}`,
    );
  }
  return parsed.data;
}

function parseSkillManifest(packDir: string) {
  return parseSkillManifestValue(JSON.parse(readEntry(packDir, 'payload/skill.json')));
}

/** v2.12：升级预检读取技能名（用于排除旧技能自身的目录冲突） */
export function readSkillName(packDir: string): string {
  return parseSkillManifest(packDir).name;
}

export type McpEntryConfig = z.infer<typeof mcpEntrySchema>;

/** v7.70 SEC-02：纯值校验 MCP 配置（预览与安装、enable 共用）。 */
export function parseMcpEntryValue(raw: unknown): McpEntryConfig {
  const parsed = mcpEntrySchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.validation(
      `MCP 配置校验失败：${parsed.error.issues.map((issue) => issue.message).join('；')}`,
    );
  }
  return parsed.data;
}

/** v7.70 SEC-02：安装前校验 MCP 配置（不创建服务器）；导出供安装/预览复用。 */
export function parseMcpEntry(packDir: string, manifest: CapabilityManifest): McpEntryConfig {
  return parseMcpEntryValue(JSON.parse(readEntry(packDir, manifest.entry)));
}

/** v2.12：升级预检读取 MCP 服务器名（名称唯一，冲突需在 disable 前发现） */
export function readMcpServerName(packDir: string, manifest: CapabilityManifest): string {
  return parseMcpEntry(packDir, manifest).name;
}

export function enableSkill(packDir: string, deps: SkillEffectDeps): string {
  const name = parseSkillManifest(packDir).name;
  const target = join(deps.skillsDir, name);
  if (existsSync(target)) throw ApiError.conflict(`技能目录已存在：${name}`);
  cpSync(join(packDir, 'payload'), target, { recursive: true });
  deps.skills.reconcile();
  return name;
}

export function disableSkill(effectRef: string, deps: SkillEffectDeps): void {
  const target = join(deps.skillsDir, effectRef);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  deps.skills.reconcile();
  const state = deps.skills.list().find((item) => item.name === effectRef);
  if (state) deps.skills.remove(state.id);
}

export function enableMcp(
  packDir: string,
  manifest: CapabilityManifest,
  deps: McpEffectDeps,
): string {
  const server = deps.mcp.createServer(parseMcpEntry(packDir, manifest));
  return server.id;
}

export function disableMcp(effectRef: string, deps: McpEffectDeps): void {
  try {
    deps.mcp.removeServer(effectRef);
  } catch {
    /* 已不存在视为已撤销 */
  }
}
