import { mkdtempSync, rmSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '@wbfm/shared/errors';
import { MAX_IMAGE_BYTES } from '@wbfm/shared/constants';

/** 与 multipart.ts 的 MAX_MULTIPART_OVERHEAD_BYTES 保持一致（1MB） */
const MAX_MULTIPART_OVERHEAD_BYTES = 1024 * 1024;
/** 文本字段累计上限：password/tracks 等小字段不随文件上限（500MB）一起放大内存 */
const MAX_TEXT_FIELD_BYTES = 1024 * 1024;
/** 单个部件头部上限 */
const MAX_PART_HEADER_BYTES = 32 * 1024;
const MISSING_FILE_MESSAGE = '缺少上传文件（字段名必须为 file，且不能为空）';
const INVALID_MULTIPART_MESSAGE = '请求体不是合法的 multipart/form-data';
const HEADER_END = Buffer.from('\r\n\r\n');

/** 流式上传落盘结果：文件位于独立临时目录内，调用方用完后必须调用 cleanup() */
export interface UploadPartOnDisk { filename: string; mimeType: string; filePath: string; size: number }

export interface UploadFormFileResult { file: UploadPartOnDisk; fields: Record<string, string>; cleanup: () => void }

const uploadToFileTooLargeMessage = (maxBytes: number): string =>
  maxBytes === MAX_IMAGE_BYTES ? '图片超过 10MB 上限' : `文件超过 ${maxBytes / (1024 * 1024)}MB 上限`;

function parseMultipartBoundary(contentType: string | null): string | null {
  for (const segment of (contentType ?? '').split(';').slice(1)) {
    const eq = segment.indexOf('=');
    if (eq === -1 || segment.slice(0, eq).trim().toLowerCase() !== 'boundary') continue;
    let value = segment.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return value && value.length <= 200 && !/[\r\n]/.test(value) ? value : null;
  }
  return null;
}

/** WHATWG FormData 对 name/filename 仅转义 %22/%0D/%0A，这里按同样规则还原 */
const decodeFormValue = (value: string): string =>
  value.replace(/%22/g, '"').replace(/%0D/gi, '\r').replace(/%0A/gi, '\n');

function parseContentDisposition(value: string): { name?: string; filename?: string } | null {
  if (!/^form-data\s*(?:;|$)/i.test(value)) return null;
  const params: Record<string, string> = {};
  for (const m of value.matchAll(/;\s*([^=;\s]+)\s*=\s*(?:"([^"]*)"|([^;]*))/g)) {
    params[m[1]!.toLowerCase()] = (m[2] ?? m[3] ?? '').trim();
  }
  const name = params.name === undefined ? undefined : decodeFormValue(params.name);
  let filename = params.filename === undefined ? undefined : decodeFormValue(params.filename);
  const extended = params['filename*'];
  if (extended !== undefined) {
    try {
      filename = decodeURIComponent(extended.replace(/^[^']*'[^']*'/, ''));
    } catch {
      /* 非法百分号编码时保留 filename */
    }
  }
  return { name, filename };
}

/** 逐次 await 写入：写盘完成前不拉取下一块，对请求流形成背压 */
async function writeAll(handle: FileHandle, data: Buffer): Promise<void> {
  for (let offset = 0; offset < data.length; ) {
    const { bytesWritten } = await handle.write(data, offset, data.length - offset);
    if (bytesWritten <= 0) throw new Error('写入上传临时文件失败');
    offset += bytesWritten;
  }
}

/**
 * 流式解析 multipart/form-data 的 file 部件并直接落盘（绝不整包缓冲），
 * 同时解析 password/tracks 等文本字段，字段与 file 的先后顺序不限。
 * 返回的临时目录由调用方 cleanup() 清理；失败/中断时本函数已自行清理。
 */
export async function readUploadFormToFile(
  request: Request,
  maxBytes: number,
  options: { tempRoot?: string; tempPrefix?: string } = {},
): Promise<UploadFormFileResult> {
  const contentType = request.headers.get('content-type');
  if (contentType?.split(';', 1)[0]?.trim().toLowerCase() !== 'multipart/form-data') {
    throw ApiError.validation('仅支持 multipart/form-data 上传');
  }
  const boundary = parseMultipartBoundary(contentType);
  if (!boundary) throw ApiError.validation('multipart/form-data 缺少合法的 boundary');
  const totalLimit = maxBytes + MAX_MULTIPART_OVERHEAD_BYTES;
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > totalLimit) {
    throw ApiError.validation(uploadToFileTooLargeMessage(maxBytes));
  }
  const body = request.body;
  if (!body) throw ApiError.validation(MISSING_FILE_MESSAGE);
  const dir = mkdtempSync(join(options.tempRoot ?? tmpdir(), options.tempPrefix ?? 'wbfm-upload-'));
  const filePath = join(dir, 'upload.bin');
  const cleanup = (): void => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 已清理或临时目录暂时被占用：忽略，保证 cleanup 可重复调用 */
    }
  };
  const fields: Record<string, string> = {};
  let handle: FileHandle | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    handle = await open(filePath, 'wx');
    const sink = handle;
    reader = body.getReader();
    // 虚拟前导 CRLF：首边界（body 开头）与后续 `\r\n--boundary` 共用同一查找逻辑
    const needle = Buffer.from(`\r\n--${boundary}`);
    let pending = Buffer.from('\r\n');
    // 用 holder 保存状态：processPending 闭包内会改写，避免 TS 把 while 条件窄化成永不结束
    const flow: { state: 'preamble' | 'headers' | 'body' | 'done' } = { state: 'preamble' };
    let part: { kind: 'file' | 'field' | 'discard'; name: string; filename: string; mimeType: string } | null = null;
    let chunks: Buffer[] = [];
    let partBytes = 0;
    let fieldBytes = 0;
    let total = 0;
    let file: UploadPartOnDisk | null = null;

    const emit = async (data: Buffer): Promise<void> => {
      if (!part || data.length === 0) return;
      if (part.kind === 'file') {
        if (partBytes + data.length > maxBytes) {
          throw ApiError.validation(uploadToFileTooLargeMessage(maxBytes));
        }
        partBytes += data.length;
        await writeAll(sink, data);
      } else if (part.kind === 'field') {
        fieldBytes += data.length;
        if (fieldBytes > MAX_TEXT_FIELD_BYTES) {
          throw ApiError.validation('上传表单文本字段超过 1MB 上限');
        }
        chunks.push(Buffer.from(data));
      }
    };

    const processPending = async (eof: boolean): Promise<void> => {
      for (;;) {
        if (flow.state === 'done') return;
        if (flow.state === 'headers') {
          const end = pending.indexOf(HEADER_END);
          if (end === -1 || end > MAX_PART_HEADER_BYTES) {
            if (eof || end > MAX_PART_HEADER_BYTES || pending.length > MAX_PART_HEADER_BYTES) {
              throw ApiError.validation(INVALID_MULTIPART_MESSAGE);
            }
            return;
          }
          let disposition = '';
          let mime = '';
          for (const line of pending.subarray(0, end).toString('utf8').split('\r\n')) {
            const colon = line.indexOf(':');
            if (colon <= 0) continue;
            const key = line.slice(0, colon).trim().toLowerCase();
            if (key === 'content-disposition') disposition = line.slice(colon + 1).trim();
            else if (key === 'content-type') mime = line.slice(colon + 1).trim();
          }
          pending = pending.subarray(end + HEADER_END.length);
          const parsed = parseContentDisposition(disposition);
          if (!parsed?.name) throw ApiError.validation(INVALID_MULTIPART_MESSAGE);
          if (parsed.name === 'file') {
            if (file) throw ApiError.validation('上传文件字段 file 不能重复');
            if (parsed.filename === undefined) {
              throw ApiError.validation('上传文件字段 file 缺少 filename');
            }
            part = { kind: 'file', name: 'file', filename: parsed.filename, mimeType: mime };
          } else {
            // 非 file 的文本字段进 fields；其余带 filename 的部件只计数不缓存
            part = {
              kind: parsed.filename === undefined ? 'field' : 'discard',
              name: parsed.name,
              filename: parsed.filename ?? '',
              mimeType: mime,
            };
          }
          chunks = [];
          partBytes = 0;
          flow.state = 'body';
          continue;
        }
        // preamble 与 body 都在找 `\r\n--boundary`；preamble 命中前的字节直接丢弃
        const idx = pending.indexOf(needle);
        const at = idx + needle.length;
        if (idx === -1 || pending[at + 1] === undefined) {
          const keep = needle.length + 4;
          if (pending.length > keep) {
            if (flow.state === 'body') await emit(pending.subarray(0, pending.length - keep));
            pending = pending.subarray(pending.length - keep);
          }
          if (eof) throw ApiError.validation(INVALID_MULTIPART_MESSAGE);
          return;
        }
        const a = pending[at];
        const b = pending[at + 1];
        const ending = a === 0x2d && b === 0x2d;
        if (!ending && !(a === 0x0d && b === 0x0a)) {
          // 内容里恰好出现 `--boundary` 但不是结束符/换行：整体当作普通数据
          if (flow.state === 'body') await emit(pending.subarray(0, at));
          pending = pending.subarray(at);
          continue;
        }
        if (flow.state === 'body') {
          await emit(pending.subarray(0, idx));
          if (part?.kind === 'file') {
            if (partBytes === 0) throw ApiError.validation(MISSING_FILE_MESSAGE);
            file = {
              filename: part.filename,
              mimeType: part.mimeType || 'application/octet-stream',
              filePath,
              size: partBytes,
            };
          } else if (part?.kind === 'field') {
            Object.defineProperty(fields, part.name, {
              value: Buffer.concat(chunks).toString('utf8'),
              enumerable: true,
              writable: true,
              configurable: true,
            });
          }
          part = null;
          chunks = [];
          partBytes = 0;
        }
        pending = pending.subarray(at + 2);
        flow.state = ending ? 'done' : 'headers';
      }
    };

    while (flow.state !== 'done') {
      const step = await reader.read().catch(() => null);
      if (!step) throw ApiError.validation('上传请求体读取失败或已中断');
      if (step.done) {
        if (total === 0) throw ApiError.validation(MISSING_FILE_MESSAGE);
        await processPending(true);
        break;
      }
      if (!step.value || step.value.byteLength === 0) continue;
      total += step.value.byteLength;
      if (total > totalLimit) throw ApiError.validation(uploadToFileTooLargeMessage(maxBytes));
      pending = pending.length === 0 ? Buffer.from(step.value) : Buffer.concat([pending, step.value]);
      await processPending(false);
    }
    await reader.cancel().catch(() => { /* 忽略取消失败：请求体已无需继续读取 */ });
    reader = null;
    if (!file) throw ApiError.validation(MISSING_FILE_MESSAGE);
    await sink.close();
    handle = null;
    return { file, fields, cleanup };
  } catch (error) {
    await reader?.cancel().catch(() => { /* 忽略取消失败：异常路径只保留原始错误 */ });
    try {
      await handle?.close();
    } catch {
      /* 忽略关闭失败，继续清理临时目录 */
    }
    cleanup();
    throw error;
  }
}
