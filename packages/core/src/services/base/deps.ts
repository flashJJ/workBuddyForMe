/**
 * 兼容转发（v7.35 M4）：`ServiceDeps` / `ArtifactWriter` 契约已下沉到纯类型模块
 * `./service-deps`，以打破 deps ↔ 服务实现的 C1 依赖环；
 * 既有引用路径 `services/base/deps` 保持不变。
 */
export type { ArtifactWriter, ServiceDeps } from './service-deps';
