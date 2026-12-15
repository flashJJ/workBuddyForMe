/**
 * v6.3：桌宠能力子域入口（清单构建 + 表演桥）。
 *
 * 服务端路由 / 容器只从这里引用，避免跨域深引用 feature 内部文件。
 */
export { getPetCapabilityManifest, sceneDurationMs, scenePropIds } from './manifest';
export { withCatalogMotions } from './dynamic-manifest';
export {
  buildRigScopedPetManifest,
  getCurrentPetCapabilityManifest,
  type MotionManifestSource,
} from './server-manifest';
export { createPetPerformanceBridge } from './performance-bridge';
export { createPetServerBridge } from './server-bridge';
