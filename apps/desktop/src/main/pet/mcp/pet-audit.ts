/**
 * v5.7 Pet MCP 审计：只记工具名/结果/耗时，不记参数、台词或 token。
 * 单文件 JSONL，超过 512KB 轮转为 .1（覆盖旧轮转）。
 */
import fs from 'node:fs';
import path from 'node:path';

export const PET_AUDIT_FILE = 'pet-mcp.jsonl';
export const PET_AUDIT_MAX_BYTES = 512 * 1024;

export interface PetAuditEntry {
  at: string;
  tool: string;
  ok: boolean;
  durationMs: number;
}

export function appendPetAudit(
  logDir: string,
  entry: PetAuditEntry,
  maxBytes: number = PET_AUDIT_MAX_BYTES,
): void {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    const file = path.join(logDir, PET_AUDIT_FILE);
    try {
      if (fs.statSync(file).size > maxBytes) {
        const rotated = `${file}.1`;
        fs.rmSync(rotated, { force: true });
        fs.renameSync(file, rotated);
      }
    } catch {
      /* 首次写入：文件不存在 */
    }
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    /* 审计失败不影响工具调用 */
  }
}
