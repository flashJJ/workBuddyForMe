import { createMemoryWorkspaceRepository, type DatabaseInstance } from '@wbfm/database';

/** v5.3：events 轨的工作区负载（nodes/revisions/links/reviews/events）。 */
export interface WorkspaceTrackPayload {
  json: string;
  fileCount: number;
  revisionCount: number;
  bytes: number;
}

export function serializeWorkspaceTrack(db: DatabaseInstance): WorkspaceTrackPayload {
  const data = createMemoryWorkspaceRepository(db).exportAll();
  return {
    json: JSON.stringify(data, null, 2),
    fileCount: data.nodes.length,
    revisionCount: data.revisions.length,
    bytes: data.bytes,
  };
}
