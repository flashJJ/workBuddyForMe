/** IPC 拒绝路径与 relay 共用的 requestId 归一化；始终满足 receipt 长度限制。 */
export const PET_DIRECTIVE_INVALID_REQUEST_ID = 'unknown';

export function normalizeDirectiveRequestId(raw: unknown): string {
  if (typeof raw !== 'string') return PET_DIRECTIVE_INVALID_REQUEST_ID;
  const id = raw.trim();
  return id.length > 0 && id.length <= 64 ? id : PET_DIRECTIVE_INVALID_REQUEST_ID;
}
