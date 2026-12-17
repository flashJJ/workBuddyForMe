import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@wbfm/shared/errors';
import {
  buildMotionId,
  contentPackPayloadSchema,
  validateContentPackDeclaration,
  type CapabilityManifest,
  type ContentPackPayload,
} from '@wbfm/shared/schemas';
import { DEFAULT_MOTION_CONTENT } from '@wbfm/motion';
import type { MotionService } from '../../services/media/motion-service';

/** v7.71 U6-2：统一内容包 payload 文件名固定 */
export const CONTENT_PACK_ENTRY = 'payload/content-pack.json';

export function readContentPackPayload(packDir: string): ContentPackPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(packDir, CONTENT_PACK_ENTRY), 'utf8'));
  } catch (error) {
    throw ApiError.validation(
      `内容包 payload 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = contentPackPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.validation(
      `内容包 payload 校验失败：${parsed.error.issues.map((issue) => issue.message).join('；')}`,
    );
  }
  return parsed.data;
}

/** 当前宿主已登记的统一动作 ID：内置程序化 + 动作库 VRMA（含旧 motion: 别名）。 */
export function collectRegisteredContentActions(
  motions: Pick<MotionService, 'list'>,
): Set<string> {
  const actions = new Set<string>();
  for (const motion of DEFAULT_MOTION_CONTENT.motions) actions.add(`procedural:${motion.id}`);
  for (const pose of DEFAULT_MOTION_CONTENT.poses) actions.add(`pose:${pose.id}`);
  for (const behavior of DEFAULT_MOTION_CONTENT.behaviors) actions.add(`behavior:${behavior.id}`);
  for (const asset of motions.list()) {
    actions.add(asset.canonicalId ?? `vrma:${asset.id}`);
    if (!asset.canonicalId) actions.add(`vrma:${asset.id}`);
    actions.add(buildMotionId(asset.fileRef));
  }
  return actions;
}

export function validateContentPackPayload(
  payload: ContentPackPayload,
  motions: Pick<MotionService, 'list'>,
): string[] {
  return validateContentPackDeclaration(payload, {
    actions: collectRegisteredContentActions(motions),
  });
}

/** 启用：解析 payload 并 fail-closed 校验统一动作/场景引用；伪造未登记资产整包拒绝。 */
export function enableContentPack(
  manifest: CapabilityManifest,
  packDir: string,
  deps: { motions: Pick<MotionService, 'list'> },
): string {
  const payload = readContentPackPayload(packDir);
  const errors = validateContentPackPayload(payload, deps.motions);
  if (errors.length > 0) {
    throw ApiError.validation(`内容包声明校验失败：${errors.join('；')}`);
  }
  return manifest.id;
}

/** 停用：声明由能力行状态过滤，无额外清理。 */
export function disableContentPack(): void {}
