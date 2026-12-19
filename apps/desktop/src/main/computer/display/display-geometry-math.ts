/**
 * v7.7 坐标换算入口（v7.10 Task 3 外迁至 shared 单一实现，本文件仅兼容重导出）。
 */
export {
  DisplayGeometryError,
  assertGeometry,
  physicalGlobalToDisplay,
  physicalDisplayToGlobal,
  physicalGlobalToDipGlobal,
  dipGlobalToPhysicalGlobal,
  imageToPhysicalDisplay,
  physicalDisplayToImage,
  convertPoint,
  convertRect,
  makeSpatialPoint,
  makeSpatialRect,
  type Point,
  type Rect,
  type ImageMapping,
  type GeometryErrorCode,
} from '@wbfm/shared/schemas';
