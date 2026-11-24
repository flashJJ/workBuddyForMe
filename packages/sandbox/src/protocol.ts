import { z } from 'zod';
import { SANDBOX_MAX_MESSAGE_BYTES } from '@wbfm/shared/constants';
import { sandboxEffectiveModeSchema, sandboxTaskKindSchema } from '@wbfm/shared/schemas';

/**
 * v5.2 工具宿主 NDJSON 协议（主进程 ↔ 宿主）。
 * 单行一条消息，超过 1MB 或未知类型一律视为协议错误。
 */

export const sandboxMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), protocolVersion: z.number().int() }),
  z.object({
    type: z.literal('ready'),
    hostId: z.string(),
    mode: sandboxEffectiveModeSchema,
    pid: z.number().int(),
  }),
  z.object({
    type: z.literal('task'),
    id: z.string(),
    kind: sandboxTaskKindSchema,
    command: z.string(),
    args: z.array(z.string()),
    cwd: z.string(),
    timeoutMs: z.number().int().positive(),
    /** 子进程环境；缺省继承宿主 */
    env: z.record(z.string()).optional(),
    /** 启动后写入子进程 stdin 的初始内容（CLI run 帧） */
    stdin: z.string().optional(),
  }),
  z.object({ type: z.literal('stdout'), id: z.string(), chunk: z.string() }),
  z.object({ type: z.literal('stderr'), id: z.string(), chunk: z.string() }),
  z.object({ type: z.literal('permission'), id: z.string(), request: z.unknown() }),
  z.object({ type: z.literal('permissionResult'), id: z.string(), allow: z.boolean() }),
  z.object({
    type: z.literal('done'),
    id: z.string(),
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    durationMs: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('cancel'), id: z.string() }),
  z.object({ type: z.literal('ping'), ts: z.number() }),
  z.object({ type: z.literal('pong'), ts: z.number() }),
]);

export type SandboxMessage = z.infer<typeof sandboxMessageSchema>;

export function encodeSandboxMessage(message: SandboxMessage): string {
  const line = JSON.stringify(message);
  if (Buffer.byteLength(line, 'utf8') > SANDBOX_MAX_MESSAGE_BYTES) {
    throw new Error(`沙箱消息超过上限：${SANDBOX_MAX_MESSAGE_BYTES} 字节`);
  }
  return `${line}\n`;
}

export function decodeSandboxMessage(line: string): SandboxMessage {
  const trimmed = line.trim();
  if (!trimmed) throw new Error('空消息');
  if (Buffer.byteLength(trimmed, 'utf8') > SANDBOX_MAX_MESSAGE_BYTES) {
    throw new Error(`沙箱消息超过上限：${SANDBOX_MAX_MESSAGE_BYTES} 字节`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    throw new Error('沙箱消息不是合法 JSON');
  }
  const parsed = sandboxMessageSchema.safeParse(raw);
  if (!parsed.success) throw new Error('沙箱消息结构不合法');
  return parsed.data;
}
