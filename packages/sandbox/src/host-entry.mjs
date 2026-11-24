#!/usr/bin/env node
/**
 * v5.2 工具宿主入口（普通 ESM，由内置 Node 运行）。
 * 只负责进程编排与 stdio 转发；策略、ACL 与审计由管理器负责。
 * 权限帧由宿主旁路解析并写回子进程，避免主进程直接持有子进程管道。
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const hostId = randomUUID();
const modeArg = process.argv.find((arg) => arg.startsWith('--mode='));
const mode = modeArg ? modeArg.slice('--mode='.length) : process.env.WBFM_SANDBOX_MODE || 'app_layer';
const tasks = new Map();

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
}

function inspectOutput(task, chunk) {
  task.buffer += chunk;
  let index = task.buffer.indexOf('\n');
  while (index >= 0) {
    const line = task.buffer.slice(0, index).trim();
    task.buffer = task.buffer.slice(index + 1);
    index = task.buffer.indexOf('\n');
    if (!line) continue;
    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      continue;
    }
    if (!frame || frame.type !== 'permission' || typeof frame.id !== 'string') continue;
    if (task.pendingPermission) {
      // 串行协议下重复帧一律拒绝，避免审批串号
      writePermissionResult(task, frame.id, false);
      continue;
    }
    task.pendingPermission = frame.id;
    send({
      type: 'permission',
      id: task.id,
      request: {
        id: frame.id,
        title: typeof frame.title === 'string' ? frame.title : '外部代理请求权限',
        ...(typeof frame.detail === 'string' ? { detail: frame.detail } : {}),
      },
    });
  }
}

function writePermissionResult(task, frameId, allow) {
  try {
    task.child.stdin.write(
      `${JSON.stringify({ type: 'permissionResult', id: frameId, allow: Boolean(allow) })}\n`,
    );
  } catch {
    // 子进程已退出：由 close 收敛
  }
}

function startTask(message) {
  const startedAt = Date.now();
  const child = spawn(message.command, message.args, {
    cwd: message.cwd,
    env: message.env ? { ...process.env, ...message.env } : process.env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const task = { id: message.id, child, buffer: '', pendingPermission: null };
  tasks.set(message.id, task);
  child.stdout?.on('data', (chunk) => {
    send({ type: 'stdout', id: message.id, chunk: chunk.toString('utf8') });
    inspectOutput(task, chunk.toString('utf8'));
  });
  child.stderr?.on('data', (chunk) => {
    send({ type: 'stderr', id: message.id, chunk: chunk.toString('utf8') });
  });
  child.on('error', (error) => {
    tasks.delete(message.id);
    send({ type: 'stderr', id: message.id, chunk: String(error.message) });
    send({
      type: 'done',
      id: message.id,
      exitCode: null,
      signal: null,
      durationMs: Date.now() - startedAt,
    });
  });
  child.on('close', (code, signal) => {
    tasks.delete(message.id);
    send({
      type: 'done',
      id: message.id,
      exitCode: code,
      signal: signal ?? null,
      durationMs: Date.now() - startedAt,
    });
  });
  if (message.stdin) {
    try {
      child.stdin.write(message.stdin);
    } catch {
      // 启动失败由 error 事件收敛
    }
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    process.exit(2);
  }
  if (message.type === 'hello') {
    send({ type: 'ready', hostId, mode, pid: process.pid });
    return;
  }
  if (message.type === 'task') {
    startTask(message);
    return;
  }
  if (message.type === 'permissionResult') {
    const task = tasks.get(message.id);
    if (!task || !task.pendingPermission) return;
    const frameId = task.pendingPermission;
    task.pendingPermission = null;
    writePermissionResult(task, frameId, message.allow);
    return;
  }
  if (message.type === 'cancel') {
    killTree(tasks.get(message.id)?.child);
    return;
  }
  if (message.type === 'ping') {
    send({ type: 'pong', ts: message.ts });
    return;
  }
  process.exit(2);
});

process.on('SIGTERM', () => {
  for (const task of tasks.values()) killTree(task.child);
  process.exit(0);
});
