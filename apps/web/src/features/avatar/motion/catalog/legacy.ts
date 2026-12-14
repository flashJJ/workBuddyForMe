import { buildMotionId, parseMotionId } from '@wbfm/shared/schemas';
import { resolveCatalogReference } from './project';
import type { UnifiedMotionCatalog, UnifiedMotionCatalogEntry } from './types';

/** 与 media/motion-asset 的旧规则保持一致：只接受 `motion:<fileRef>`。 */
export function parseLegacyMotionId(id: string | null | undefined): string | null {
  return parseMotionId(id);
}

export function legacyMotionId(fileRef: string): string {
  return buildMotionId(fileRef);
}

/**
 * 旧 `motion:<fileRef>`、`motion.nod` 或显式别名均可查找。
 * 多个不同文件共享同一 ID 时返回 undefined，调用方必须用 catalogKey/指纹消歧。
 */
export function resolveLegacyCatalogId(
  catalog: Pick<UnifiedMotionCatalog, 'entries'>,
  id: string | null | undefined,
): UnifiedMotionCatalogEntry | undefined {
  if (!id) return undefined;
  return resolveCatalogReference(catalog, id);
}
