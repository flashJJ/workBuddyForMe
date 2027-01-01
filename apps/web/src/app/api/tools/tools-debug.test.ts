import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { type ToolDescriptor } from '@wbfm/shared/schemas';
import {
  __buildContainerForTest,
  __setContainerForTest,
  getServices,
} from '@/lib/server/container';
import { GET as listDebugTools, POST as debugExecute } from './debug/route';

const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('工具调试路由（v0.6 M2 debug）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-tools-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('debug：GET 列出全部内置工具（含 source/permissions/description/inputSchema）', async () => {
    const res = await listDebugTools(new Request('http://x'));
    expect(res.status).toBe(200);
    const list = (await res.json()).data;
    const builtin = list.filter((t: ToolDescriptor) => t.source === 'builtin');
    expect(builtin.map((t: ToolDescriptor) => t.name).sort()).toEqual([
      'app_launch',
      'artifact_write',
      'browser_click',
      'browser_close',
      'browser_observe',
      'browser_open',
      'browser_read',
      'browser_snapshot',
      'browser_type',
      'capability_install',
      'capability_list',
      'capability_search',
      'current_time',
      'desktop_observe',
      'diagram_render',
      'fetch_webpage',
      'keyboard_press',
      'keyboard_type',
      'knowledge_search',
      'mouse_click',
      'mouse_move',
      'mouse_scroll',
      'pet_act',
      'pet_approach',
      'pet_capabilities',
      'pet_comfort',
      'pet_config',
      'pet_perform',
      'pet_prop',
      'pet_say',
      'pet_stage',
      'read_fetched',
      'screen_snapshot',
      'story_recall',
      'todo_write',
      'uia_list',
      'web_search',
      'window_focus',
      'window_list',
    ]);
    for (const t of builtin) {
      expect(t.source).toBe('builtin');
      expect(t.description).toBeTruthy();
      expect(t.inputSchema).toBeTypeOf('object');
      expect(t.permissions.length).toBeGreaterThan(0);
    }
    // 已发布流程也进入统一描述符列表（来源 flow）
    expect(list.some((t: ToolDescriptor) => t.source === 'flow')).toBe(true);
  });

  it('debug：POST 执行 current_time 返回结构化结果（ok=true）', async () => {
    const res = await debugExecute(jsonRequest({ name: 'current_time', args: {} }));
    expect(res.status).toBe(200);
    const result = (await res.json()).data;
    expect(result.ok).toBe(true);
    expect(result.summary).toBeTruthy();
    expect(result.output).toBeTruthy();
    const events = getServices().audit.list({ kind: 'debug_tool_executed', limit: 20 }).events;
    expect(events).toContainEqual(expect.objectContaining({
      tool: 'current_time',
      decision: 'allow',
      reasonCode: 'debug_read_only',
    }));
  });

  it('SEC-03：debug：非只读工具被拒并写审计，不进入执行器', async () => {
    const res = await debugExecute(jsonRequest({ name: 'artifact_write', args: {} }));
    expect(res.status).toBe(200);
    const result = (await res.json()).data;
    expect(result.ok).toBe(false);
    expect(result.summary).toBe('debug_read_only');
    expect(result.output).toContain('debug_executor');
    const events = getServices().audit.list({ kind: 'debug_tool_executed', limit: 20 }).events;
    expect(events).toContainEqual(expect.objectContaining({
      tool: 'artifact_write',
      decision: 'deny',
      reasonCode: 'debug_read_only',
    }));
  });

  it('debug：POST 不存在的工具返回 ok=false 未启用提示', async () => {
    const res = await debugExecute(jsonRequest({ name: 'no_such_tool', args: {} }));
    expect(res.status).toBe(200);
    const result = (await res.json()).data;
    expect(result.ok).toBe(false);
    expect(result.summary).toBe('工具未启用');
    expect(result.output).toContain('no_such_tool');
  });

  it('debug：POST 非法 body 422（name 缺失）', async () => {
    const res = await debugExecute(jsonRequest({ args: {} }));
    expect(res.status).toBe(422);
  });

  it('debug：POST 参数非法 JSON 归一为参数错误结果（不 422）', async () => {
    // args 是 unknown，schema 允许任意；执行时由 ToolArgError 归一为 ok:false
    // 这里直接传一个非对象参数给 fetch_webpage，应得到 ok:false 失败结果
    const res = await debugExecute(jsonRequest({ name: 'fetch_webpage', args: 'not-an-object' }));
    expect(res.status).toBe(200);
    const result = (await res.json()).data;
    expect(result.ok).toBe(false);
  });
});
