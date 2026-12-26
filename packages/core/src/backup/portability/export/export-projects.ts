/**
 * v7.40：projects 随 conversations 轨导出（projects.json）。
 * 全量模式读取全部项目（含归档）；增量模式只带 since 之后新建的项目。
 * v7.42：本机工作目录路径不进入备份（导出置空，恢复由 restore-projects 忽略该字段）。
 */
import { createProjectRepository, type DatabaseInstance } from '@wbfm/database';

export function serializeProjectsTrack(
  db: DatabaseInstance,
  since?: string,
): { json: string; count: number } {
  const all = createProjectRepository(db).listAll();
  const selected = since ? all.filter((project) => project.createdAt > since) : all;
  const rows = selected.map((project) => ({ ...project, workingDirectory: null }));
  return { json: JSON.stringify(rows, null, 2), count: rows.length };
}
