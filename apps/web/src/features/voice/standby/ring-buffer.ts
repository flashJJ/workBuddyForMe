/**
 * v7.39 待机隐私门：6 秒 PCM16 环形缓冲与唤醒起点对齐（候选 31；借鉴 550W standby.js）。
 * - 16kHz/16-bit/单声道 6 秒 = 192000 字节；
 * - 唤醒起点按 PCM16 帧（2 字节）偶数边界对齐（550W: offset + offset % 2）；
 * - 仅内存保存，待机期音频不自动上传（D-5）。
 */

export const PCM_RING_MAX_BYTES = 192_000;
export const PCM_RING_DEFAULT_ALIGNMENT = 2;

interface RingChunk {
  pos: number;
  bytes: Uint8Array;
}

export interface PcmRingBufferOptions {
  maxBytes?: number;
  alignment?: number;
}

export class PcmRingBuffer {
  private readonly maxBytes: number;
  private readonly alignment: number;
  private chunks: RingChunk[] = [];
  private total = 0;

  constructor(options: PcmRingBufferOptions = {}) {
    const maxBytes = options.maxBytes ?? PCM_RING_MAX_BYTES;
    const alignment = options.alignment ?? PCM_RING_DEFAULT_ALIGNMENT;
    this.maxBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : PCM_RING_MAX_BYTES;
    this.alignment =
      Number.isFinite(alignment) && alignment > 0 ? Math.floor(alignment) : PCM_RING_DEFAULT_ALIGNMENT;
  }

  /** 累计写入字节数（单调递增，用于唤醒起点偏移） */
  get totalBytes(): number {
    return this.total;
  }

  /** 当前仍保留的最早字节位置 */
  get lowerBound(): number {
    return Math.max(0, this.total - this.maxBytes);
  }

  push(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    const copy = bytes.slice();
    this.chunks.push({ pos: this.total, bytes: copy });
    this.total += copy.length;
    this.prune();
  }

  /** 从对齐后的起点截取到末尾的副本；offset 越界钳制到保留区间 */
  snapshotFrom(offset?: number): Uint8Array {
    const lower = this.lowerBound;
    if (lower >= this.total) return new Uint8Array(0);
    const raw = offset === undefined || Number.isNaN(offset) ? lower : Math.floor(offset);
    const aligned = this.alignUp(raw);
    const start = Math.min(this.total, Math.max(lower, aligned));
    const parts: Uint8Array[] = [];
    let length = 0;
    for (const chunk of this.chunks) {
      const end = chunk.pos + chunk.bytes.length;
      if (end <= start) continue;
      const from = Math.max(0, start - chunk.pos);
      const slice = chunk.bytes.subarray(from);
      parts.push(slice);
      length += slice.length;
    }
    const out = new Uint8Array(length);
    let cursor = 0;
    for (const part of parts) {
      out.set(part, cursor);
      cursor += part.length;
    }
    return out;
  }

  clear(): void {
    this.chunks = [];
    this.total = 0;
  }

  private alignUp(value: number): number {
    if (value <= 0) return 0;
    const rem = value % this.alignment;
    return rem === 0 ? value : value + (this.alignment - rem);
  }

  private prune(): void {
    const lower = this.lowerBound;
    while (this.chunks.length > 0) {
      const first = this.chunks[0]!;
      if (first.pos + first.bytes.length <= lower) this.chunks.shift();
      else break;
    }
  }
}

/** Float32 [-1,1] → PCM16 little-endian bytes（待机期入环形缓冲用） */
export function float32ToPcm16(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** PCM16 little-endian bytes → Float32 [-1,1]（后续唤醒词对齐回放用） */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const count = Math.floor(bytes.length / 2);
  const out = new Float32Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}
