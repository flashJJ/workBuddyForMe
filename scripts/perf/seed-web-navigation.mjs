#!/usr/bin/env node
/**
 * Create an explicit, low-risk fixture for web-navigation.mjs.
 * Loopback-only and requires --write. Never sends a turn or calls a model.
 *
 * node scripts/perf/seed-web-navigation.mjs --base-url=http://127.0.0.1:43112 --write
 */
const NAME = 'v72-perf-fixture';

function readOption(argv, name) {
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.includes('--write')) throw new Error('需要显式 --write；本脚本会创建临时助手和空会议');
  const raw = readOption(argv, '--base-url') ?? 'http://127.0.0.1:43112';
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
    throw new Error('只允许 loopback 地址，避免写入非本机实例');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('地址不得含凭据、查询或 hash');
  const base = url.origin;

  async function request(method, path, body) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success === false) {
      throw new Error(`${method} ${path} -> ${response.status} ${payload?.error?.code ?? ''}`);
    }
    return payload.data;
  }

  await request('PUT', '/api/settings', { hasOnboarded: true, demoModeEnabled: true });
  const assistants = await request('GET', '/api/assistants');
  const existing = assistants.filter((item) => item.name.startsWith(NAME))
    .sort((a, b) => a.name.localeCompare(b.name));
  const members = [];
  for (let index = 0; index < 2; index += 1) {
    let assistant = existing[index];
    if (!assistant) {
      assistant = await request('POST', '/api/assistants', { name: `${NAME}-${index + 1}` });
    }
    members.push(assistant.id);
  }
  const meeting = await request('POST', '/api/meetings', {
    topic: 'v72 perf empty meeting', memberIds: members, mode: 'manual',
    memoryReadEnabled: false, memoryCaptureEnabled: false, storyRecallEnabled: false,
  });
  console.log(JSON.stringify({
    meetingId: meeting.id,
    assistantIds: members,
    note: '仅创建固定名称助手与空会议；未发送 turn，未调用模型，未删除任何对象。',
  }, null, 2));
}

main().catch((error) => {
  console.error(`[seed-web-navigation] ${String(error.message ?? error).slice(0, 180)}`);
  process.exitCode = 1;
});
