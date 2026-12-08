import { ARTIFACT_MAX_PER_TURN, ARTIFACT_TURN_MAX_BYTES } from '@wbfm/shared/constants';
import type { ServiceDeps } from '../../services/base/deps';
import type { ToolContext } from '../types';

/** 单轮产物配额随 ToolContext 创建；失败不计数，避免一次失败耗掉本轮额度。 */
export function createTurnArtifactWriter(
  deps: ServiceDeps,
): Pick<ToolContext, 'writeArtifact'> {
  if (!deps.artifacts) return {};
  let count = 0;
  let bytes = 0;
  return {
    writeArtifact: (input) => {
      if (count >= ARTIFACT_MAX_PER_TURN) {
        throw new Error(`本轮产物已达上限（${ARTIFACT_MAX_PER_TURN} 个），请合并或下一轮再写`);
      }
      const size = Buffer.byteLength(input.content, 'utf8');
      if (bytes + size > ARTIFACT_TURN_MAX_BYTES) {
        throw new Error(
          `本轮产物总大小已达上限（${ARTIFACT_TURN_MAX_BYTES / 1024 / 1024}MB），请下一轮再写`,
        );
      }
      const artifact = deps.artifacts!.saveArtifact(input);
      count += 1;
      bytes += artifact.byteSize;
      return artifact;
    },
  };
}
