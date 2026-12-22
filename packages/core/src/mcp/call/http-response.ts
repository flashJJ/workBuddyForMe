/** MCP HTTP 响应解析 helper（从 http-transport.ts 外提，守 260 行预警） */

/**
 * 解析 SSE 响应中的 data 帧。
 * Streamable HTTP 允许服务器用 text/event-stream 回包（Context7 等）；
 * 一个 POST 可能返回多条消息，调用方按 JSON-RPC id 取自己那条。
 */
export function parseSseDataFrames(text: string): string[] {
  const frames: string[] = [];
  for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
    const dataLines = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length > 0) frames.push(dataLines.join('\n'));
  }
  return frames;
}

export function httpError(status: number, body: string): Error {
  const detail = body.trimStart().startsWith('<') ? '' : body.trim().slice(0, 200);
  if (status === 401 || status === 403) {
    return new Error(`MCP 服务器要求鉴权（HTTP ${status}），请检查 Headers 中的令牌`);
  }
  if (status === 404) return new Error('MCP 端点不存在（HTTP 404），请检查 URL');
  if (status === 429) return new Error('MCP 服务器限流（HTTP 429），请稍后重试');
  return new Error(`MCP HTTP 请求失败（HTTP ${status}）${detail ? `：${detail}` : ''}`);
}

export async function readMcpHttpResult<T>(response: Response, id: number): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  let payload: unknown;
  if (contentType.includes('text/event-stream')) {
    const raw = await response.text();
    const frames = parseSseDataFrames(raw);
    const match = frames
      .map((frame) => {
        try {
          return JSON.parse(frame) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((item) => item && item.id === id);
    if (!match) throw new Error('MCP SSE 响应中没有匹配的 JSON-RPC 消息');
    payload = match;
  } else {
    const text = await response.text();
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('MCP 服务器返回了非 JSON 内容');
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid JSON-RPC response');
  }
  const record = payload as Record<string, unknown>;
  if (record.error && typeof record.error === 'object') {
    const err = record.error as Record<string, unknown>;
    throw new Error(`MCP error (${err.code}): ${err.message}`);
  }
  return (record.result ?? {}) as T;
}
