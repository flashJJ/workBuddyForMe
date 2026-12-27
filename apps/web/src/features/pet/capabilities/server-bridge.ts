/** 服务端容器的 pet 工具桥装配；与动作服务复用同一数据库连接。 */
import type { DatabaseInstance } from '@wbfm/database';
import { createPetProgramService } from '@wbfm/core/pet';
import { createPetPerformanceBridge } from './performance-bridge';
import type { MotionManifestSource } from './server-manifest';

export function createPetServerBridge(db: DatabaseInstance, motions: MotionManifestSource) {
  return createPetPerformanceBridge({
    programs: createPetProgramService({ db }),
    motions,
    db,
  });
}
