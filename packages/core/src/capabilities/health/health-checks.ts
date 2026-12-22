/** 能力包健康检查 helper（从 capabilities/health.ts 外提，守 260 行预警） */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CapabilityEffectDeps } from '../effects/index';
import {
  readContentPackPayload,
  validateContentPackPayload,
} from '../effects/content-pack';
import type {
  CapabilityHealthIssue,
  CapabilityManifest,
  CapabilityView,
} from '@wbfm/shared/schemas';

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function issue(
  code: CapabilityHealthIssue['code'],
  severity: CapabilityHealthIssue['severity'],
  message: string,
  detail?: string,
): CapabilityHealthIssue {
  return { code, severity, message, detail };
}

/** 递归列出相对路径（统一正斜杠，与清单 checksums 一致） */
function walkFiles(root: string, prefix = ''): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(root, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, relative));
    else if (entry.isFile()) out.push(relative);
  }
  return out;
}

export function checkChecksums(packDir: string, manifest: CapabilityManifest): CapabilityHealthIssue[] {
  const issues: CapabilityHealthIssue[] = [];
  for (const [relative, expected] of Object.entries(manifest.checksums)) {
    const target = join(packDir, ...relative.split('/'));
    if (!existsSync(target)) {
      issues.push(
        issue('checksum_mismatch', 'error', `payload 文件缺失：${relative}`, relative),
      );
      continue;
    }
    const actual = sha256(readFileSync(target));
    if (actual !== expected) {
      issues.push(
        issue('checksum_mismatch', 'error', `payload 校验和不匹配：${relative}`, relative),
      );
    }
  }
  const payloadFiles = walkFiles(join(packDir, 'payload'), 'payload');
  for (const relative of payloadFiles) {
    if (!(relative in manifest.checksums)) {
      issues.push(
        issue('payload_extra_file', 'warn', `payload 存在未登记文件：${relative}`, relative),
      );
    }
  }
  return issues;
}

export function checkEffect(
  view: CapabilityView,
  manifest: CapabilityManifest,
  effects: CapabilityEffectDeps,
  packDir: string,
): CapabilityHealthIssue[] {
  if (view.status !== 'enabled') return [];
  const ref = view.effectRef;
  if (!ref) return [issue('effect_missing', 'error', '包已启用但未记录 effect 句柄')];

  if (manifest.kind === 'content-pack') {
    try {
      const payload = readContentPackPayload(packDir);
      const errors = validateContentPackPayload(payload, effects.motions);
      if (errors.length > 0) {
        return [
          issue('content_missing', 'error', `内容包声明缺失能力：${errors.join('；')}`),
        ];
      }
    } catch (error) {
      return [
        issue(
          'content_missing',
          'error',
          '内容包声明无法解析',
          error instanceof Error ? error.message : String(error),
        ),
      ];
    }
  }

  if (manifest.kind === 'skill') {
    const listed = effects.skills.list().some((item) => item.name === ref);
    const dirExists = existsSync(join(effects.skillsDir, ref));
    if (!listed || !dirExists) {
      return [issue('effect_missing', 'error', `技能不存在：${ref}`, ref)];
    }
  }
  if (manifest.kind === 'mcp') {
    if (!effects.mcp.getServerInfos().some((item) => item.id === ref)) {
      return [issue('effect_missing', 'error', `MCP 服务器不存在：${ref}`, ref)];
    }
  }
  if (manifest.kind === 'workflow') {
    const workflow = effects.workflows.getWorkflow(ref);
    if (!workflow) return [issue('effect_missing', 'error', `工作流不存在：${ref}`, ref)];
    // v2.14：有生产版本时，草稿编辑不视为能力包失效
    if (workflow.status === 'disabled' || (workflow.publishedVersion === null && workflow.status !== 'published')) {
      return [
        issue(
          'effect_status_mismatch',
          'error',
          `包已启用但工作流状态为 ${workflow.status}`,
          ref,
        ),
      ];
    }
  }
  if (manifest.kind === 'pet-action') {
    const motion = effects.motions.get(ref);
    if (!motion) return [issue('effect_missing', 'error', `动作资产不存在：${ref}`, ref)];
    try {
      effects.motions.readFile(motion.fileRef);
    } catch {
      return [
        issue('effect_missing', 'error', `动作文件缺失：${motion.fileRef}`, motion.fileRef),
      ];
    }
  }
  if (manifest.kind === 'event-script') {
    const script = effects.eventScripts.get(ref);
    if (!script) return [issue('effect_missing', 'error', `剧本不存在：${ref}`, ref)];
    if (!script.enabled) {
      return [issue('effect_status_mismatch', 'error', '包已启用但剧本处于停用状态', ref)];
    }
  }
  if (manifest.kind === 'report-widget') {
    if (!effects.reportWidgets.get(ref)) {
      return [issue('effect_missing', 'error', `报告卡片不存在：${ref}`, ref)];
    }
  }
  return [];
}
