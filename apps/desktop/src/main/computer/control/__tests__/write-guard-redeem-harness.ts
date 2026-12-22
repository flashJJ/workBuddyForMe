import { createHash } from 'node:crypto';
import http from 'node:http';

export const INTERNAL_TOKEN = 'i'.repeat(64);
export const TICKET = 'T'.repeat(22);

export interface FakeCore {
  url: string;
  requests: Array<{
    headers: http.IncomingHttpHeaders;
    body: Record<string, unknown>;
  }>;
  close(): Promise<void>;
  respond(status: number, body: string): void;
}

export async function startFakeCore(
  initial: { status: number; body: string } = { status: 403, body: '{}' },
): Promise<FakeCore> {
  let reply = initial;
  const requests: FakeCore['requests'] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        requests.push({
          headers: req.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
        });
      } catch {
        requests.push({ headers: req.headers, body: {} });
      }
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('fake core listen failed');
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    respond: (status, body) => {
      reply = { status, body };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export const CANONICAL = '{"button":"left","double":false,"x":1,"y":2}';
export const CANONICAL_HASH = createHash('sha256').update(Buffer.from(CANONICAL, 'utf8')).digest('hex');
