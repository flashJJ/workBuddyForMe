#!/usr/bin/env node
/**
 * v5.2 工具宿主入口（普通 ESM，由内置 Node 运行）。
 * 只负责进程编排与 stdio 转发；策略、ACL 与审计由主进程负责。
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const hostId = randomUUID();
const mode = process.env.WBFM_SANDBOX_MODE || 'app_layer';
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

function startTask(message) {
  const startedAt = Date.now();
  const child = spawn(message.command, message.args, {
    cwd: message.cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  tasks.set(message.id, child);
  child.stdout?.on('data', (chunk) => {
    send({ type: 'stdout', id: message.id, chunk: chunk.toString('utf8') });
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
  if (message.type === 'cancel') {
    killTree(tasks.get(message.id));
    return;
  }
  if (message.type === 'ping') {
    send({ type: 'pong', ts: message.ts });
    return;
  }
  if (message.type === 'permissionResult') return;
  process.exit(2);
});

process.on('SIGTERM', () => {
  for (const child of tasks.values()) killTree(child);
  process.exit(0);
});
