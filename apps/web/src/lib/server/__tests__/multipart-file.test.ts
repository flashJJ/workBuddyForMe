import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@wbfm/shared/errors';
import { readUploadForm, readUploadFormToFile } from '../multipart';

interface RawPart { name: string; filename?: string; contentType?: string; data: Buffer | string }

function buildMultipart(boundary: string, parts: RawPart[], preamble = ''): Buffer {
  const chunks: Buffer[] = preamble ? [Buffer.from(`${preamble}\r\n`)] : [];
  for (const part of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"`;
    if (part.filename !== undefined) head += `; filename="${part.filename}"`;
    if (part.contentType) head += `\r\nContent-Type: ${part.contentType}`;
    chunks.push(Buffer.from(`${head}\r\n\r\n`), Buffer.isBuffer(part.data) ? part.data : Buffer.from(part.data), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

function chunkedRequest(contentType: string, body: Buffer, chunkSize: number): Request {
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= body.length) return controller.close();
      const end = Math.min(offset + chunkSize, body.length);
      controller.enqueue(new Uint8Array(body.subarray(offset, end)));
      offset = end;
    },
  });
  return new Request('http://x/api/upload', { method: 'POST', headers: { 'content-type': contentType }, body: stream, duplex: 'half' } as RequestInit & { duplex: 'half' });
}

function postForm(parts: Array<[string, string | File]>, path = 'http://x/api/upload'): Request {
  const form = new FormData();
  for (const [key, value] of parts) form.append(key, value);
  return new Request(path, { method: 'POST', body: form });
}

const fileOf = (data: Buffer, name: string, type = 'application/octet-stream'): File =>
  new File([new Uint8Array(data)], name, { type });

async function validationError(promise: Promise<unknown>): Promise<ApiError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  expect(caught).toBeInstanceOf(ApiError); expect(caught).toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });
  return caught as ApiError;
}

describe('readUploadFormToFile（流式 multipart 落盘）', () => {
  let tempRoot: string;
  const leftovers = (): string[] => readdirSync(tempRoot);

  beforeEach(() => { tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-multipart-file-')); });
  afterEach(() => { rmSync(tempRoot, { recursive: true, force: true }); });

  it('二进制完整往返：字段在 file 前后混合，字节原样落盘，cleanup 幂等', async () => {
    const payload = Buffer.concat([
      Buffer.from([0x00, 0x0d, 0x0a, 0x00, 0xff, 0xfe]),
      Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
      Buffer.from('\r\n\r\n--fake-boundary\r\nbinary\r\n--', 'latin1'),
      Buffer.from([0x0d, 0x0a, 0x00]),
    ]);
    const request = postForm([
      ['password', 'correct-horse-8'],
      ['file', fileOf(payload, '备份 archive.tar.gz', 'application/gzip')],
      ['tracks', '["knowledge","settings"]'],
    ]);
    const result = await readUploadFormToFile(request, 10 * 1024 * 1024, { tempRoot });
    expect(result.fields).toEqual({ password: 'correct-horse-8', tracks: '["knowledge","settings"]' });
    expect(result.file).toMatchObject({ filename: '备份 archive.tar.gz', mimeType: 'application/gzip', size: payload.length });
    expect(result.file.filePath.startsWith(tempRoot)).toBe(true);
    expect(readFileSync(result.file.filePath).equals(payload)).toBe(true);
    expect(leftovers()).toHaveLength(1);
    expect(leftovers()[0]!.startsWith('wbfm-upload-')).toBe(true);
    const dir = dirname(result.file.filePath);
    result.cleanup();
    expect(existsSync(dir)).toBe(false);
    expect(leftovers()).toEqual([]);
    expect(() => result.cleanup()).not.toThrow();
    expect(leftovers()).toEqual([]);
  });

  it('1 字节分片 + 引号 boundary + preamble：分隔符与头部跨 chunk 仍精确解析', async () => {
    const boundary = '----wbfm-stream-boundary-0123456789';
    const payload = Buffer.concat([
      Buffer.from([0x00, 0x0d, 0x0a, 0x0a, 0x00, 0x0d]),
      Buffer.from('line1\r\nline2\r\n'),
      Buffer.from(`\r\n--${boundary}Znot-a-delimiter\r\nstill-data\r\n`),
      Buffer.from(`--${boundary.slice(0, 12)}\r\n`),
      Buffer.from(Array.from({ length: 96 }, (_, i) => (i * 37) % 256)),
    ]);
    const body = buildMultipart(
      boundary,
      [
        { name: 'password', data: 'p@ss-密码-123' }, { name: 'tracks', data: '["knowledge","settings"]' },
        { name: 'file', filename: '分片 归档.bin', data: payload }, { name: 'after', data: 'tail-field' },
      ],
      'this preamble must be ignored',
    );
    const request = chunkedRequest(`multipart/form-data; boundary="${boundary}"`, body, 1);
    const result = await readUploadFormToFile(request, 1024 * 1024, { tempRoot, tempPrefix: 'wbfm-chunk-' });
    expect(result.fields).toEqual({ password: 'p@ss-密码-123', tracks: '["knowledge","settings"]', after: 'tail-field' });
    expect(result.file.filename).toBe('分片 归档.bin');
    expect(result.file.mimeType).toBe('application/octet-stream');
    expect(result.file.size).toBe(payload.length);
    expect(readFileSync(result.file.filePath).equals(payload)).toBe(true);
    expect(leftovers()).toHaveLength(1);
    expect(leftovers()[0]!.startsWith('wbfm-chunk-')).toBe(true);
    result.cleanup();
    expect(leftovers()).toEqual([]);
  });

  it('恰好 maxBytes 接收；超出 1 字节按上限文案拒绝并清理临时目录', async () => {
    const maxBytes = 1024;
    const exact = Buffer.alloc(maxBytes, 0x5a);
    const ok = await readUploadFormToFile(postForm([['file', fileOf(exact, 'exact.bin')], ['password', 'secret-123']]), maxBytes, { tempRoot });
    expect(ok.file.size).toBe(maxBytes);
    expect(readFileSync(ok.file.filePath).equals(exact)).toBe(true);
    expect(ok.fields).toEqual({ password: 'secret-123' });
    ok.cleanup();
    expect(leftovers()).toEqual([]);
    const error = await validationError(
      readUploadFormToFile(postForm([['file', fileOf(Buffer.alloc(maxBytes + 1, 0x41), 'big.bin')]]), maxBytes, { tempRoot }),
    );
    expect(error.message).toBe(`文件超过 ${maxBytes / (1024 * 1024)}MB 上限`);
    expect(leftovers()).toEqual([]);
  });

  it('上限文案：10MB 图片保持图片文案，20MB / 500MB 按文件上限展示', async () => {
    const cases: Array<[number, string]> = [
      [10 * 1024 * 1024, '图片超过 10MB 上限'],
      [20 * 1024 * 1024, '文件超过 20MB 上限'],
      [500 * 1024 * 1024, '文件超过 500MB 上限'],
    ];
    for (const [maxBytes, message] of cases) {
      const request = new Request('http://x/api/upload', {
        method: 'POST',
        headers: { 'content-type': 'multipart/form-data; boundary=----wbfm-declared', 'content-length': String(maxBytes + 2 * 1024 * 1024) },
        body: new ReadableStream<Uint8Array>({ start: (controller) => controller.close() }),
        duplex: 'half',
      } as RequestInit & { duplex: 'half' });
      const error = await validationError(readUploadFormToFile(request, maxBytes, { tempRoot }));
      expect(error.message).toBe(message);
      expect(leftovers()).toEqual([]);
    }
  });

  it('缺 file / 空文件 / 重复 file 均为 422 校验错误且不残留临时目录', async () => {
    const missing = await validationError(readUploadFormToFile(postForm([['password', 'secret-123']]), 1024, { tempRoot }));
    expect(missing.message).toContain('缺少上传文件');
    expect(leftovers()).toEqual([]);
    const emptyForm = postForm([['file', new File([], 'empty.bin', { type: 'application/octet-stream' })], ['password', 'secret-123']]);
    const empty = await validationError(readUploadFormToFile(emptyForm, 1024, { tempRoot }));
    expect(empty.message).toContain('缺少上传文件');
    expect(empty.message).toContain('不能为空');
    expect(leftovers()).toEqual([]);
    const dupForm = postForm([['file', fileOf(Buffer.from([1, 2]), 'a.bin')], ['file', fileOf(Buffer.from([3, 4]), 'b.bin')]]);
    const duplicate = await validationError(readUploadFormToFile(dupForm, 1024, { tempRoot }));
    expect(duplicate.message).toContain('不能重复');
    expect(leftovers()).toEqual([]);
  });

  it('非 multipart / 缺 boundary / 截断 / 缺 Content-Disposition 均为 422 且清理', async () => {
    const boundary = '----wbfm-raw';
    const rawHeaders = { 'content-type': `multipart/form-data; boundary=${boundary}` };
    const raw = (body: string, headers: Record<string, string> = rawHeaders): Request =>
      new Request('http://x/api/upload', { method: 'POST', headers, body });
    const cases: Array<[string, Request, RegExp]> = [
      ['非 multipart', raw('{}', { 'content-type': 'application/json' }), /multipart\/form-data/],
      ['缺 boundary', raw('--x\r\n', { 'content-type': 'multipart/form-data' }), /boundary/],
      ['截断缺结束边界', raw(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\n\r\nabc`), /不是合法的 multipart\/form-data/],
      ['缺 Content-Disposition', raw(`--${boundary}\r\nContent-Type: text/plain\r\n\r\nhello\r\n--${boundary}--\r\n`), /不是合法的 multipart\/form-data/],
    ];
    for (const [label, request, pattern] of cases) {
      const error = await validationError(readUploadFormToFile(request, 1024, { tempRoot }));
      expect(error.message, label).toMatch(pattern);
      expect(leftovers(), label).toEqual([]);
    }
  });

  it('总请求体超过 maxBytes+1MB 或文本字段超过 1MB 内存上限时拒绝且清理', async () => {
    const maxBytes = 1024;
    const hugeForm = postForm([['password', 'a'.repeat(1024 * 1024 + 4096)], ['file', fileOf(Buffer.from([1, 2, 3]), 'small.bin')]]);
    const tooLarge = await validationError(readUploadFormToFile(hugeForm, maxBytes, { tempRoot }));
    expect(tooLarge.message).toBe(`文件超过 ${maxBytes / (1024 * 1024)}MB 上限`);
    expect(leftovers()).toEqual([]);
    const fieldForm = postForm([['password', 'b'.repeat(1024 * 1024 + 1)], ['file', fileOf(Buffer.from([1]), 'small.bin')]]);
    const fieldTooLarge = await validationError(readUploadFormToFile(fieldForm, 2 * 1024 * 1024, { tempRoot }));
    expect(fieldTooLarge.message).toContain('文本字段');
    expect(leftovers()).toEqual([]);
  });

  it('请求流读取报错时返回 422 校验错误并清理已写入的临时文件', async () => {
    const boundary = '----wbfm-abort';
    const prefix = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="partial.bin"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\npartial-data-${'x'.repeat(128)}`,
    );
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) controller.enqueue(new Uint8Array(prefix));
        else controller.error(new Error('socket closed'));
      },
    });
    const request = new Request('http://x/api/upload', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    const error = await validationError(readUploadFormToFile(request, 1024 * 1024, { tempRoot }));
    expect(error.message).toContain('读取');
    expect(leftovers()).toEqual([]);
  });

  it('现有 readUploadForm 仍按原方式解析普通 FormData 上传', async () => {
    const request = postForm([
      ['note', 'hello'],
      ['file', fileOf(Buffer.from([1, 2, 3, 4]), 'a.bin')],
      ['tracks', '[1,2]'],
    ]);
    const parsed = await readUploadForm(request, 1024);
    expect(parsed.file.filename).toBe('a.bin');
    expect(parsed.file.mimeType).toBe('application/octet-stream');
    expect(Array.from(parsed.file.buffer)).toEqual([1, 2, 3, 4]);
    expect(parsed.fields).toEqual({ note: 'hello', tracks: '[1,2]' });
  });
});
