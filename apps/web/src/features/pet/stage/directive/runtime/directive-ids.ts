/** root/子 Intent ID 的长度兜底；不是安全标识或跨 root 去重依据。 */
const MAX_INTENT_ID = 80;

function digest(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

export function boundedDirectiveId(prefix: 'intent' | 'activity', requestId: string): string {
  const raw = `pet-${prefix}:${requestId}`;
  if (raw.length <= MAX_INTENT_ID) return raw;
  return `pet-${prefix}:${digest(raw)}`;
}

export function stepIntentId(rootIntentId: string, index: number): string {
  const raw = `${rootIntentId}:step:${index}`;
  if (raw.length <= MAX_INTENT_ID) return raw;
  const suffix = `:step:${index}:`;
  const head = rootIntentId.slice(0, MAX_INTENT_ID - suffix.length - 8);
  return `${head}${suffix}${digest(raw)}`;
}
