/** dispatch_enabled 写路由测试夹具（批次 22 从 write-guard-dispatch.test.ts 外提，守 260 行预警） */
import http from 'node:http';
import { normalizeDesktopAction } from '@wbfm/shared/schemas';

export const INTERNAL = 'i'.repeat(64);
export const TICKET = 'ticket-dispatch-0001';

let activeCore: http.Server | null = null;

export async function closeFakeCore(): Promise<void> {
  await new Promise<void>((resolve) => {
    if (!activeCore) return resolve();
    activeCore.close(() => resolve());
  });
  activeCore = null;
}

export async function startFakeCore(status: number, body: unknown) {
  const requests: Array<{ url: string; body: string; token: string | undefined }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        url: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        token: req.headers['x-wbfm-internal-token'] as string | undefined,
      });
      const payload = Buffer.from(JSON.stringify(body), 'utf8');
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': payload.length });
      res.end(payload);
    });
  });
  activeCore = server;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('core bind failed');
  return { url: `http://127.0.0.1:${addr.port}`, requests };
}

export function normalizedClick() {
  const normalized = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
  if (!normalized.ok) throw new Error(normalized.message);
  return normalized;
}
