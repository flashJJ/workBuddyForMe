#!/usr/bin/env node
/**
 * v7.2 AC-5: privacy-safe workspace navigation/interaction baseline.
 * Requires a running web service; never starts/restarts Next or writes app data.
 * node scripts/perf/web-navigation.mjs --base-url=http://127.0.0.1:42337 --runs=5 --production
 * node scripts/perf/web-navigation.mjs --cdp=http://127.0.0.1:9222 --meeting=<id>
 * node scripts/perf/web-navigation.mjs --dry-run --meeting=<id>
 */
import os from 'node:os';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listWindowIdentities, findUniqueWindow } from '../cdp-window-identity.mjs';
import {
  installInstrumentation, readNavigationMetrics, runSafeInteraction,
  categorizeError, summarizeRoutes, summarizeInteractions,
} from './web-navigation-metrics.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROUTES = ['/chat', '/meetings', '/assistants', '/knowledge', '/journal', '/settings'];
const ALL_ROUTES = [...ROUTES, '/meetings/:id'];
const INTERACTIONS = ['meeting-roll-call', 'meeting-no-mention-hint', 'settings-scope', 'settings-search'];
const VIEWPORT = { width: 1440, height: 900 };
const TIMEOUT_MS = 30_000;
function readOption(argv, index, name) {
  const arg = argv[index];
  if (arg === name) {
    const value = argv[index + 1];
    if (value == null || value.startsWith('--')) throw new Error(`${name} 缺少值`);
    return { value, next: index + 1 };
  }
  return arg.startsWith(`${name}=`) ? { value: arg.slice(name.length + 1), next: index } : null;
}

export function parseArgs(argv) {
  const args = {
    baseUrl: process.env.WBFM_PERF_BASE_URL ?? 'http://127.0.0.1:42337',
    cdp: process.env.WBFM_PERF_CDP ?? null, meeting: null, runs: 5,
    out: 'test-results/perf/web-navigation.json', routes: [...ROUTES],
    production: false, buildId: null, dryRun: false,
  };
  let routesSet = false;
  const valued = ['--base-url', '--cdp', '--meeting', '--runs', '--out', '--routes', '--build-id'];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--production' || arg === '--dry-run') {
      args[arg === '--production' ? 'production' : 'dryRun'] = true;
      continue;
    }
    let matched = false;
    for (const name of valued) {
      const parsed = readOption(argv, i, name);
      if (!parsed) continue;
      i = parsed.next;
      matched = true;
      if (name === '--base-url') args.baseUrl = parsed.value;
      else if (name === '--cdp') args.cdp = parsed.value;
      else if (name === '--meeting') args.meeting = parsed.value;
      else if (name === '--runs') args.runs = Number(parsed.value);
      else if (name === '--out') args.out = parsed.value;
      else if (name === '--build-id') args.buildId = parsed.value;
      else {
        args.routes = parsed.value.split(',').map((v) => v.trim()).filter(Boolean)
          .map((v) => v.startsWith('/') ? v : `/${v}`);
        routesSet = true;
      }
      break;
    }
    if (!matched) throw new Error(`未知或不完整参数：${arg.startsWith('--') ? arg.split('=')[0] : '位置参数'}`);
  }
  if (!Number.isInteger(args.runs) || args.runs < 1) throw new Error('--runs 需要正整数');
  if (args.meeting && !/^[\w:.-]{1,128}$/.test(args.meeting)) throw new Error('--meeting 含不支持的字符或过长');
  if (args.buildId && !/^[\w:.-]{1,128}$/.test(args.buildId)) throw new Error('--build-id 含不支持的字符或过长');
  if (args.meeting && !routesSet) args.routes.push('/meetings/:id');
  if (!args.routes.length || args.routes.some((route) => !ALL_ROUTES.includes(route))) {
    throw new Error(`--routes 可选：${ALL_ROUTES.join(',')}`);
  }
  if (new Set(args.routes).size !== args.routes.length) throw new Error('--routes 不能重复');
  if (args.routes.includes('/meetings/:id') && !args.meeting) throw new Error('会场路由需要 --meeting <id>');
  const url = new URL(args.baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('--base-url 必须是不含凭据、查询和 hash 的 http(s) 地址');
  }
  args.baseUrl = `${url.origin}${url.pathname.replace(/\/$/, '')}`;
  if (!path.isAbsolute(args.out)) args.out = path.resolve(ROOT, args.out);
  return args;
}
function machineInfo() {
  return {
    cpu: os.cpus()[0]?.model ?? 'unknown', cores: os.cpus().length,
    totalMemGB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
    platform: os.platform(), arch: os.arch(), node: process.versions.node,
  };
}
async function waitReady(page, route) {
  await page.waitForFunction((current) => {
    if (current === '/chat') {
      return Boolean(document.querySelector('[data-testid="composer"]') || document.querySelector('h1'));
    }
    if (current.startsWith('/meetings/')) {
      return Boolean(document.querySelector('[data-testid="meeting-status-badge"]')
        || document.querySelector('[data-testid="meeting-members"]'));
    }
    return Boolean(document.querySelector('h1'));
  }, route, { timeout: TIMEOUT_MS });
}
async function navigate(page, route, phase, run, args, isolation) {
  const started = performance.now();
  const errors = {};
  const onError = (error) => {
    const category = categorizeError(error);
    errors[category] = (errors[category] ?? 0) + 1;
  };
  page.on('pageerror', onError);
  let httpStatus = null;
  const base = { route, phase, run, isolation, elapsedMs: null, httpStatus, pageerrorCategories: errors };
  try {
    const suffix = route === '/meetings/:id' ? route.replace(':id', encodeURIComponent(args.meeting)) : route;
    const response = await page.goto(`${args.baseUrl}${suffix}`, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
    httpStatus = response?.status() ?? null;
    if (httpStatus == null || httpStatus < 400) {
      await waitReady(page, route);
      await page.waitForTimeout(300);
    }
    const metrics = await page.evaluate(readNavigationMetrics);
    const ok = httpStatus == null || (httpStatus >= 200 && httpStatus < 400);
    return { ...base, httpStatus, elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
      ...metrics, ok, failure: ok ? null : { category: 'http-status', status: httpStatus } };
  } catch (error) {
    return { ...base, httpStatus, elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
      ok: false, failure: { category: categorizeError(error) } };
  } finally {
    page.off('pageerror', onError);
  }
}
async function interactions(page, route, run, navigationFailure = null) {
  const names = route === '/settings' ? INTERACTIONS.slice(2)
    : route === '/meetings/:id' ? INTERACTIONS.slice(0, 2) : [];
  const samples = [];
  for (const name of names) {
    if (navigationFailure) {
      samples.push({ name, run, status: 'skipped', reason: `not-run-navigation-${navigationFailure}`,
        latencyMs: null, pageerrorCategories: {} });
      continue;
    }
    const errors = {};
    const onError = (error) => {
      const category = categorizeError(error);
      errors[category] = (errors[category] ?? 0) + 1;
    };
    page.on('pageerror', onError);
    try {
      const result = await page.evaluate(runSafeInteraction, name);
      samples.push({ name, run, ...result, pageerrorCategories: errors });
    } catch (error) {
      samples.push({ name, run, status: 'failed', reason: `execution-${categorizeError(error)}`,
        latencyMs: null, pageerrorCategories: errors });
    } finally {
      page.off('pageerror', onError);
    }
  }
  return samples;
}
function report(args, samples, interactionSamples, browser, detectedBuildId = null, windowTarget = null) {
  const routeSummary = summarizeRoutes(samples, args.routes);
  const routes = routeSummary.map((summary) => ({
    ...summary, samples: samples.filter((sample) => sample.route === summary.route),
  }));
  const interactionNames = INTERACTIONS.filter((name) => name.startsWith('settings-')
    ? args.routes.includes('/settings') : args.routes.includes('/meetings/:id'));
  const interactionSummary = summarizeInteractions(interactionSamples, interactionNames);
  return {
    schemaVersion: '7.2-web-navigation-v1', collectedAt: new Date().toISOString(),
    productionFlagFromCli: args.production,
    buildId: args.buildId ?? detectedBuildId ?? samples.find((s) => s.buildId)?.buildId ?? null,
    buildIdSource: args.buildId ? 'cli' : detectedBuildId || samples.some((s) => s.buildId) ? 'page' : null,
    environmentNote: args.production ? '操作者显式声明 --production；脚本不自动推断运行模式。'
      : '未显式声明生产环境；不得与生产基线混合。',
    target: {
      loopback: ['127.0.0.1', 'localhost', '::1'].includes(new URL(args.baseUrl).hostname), hasBasePath: new URL(args.baseUrl).pathname.length > 1,
      cdpRole: windowTarget?.role ?? null, actualViewport: windowTarget?.innerWidth == null ? null : [windowTarget.innerWidth, windowTarget.innerHeight],
      viewportPolicy: args.cdp ? 'cdp-main-no-resize' : 'fresh-context-1440x900',
    },
    meetingProvided: Boolean(args.meeting), machine: machineInfo(), browser,
    requestedViewport: args.cdp ? null : VIEWPORT, runsRequested: args.runs, routesRequested: args.routes,
    methodology: {
      cold: '独立 context 时每轮新建 context 并首次完整文档导航，近似冷缓存；CDP 共享页模式无冷隔离，见逐条 isolation。',
      warm: '同一 context/page 在 cold 后第二次完整文档导航，不是 SPA 切换；CDP 共享页模式也不代表热缓存保证。',
      elapsedMs: 'Node 侧 goto 开始至路由就绪后等待 300ms 的墙钟时间。',
      ttfbMs: 'responseStart-requestStart；responseStartMs/domContentLoadedMs/loadEventMs 为 Navigation Timing。',
      readiness: '/chat 等 composer 或 h1；会场等状态徽标或成员列表；其他路由等 h1。',
      interactions: 'input/click 至可观察 DOM 变化的近似 INP，非官方 INP；只还原本地草稿/搜索，不保存设置。',
      longtask: '本文档 buffered longtask；导航为加载以来累计，交互仅计本次操作窗口；不支持为 null。',
      dataScale: 'listItems 为 li/tbody tr/会议行动项的启发式计数；会议成员和消息仅在会场路由统计。',
    },
    privacy: {
      collected: '路由模板、耗时、HTTP 状态、计数、错误类别；不记录实际会议 ID。',
      excluded: '不采集正文、prompt、token、请求体、请求 URL、截图或完整错误消息。',
      actions: '不发消息、不提交草稿、不停止 turn、不点设置保存；草稿和搜索值操作后还原。',
    },
    exclusionPolicy: {
      validNavigation: '就绪未超时且 HTTP 状态 <400；失败样本保留，不进入数值统计。', outliers: '不按耗时/DOM 自动剔除；中位数、p95、min、max 使用全部有效样本。',
      missingMetrics: '不支持的指标为 null，仅从该指标统计排除；其他指标仍有效。', interactions: '仅 measured 进入延迟统计；skipped/failed 全保留，不插补。',
    },
    dataScale: {
      meetingMembersMax: Math.max(0, ...samples.map((s) => s.meetingMembers ?? 0)), meetingMessagesMax: Math.max(0, ...samples.map((s) => s.meetingMessages ?? 0)),
      listItemsMaxByRoute: Object.fromEntries(args.routes.map((route) => [route, Math.max(0, ...samples.filter((s) => s.route === route).map((s) => s.listItems ?? 0))])),
    },
    summary: { routes: routeSummary, interactions: interactionSummary },
    routes,
    interactions: { summary: interactionSummary, samples: interactionSamples },
    failedSamples: { navigation: samples.filter((s) => !s.ok),
      interactions: interactionSamples.filter((s) => s.status === 'failed') },
  };
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.dryRun) {
    console.log(JSON.stringify({ dryRun: true, ...report(args, [], [], null) }, null, 2));
    return;
  }
  await import('../playwright-guard.mjs');
  const { chromium } = await import('playwright');
  const browser = args.cdp ? await chromium.connectOverCDP(args.cdp) : await chromium.launch({ headless: true });
  const samples = [];
  const interactionSamples = [];
  let sharedPage;
  let sharedWindow = null;
  let cdpShared = false;
  if (args.cdp) {
    const initialWindows = await listWindowIdentities(browser);
    const electronIdentity = initialWindows.some((win) => win.roleSupported);
    if (electronIdentity) {
      cdpShared = true;
      sharedWindow = findUniqueWindow(initialWindows, 'main');
      sharedPage = sharedWindow.page;
      // Electron/CDP 的 setViewportSize 可能调用 Browser.setWindowBounds，真实改写主窗尺寸。
      // 真机性能基线保持用户窗口，不做隐式 resize；报告记录实际 viewportWidth。
      console.log(`[cdp] verified unique main window; viewport=${sharedWindow.innerWidth}x${sharedWindow.innerHeight}`);
    } else {
      try {
        const context = await browser.newContext({ viewport: VIEWPORT });
        await context.newPage(); await context.close();
      } catch {
        throw new Error('CDP 不支持独立 context，且目标没有主进程窗口角色桥；禁止回退 arbitrary page');
      }
    }
  }
  try {
    for (const route of args.routes) {
      for (let run = 1; run <= args.runs; run += 1) {
        let context;
        let page = sharedPage;
        let isolation = cdpShared ? 'cdp-shared-page-no-context-isolation' : 'fresh-context';
        try {
          if (!cdpShared) {
            context = await browser.newContext({ viewport: VIEWPORT });
            page = await context.newPage();
          }
          await page.addInitScript(installInstrumentation);
          const cold = await navigate(page, route, 'cold', run, args, isolation);
          samples.push(cold);
          const warmIsolation = cdpShared ? isolation : 'same-context-repeat-navigation';
          const warm = await navigate(page, route, 'warm', run, args, warmIsolation);
          samples.push(warm);
          interactionSamples.push(...await interactions(page, route, run, warm.ok ? null : warm.failure.category));
          console.log(`[${route}] ${run}/${args.runs} cold=${cold.ok ? `${cold.elapsedMs}ms` : 'FAIL'} warm=${warm.ok ? `${warm.elapsedMs}ms` : 'FAIL'}`);
        } catch (error) {
          for (const phase of ['cold', 'warm']) {
            if (!samples.some((s) => s.route === route && s.run === run && s.phase === phase)) {
              samples.push({ route, run, phase, ok: false, isolation, pageerrorCategories: {},
                failure: { category: categorizeError(error) } });
            }
          }
        } finally {
          await context?.close().catch(() => {});
        }
      }
    }
    let detectedBuildId = null;
    try {
      detectedBuildId = await sharedPage?.evaluate(() => /^[\w:.-]{1,128}$/.test(window.__NEXT_DATA__?.buildId ?? '') ? window.__NEXT_DATA__.buildId : null);
    } catch { /* optional */ }
    const result = report(args, samples, interactionSamples,
      { mode: args.cdp ? 'cdp' : 'launch', version: browser.version() }, detectedBuildId, sharedWindow);
    await mkdir(path.dirname(args.out), { recursive: true });
    await writeFile(args.out, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    const valid = samples.filter((sample) => sample.ok).length;
    console.log(`报告：${args.out}；有效导航 ${valid}/${samples.length}；交互 ${interactionSamples.filter((s) => s.status === 'measured').length} 次已测量`);
    if (result.failedSamples.navigation.length || result.failedSamples.interactions.length) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[web-navigation] ${categorizeError(error)}: ${String(error?.message ?? error).slice(0, 180)}`);
    process.exitCode = 2;
  });
}
