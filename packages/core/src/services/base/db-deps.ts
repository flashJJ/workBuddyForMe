import type { DatabaseInstance } from '@wbfm/database';

/**
 * v7.35 M4：仅需数据库实例的服务依赖最小形状。
 * 供 permission / session-log / skills / skill-version / work-plan 等不反向依赖 ServiceDeps 的服务使用，
 * 以打破 service-deps ↔ 服务实现的 C1 依赖环；完整 ServiceDeps 结构上可直接传入。
 */
export interface DbDeps {
  db: DatabaseInstance;
  /** 兼容既有调用方按完整 ServiceDeps 字面量传入（这些服务本身不读取 cipher） */
  cipher?: unknown;
}
