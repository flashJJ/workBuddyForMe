/** .wbfm-pack 条目校验 helper（从 pack-inspect.ts 外提，守 260 行预警） */
import { parseCharacterCard } from '@wbfm/shared/character-card';
import {
  PACK_BACKGROUND_MAX_BYTES,
  PACK_CARD_MAX_BYTES,
  PACK_SCENE_MAX_BYTES,
} from '@wbfm/shared/schemas';
import { imageKindFromExt, sniffForbiddenPayload, sniffImage } from './pack-magic';
import { packSceneFileSchema, type PackPreviewEntry } from './pack-types';

export interface InspectContext {
  existingCardNames: Set<string>;
  existingSceneNames: Set<string>;
}

export function decodeUtf8NoBom(buf: Uint8Array, label: string): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new Error(`${label} 不允许 UTF-8 BOM`);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(buf);
}

export function tryParseScene(
  buf: Uint8Array,
  path: string,
): { ok: true; name: string; bgPath: string | null } | { ok: false } {
  try {
    const json = JSON.parse(decodeUtf8NoBom(buf, path)) as unknown;
    const result = packSceneFileSchema.safeParse(json);
    if (!result.success) return { ok: false };
    const bg = result.data.payload.background;
    const bgPath = bg.type === 'image' && bg.fileRef ? bg.fileRef : null;
    return { ok: true, name: result.data.name, bgPath };
  } catch {
    return { ok: false };
  }
}

export function validateCard(
  path: string,
  buf: Uint8Array,
  ctx: InspectContext,
): PackPreviewEntry {
  const errors: string[] = [];
  let name = path;
  if (buf.byteLength > PACK_CARD_MAX_BYTES) {
    errors.push(`卡片超过 ${PACK_CARD_MAX_BYTES / 1024}KB 上限`);
  }
  const forbidden = sniffForbiddenPayload(buf);
  if (forbidden) errors.push(`夹带${forbidden}二进制`);
  let raw = '';
  try {
    raw = decodeUtf8NoBom(buf, path);
    const result = parseCharacterCard(raw);
    if (!result.ok) {
      errors.push(...result.errors.map((d) => `行 ${d.line ?? '?'}：${d.message}`));
    } else {
      name = result.card.name;
    }
  } catch (error) {
    errors.push((error as Error).message);
  }
  const conflict = name !== path && ctx.existingCardNames.has(name);
  return {
    kind: 'characterCard',
    path,
    name,
    sizeBytes: buf.byteLength,
    valid: errors.length === 0,
    errors,
    conflict,
    referencedBy: [],
  };
}

export function validateScene(
  path: string,
  buf: Uint8Array,
  ctx: InspectContext,
  parsedScene: { name: string; bgPath: string | null } | null,
  declaredBg: Set<string>,
): PackPreviewEntry {
  const errors: string[] = [];
  let name = path;
  if (buf.byteLength > PACK_SCENE_MAX_BYTES) {
    errors.push(`场景 JSON 超过 ${PACK_SCENE_MAX_BYTES / 1024}KB 上限`);
  }
  const forbidden = sniffForbiddenPayload(buf);
  if (forbidden) errors.push(`夹带${forbidden}二进制`);
  if (!parsedScene) {
    try {
      decodeUtf8NoBom(buf, path);
    } catch (error) {
      errors.push((error as Error).message);
    }
    errors.push('场景 JSON 不符合舞台场景契约（name + payload）');
  } else {
    name = parsedScene.name;
    if (parsedScene.bgPath && !declaredBg.has(parsedScene.bgPath)) {
      errors.push(`引用的背景图未包含在包内：${parsedScene.bgPath}`);
    }
  }
  const conflict = name !== path && ctx.existingSceneNames.has(name);
  return {
    kind: 'stageScene',
    path,
    name,
    sizeBytes: buf.byteLength,
    valid: errors.length === 0,
    errors,
    conflict,
    referencedBy: [],
  };
}

export function validateBackground(
  path: string,
  buf: Uint8Array,
  referencedBy: string[],
): PackPreviewEntry {
  const errors: string[] = [];
  if (buf.byteLength > PACK_BACKGROUND_MAX_BYTES) {
    errors.push(`背景图超过 ${PACK_BACKGROUND_MAX_BYTES / 1024 / 1024}MB 单条目上限`);
  }
  const expectKind = imageKindFromExt(path);
  const realKind = sniffImage(buf);
  if (!realKind) {
    const forbidden = sniffForbiddenPayload(buf);
    errors.push(forbidden ? `伪装成图片的${forbidden}文件（以魔数为准）` : '不是真实图片（魔数校验失败）');
  } else if (expectKind && realKind !== expectKind) {
    errors.push(`扩展名与真实图片类型不符（实际为 ${realKind}）`);
  }
  return {
    kind: 'stageBackground',
    path,
    name: path.slice('backgrounds/'.length),
    sizeBytes: buf.byteLength,
    valid: errors.length === 0,
    errors,
    conflict: false,
    referencedBy,
  };
}
