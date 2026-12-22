/** RunGraph 投影测试夹具（从 graph/project.test.ts 外提，守 260 行预警） */
import type { SessionEventView } from '@wbfm/database';
import type { RunGraphRootKind, RunGraphScope } from '@wbfm/shared/types';
import { projectRunGraph } from '../project';

export function ev(
  scope: RunGraphScope,
  scopeId: string,
  type: string,
  payload: unknown,
  seq: number,
  at = `2026-11-03T00:00:0${seq}.000Z`,
): SessionEventView {
  return { id: `e${seq}`, scope, scopeId, seq, type, payload, schemaVersion: 1, createdAt: at };
}

export function project(
  rootKind: RunGraphRootKind,
  rootId: string,
  events: SessionEventView[],
  limit?: number,
) {
  return projectRunGraph({
    rootKind,
    rootId,
    events,
    limit,
    generatedAt: '2026-11-03T00:00:10.000Z',
  });
}
