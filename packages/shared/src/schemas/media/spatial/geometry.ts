import { z } from 'zod';

/** v7.7：空间坐标与显示几何；只描述数据，不依赖 Electron/Three。 */

export const SPATIAL_COORDINATE_SPACES = [
  'physicalGlobal',
  'physicalInDisplay',
  'dipGlobal',
  'image',
] as const;
export type SpatialCoordinateSpace = (typeof SPATIAL_COORDINATE_SPACES)[number];

const finiteNumber = z.number().finite();
const integer = finiteNumber.int().max(Number.MAX_SAFE_INTEGER);
const id = z.string().trim().min(1).max(160);
export const coordinateSpaceVersionSchema = integer.nonnegative();
export type CoordinateSpaceVersion = z.infer<typeof coordinateSpaceVersionSchema>;

const coordinateMetadata = {
  displayId: id,
  scaleFactor: finiteNumber.positive().max(8),
  geometryVersion: coordinateSpaceVersionSchema,
  observedAt: integer.nonnegative(),
};

const imageSourceSchema = z.object({
  x: finiteNumber,
  y: finiteNumber,
  width: finiteNumber.positive(),
  height: finiteNumber.positive(),
}).strict();

const imageMetadata = {
  imageWidth: integer.positive(),
  imageHeight: integer.positive(),
  /** 成品图对应的显示器内物理源区域；原点不是虚拟桌面全局原点。 */
  sourceRect: imageSourceSchema,
};
export interface ImageCoordinateMetadata {
  imageWidth: number;
  imageHeight: number;
  sourceRect: { x: number; y: number; width: number; height: number };
}

const pointShape = { x: finiteNumber, y: finiteNumber };
const rectShape = {
  x: finiteNumber,
  y: finiteNumber,
  width: finiteNumber.positive(),
  height: finiteNumber.positive(),
};

/** 四类坐标分别校验；image 必须带来源裁剪与成品尺寸，禁止套用 DIP 乘数。 */
export const spatialPointSchema = z.discriminatedUnion('space', [
  z.object({ ...coordinateMetadata, ...pointShape, space: z.literal('physicalGlobal') }).strict(),
  z.object({ ...coordinateMetadata, ...pointShape, space: z.literal('physicalInDisplay') }).strict(),
  z.object({ ...coordinateMetadata, ...pointShape, space: z.literal('dipGlobal') }).strict(),
  z.object({ ...coordinateMetadata, ...pointShape, ...imageMetadata, space: z.literal('image') }).strict(),
]);
export type SpatialPoint = z.infer<typeof spatialPointSchema>;
export const screenPointSchema = spatialPointSchema;
export type ScreenPoint = SpatialPoint;

export const spatialRectSchema = z.discriminatedUnion('space', [
  z.object({ ...coordinateMetadata, ...rectShape, space: z.literal('physicalGlobal') }).strict(),
  z.object({ ...coordinateMetadata, ...rectShape, space: z.literal('physicalInDisplay') }).strict(),
  z.object({ ...coordinateMetadata, ...rectShape, space: z.literal('dipGlobal') }).strict(),
  z.object({ ...coordinateMetadata, ...rectShape, ...imageMetadata, space: z.literal('image') }).strict(),
]);
export type SpatialRect = z.infer<typeof spatialRectSchema>;
export const screenRectSchema = spatialRectSchema;
export type ScreenRect = SpatialRect;

export const displayBoundsSchema = z.object({
  x: finiteNumber,
  y: finiteNumber,
  width: finiteNumber.positive(),
  height: finiteNumber.positive(),
}).strict();
export type DisplayBounds = z.infer<typeof displayBoundsSchema>;

export const displayGeometrySchema = z.object({
  displayId: id,
  geometryVersion: coordinateSpaceVersionSchema,
  scaleFactor: finiteNumber.positive().max(8),
  /** 虚拟桌面物理原点；副屏允许负坐标。 */
  boundsPhysical: displayBoundsSchema,
  workAreaPhysical: displayBoundsSchema,
  /** Electron/OS 语义下的 DIP 全局 bounds；不得与物理全局原点混用。 */
  boundsDip: displayBoundsSchema,
  isPrimary: z.boolean(),
  observedAt: integer.nonnegative(),
}).strict();
export type DisplayGeometry = z.infer<typeof displayGeometrySchema>;

export const displayGeometrySnapshotSchema = z.object({
  geometryVersion: coordinateSpaceVersionSchema,
  displays: z.array(displayGeometrySchema).min(1).max(16),
  observedAt: integer.nonnegative(),
}).strict().superRefine((value, ctx) => {
  const ids = new Set<string>();
  value.displays.forEach((display, index) => {
    if (display.geometryVersion !== value.geometryVersion) {
      ctx.addIssue({ code: 'custom', path: ['displays', index, 'geometryVersion'], message: 'display version mismatch' });
    }
    if (ids.has(display.displayId)) {
      ctx.addIssue({ code: 'custom', path: ['displays', index, 'displayId'], message: 'duplicate displayId' });
    }
    ids.add(display.displayId);
  });
});
export type DisplayGeometrySnapshot = z.infer<typeof displayGeometrySnapshotSchema>;
