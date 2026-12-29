import { StringDecoder } from 'node:string_decoder';

/** 单条消息字符上限：防止异常/恶意服务端持续输出无换行内容导致内存无界增长 */
export const MAX_LINE_CHARS = 8 * 1024 * 1024;

/** 按行分帧解码（处理 chunk 边界与 CRLF）；单行超限抛错并停止产出 */
export class LineDecoder {
  private decoder = new StringDecoder('utf8');
  private buffer = '';
  private overflowed = false;

  constructor(private readonly maxLineChars: number = MAX_LINE_CHARS) {}

  push(chunk: Buffer): string[] {
    if (this.overflowed) return [];
    this.buffer += this.decoder.write(chunk);
    return this.flushLines(false);
  }

  end(chunk?: Buffer): string[] {
    if (this.overflowed) return [];
    if (chunk) this.buffer += this.decoder.end(chunk);
    else this.buffer += this.decoder.end();
    return this.flushLines(true);
  }

  private overflow(): never {
    this.overflowed = true;
    this.buffer = '';
    throw new Error(`MCP 消息单行超过上限（${this.maxLineChars} 字符）`);
  }

  private flushLines(final: boolean): string[] {
    const lines: string[] = [];
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      if (index > this.maxLineChars) this.overflow();
      lines.push(this.buffer.slice(0, index).replace(/\r$/, ''));
      this.buffer = this.buffer.slice(index + 1);
      index = this.buffer.indexOf('\n');
    }
    if (final && this.buffer) {
      if (this.buffer.length > this.maxLineChars) this.overflow();
      lines.push(this.buffer.replace(/\r$/, ''));
      this.buffer = '';
    } else if (this.buffer.length > this.maxLineChars) {
      this.overflow();
    }
    return lines;
  }
}
