/** U3-2/A2：统一动作目录纯投影；不负责 DB/API、文件读取或播放。 */
export * from './types';
export * from './constants';
export * from './normalize';
export * from './descriptors';
export * from './playability';
export * from './identity';
export * from './stats';
export * from './legacy';
export { resolveCatalogRig, type CatalogRigSource, type CatalogRigResolution } from './rig-source';
export {
  projectUnifiedMotionCatalog,
  findCatalogReferences,
  resolveCatalogReference,
} from './project';
