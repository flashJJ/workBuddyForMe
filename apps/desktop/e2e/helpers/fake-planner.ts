import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * v7.10 Task 7：打包/托管正向写 E2E 的受控模型与本地测试网页夹具。
 * - `/v1/chat/completions` 用确定性脚本代替真实模型决策（模型仍是真实 provider 适配器与
 *   TaskLoop 调用链；脚本只决定“模型输出什么 JSON”，不碰权限/审批/执行/验证）；
 * - `/test-page` 提供固定本地测试网页（输入框「姓名」+ 按钮「提交」）；
 * - 点击提交后页面把输入值 POST 回 `/collect`，供真机外部断言输入值正确。
 */

interface FakeDecisionBase {
  reason?: string;
  /** 测试钩子：在返回该决策给 TaskLoop 前执行（用于在观察与写动作之间改变外部窗口/页面状态） */
  beforeRespond?: () => Promise<void> | void;
}

export type FakeDecision =
  | ({ action: 'tool'; tool: string; args?: Record<string, unknown> } & FakeDecisionBase)
  | ({ action: 'done'; message?: string } & FakeDecisionBase);

export interface FakePlannerServer {
  baseUrl: string;
  pageUrl: string;
  /** 两个同名「提交」按钮（用于目标歧义负例：不绑定、不点击、无副作用） */
  ambiguousPageUrl: string;
  /** 导航离开测试页（观察后导航失效测试用） */
  otherPageUrl: string;
  registerScript(key: string, turns: FakeDecision[]): void;
  /** 通知测试页跳转到 /other-page，并等待浏览器真实请求该页面 */
  triggerPageNavigation(): Promise<void>;
  collected(): Array<{ value: string }>;
  close(): Promise<void>;
}

const PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>V710 测试网页</title></head>
<body>
<h1>V710 测试网页</h1>
<input id="name" aria-label="姓名" placeholder="姓名" autocomplete="off" />
<button id="submit" type="button">提交</button>
<div id="result">未提交</div>
<script>
document.getElementById('submit').addEventListener('click', function () {
  var value = document.getElementById('name').value;
  document.getElementById('result').textContent = value + ' 已提交';
  fetch('/collect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value: value }),
  });
});
setInterval(function () {
  fetch('/page-command', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.command === 'navigate') { location.href = '/other-page'; }
  }).catch(function () {});
}, 100);
</script>
</body>
</html>`;

const AMBIGUOUS_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>V710 歧义测试网页</title></head>
<body>
<h1>V710 歧义测试网页</h1>
<input id="name" aria-label="姓名" placeholder="姓名" autocomplete="off" />
<button id="submit-a" type="button">提交</button>
<button id="submit-b" type="button">提交</button>
<div id="result">未提交</div>
<script>
function report() {
  var value = document.getElementById('name').value;
  document.getElementById('result').textContent = value + ' 已提交';
  fetch('/collect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value: value }),
  });
}
document.getElementById('submit-a').addEventListener('click', report);
document.getElementById('submit-b').addEventListener('click', report);
</script>
</body>
</html>`;

function lastUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as { role?: string; content?: unknown };
    if (message?.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => (part && typeof part === 'object' && (part as { type?: string }).type === 'text'
          ? String((part as { text?: unknown }).text ?? '')
          : ''))
        .join('\n');
    }
  }
  return '';
}

function sseChunk(delta: Record<string, unknown>, finish: string | null): string {
  const payload: Record<string, unknown> = {
    id: 'chatcmpl-v710',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'fake-vision',
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
  if (finish) payload.usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export async function startFakePlannerServer(): Promise<FakePlannerServer> {
  let activeKey: string | null = null;
  let activeTurns: FakeDecision[] = [];
  let activeCounter = 0;
  let pageCommand = 'idle';
  let otherPageRequested = false;
  const collected: Array<{ value: string }> = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const url = req.url ?? '';
      if (req.method === 'POST' && url.startsWith('/v1/chat/completions')) {
        let payload: { messages?: unknown } = {};
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages?: unknown };
        } catch {
          // 保底走 done
        }
        const userText = lastUserText(payload.messages);
        // 只认当前注册的脚本键：会话上下文可能带入上一轮 goal 的旧 marker，不能按插入顺序误匹配
        let raw: FakeDecision = { action: 'done', reason: '未匹配脚本', message: '脚本缺失' };
        if (activeKey && userText.includes(`[v710task:${activeKey}]`)) {
          const index = activeCounter;
          activeCounter += 1;
          raw = activeTurns[Math.min(index, activeTurns.length - 1)] ?? { action: 'done', message: '完成' };
        }
        const { beforeRespond, ...decision } = raw;
        void (async () => {
          if (beforeRespond) {
            try {
              await beforeRespond();
            } catch {
              // 钩子异常不阻断脚本决策返回
            }
          }
          const content = JSON.stringify({
            ...decision,
            reason: decision.reason ?? (decision.action === 'tool' ? 'fixture 脚本' : 'fixture 完成'),
          });
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          });
          res.write(sseChunk({ content }, null));
          res.write(sseChunk({}, 'stop'));
          res.write('data: [DONE]\n\n');
          res.end();
        })();
        return;
      }
      if (req.method === 'GET' && url.endsWith('/v1/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-vision', object: 'model' }] }));
        return;
      }
      if (req.method === 'GET' && url === '/test-page') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(PAGE_HTML);
        return;
      }
      if (req.method === 'GET' && url === '/ambiguous-page') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(AMBIGUOUS_PAGE_HTML);
        return;
      }
      if (req.method === 'GET' && url === '/page-command') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ command: pageCommand }));
        return;
      }
      if (req.method === 'GET' && url === '/other-page') {
        otherPageRequested = true;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>已离开测试页</title></head><body><h1>已离开测试页</h1></body></html>');
        return;
      }
      if (req.method === 'POST' && url === '/collect') {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { value?: unknown };
          collected.push({ value: String(body.value ?? '') });
        } catch {
          collected.push({ value: '' });
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"not_found"}');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl: `${base}/v1`,
    // 隔离浏览器按 v7.9 安全边界拒绝私网字面量（127.0.0.1/localhost）；固定测试网页用公开通配域名
    // lvh.me（DNS 解析到 127.0.0.1，仍由本机夹具服务响应），不改变私网阻断策略。
    pageUrl: `http://lvh.me:${address.port}/test-page`,
    ambiguousPageUrl: `http://lvh.me:${address.port}/ambiguous-page`,
    otherPageUrl: `http://lvh.me:${address.port}/other-page`,
    registerScript(key, turns) {
      activeKey = key;
      activeTurns = turns;
      activeCounter = 0;
      pageCommand = 'idle';
      otherPageRequested = false;
    },
    async triggerPageNavigation() {
      pageCommand = 'navigate';
      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        if (otherPageRequested) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('测试页未在 8s 内导航到 /other-page');
    },
    collected() {
      return collected;
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    },
  };
}
