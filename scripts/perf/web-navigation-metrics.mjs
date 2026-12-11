/** Browser-side instrumentation and privacy-safe aggregation for web-navigation.mjs. */

export const NAVIGATION_METRICS = [
  'elapsedMs', 'ttfbMs', 'responseStartMs', 'domContentLoadedMs', 'loadEventMs',
  'fcpMs', 'lcpMs', 'longtaskCount', 'longtaskMaxMs', 'domNodes', 'buttons',
  'scrollWidth', 'viewportWidth', 'meetingMembers', 'meetingMessages', 'listItems',
];

export const INTERACTION_METRICS = [
  'latencyMs', 'longtaskCount', 'longtaskMaxMs', 'domNodes', 'buttons', 'scrollWidth',
];

export function installInstrumentation() {
  if (window.__wbfmPerfInstalled) return;
  window.__wbfmPerfInstalled = true;
  window.__wbfmPerfLongTasks = [];
  window.__wbfmPerfLcp = null;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__wbfmPerfLongTasks.push(entry.duration);
      }
      if (window.__wbfmPerfLongTasks.length > 2000) {
        window.__wbfmPerfLongTasks.splice(0, 500);
      }
    }).observe({ type: 'longtask', buffered: true });
    window.__wbfmPerfLongtaskSupported = true;
  } catch {
    window.__wbfmPerfLongtaskSupported = false;
  }
  try {
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      if (entries.length) window.__wbfmPerfLcp = entries[entries.length - 1].startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    // LCP is optional; FCP and navigation timing remain available.
  }
}

export function readNavigationMetrics() {
  const navigation = performance.getEntriesByType('navigation')[0];
  const paint = performance.getEntriesByName('first-contentful-paint')[0];
  const tasks = window.__wbfmPerfLongTasks ?? [];
  const finite = (value) => (Number.isFinite(value) ? value : null);
  return {
    ttfbMs: finite(navigation ? navigation.responseStart - navigation.requestStart : null),
    responseStartMs: finite(navigation?.responseStart),
    domContentLoadedMs: finite(navigation?.domContentLoadedEventEnd),
    loadEventMs: navigation?.loadEventEnd > 0 ? navigation.loadEventEnd : null,
    fcpMs: finite(paint?.startTime),
    lcpMs: finite(window.__wbfmPerfLcp),
    longtaskCount: window.__wbfmPerfLongtaskSupported ? tasks.length : null,
    longtaskMaxMs: window.__wbfmPerfLongtaskSupported
      ? (tasks.length ? Math.max(...tasks) : 0)
      : null,
    domNodes: document.getElementsByTagName('*').length,
    buttons: document.querySelectorAll('button, [role="button"]').length,
    scrollWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    meetingMembers: document.querySelectorAll('[data-testid="meeting-members"] li').length || null,
    meetingMessages: document.querySelectorAll('[data-testid="meeting-transcript"] [data-seq]').length || null,
    listItems: document.querySelectorAll('li, tbody tr, [data-testid="meeting-action-item"]').length,
    buildId: /^[\w:.-]{1,128}$/.test(window.__NEXT_DATA__?.buildId ?? '')
      ? window.__NEXT_DATA__.buildId : null,
  };
}

/**
 * All actions are local draft/tab/search changes. They never submit a form,
 * send a message, stop a turn, or press a settings save button.
 */
export async function runSafeInteraction(name) {
  const tasks = window.__wbfmPerfLongTasks ?? [];
  const taskStart = tasks.length;
  const interactionTasks = () => tasks.slice(taskStart);
  const waitFor = async (predicate, timeoutMs = 2500) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const current = predicate();
      if (current) return current;
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    return predicate();
  };
  const setInputValue = (input, value) => {
    const prototype = input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const evidence = (status, latencyMs = null, reason = null) => ({
    status,
    latencyMs: latencyMs == null ? null : Math.round(latencyMs * 1000) / 1000,
    reason,
    longtaskCount: window.__wbfmPerfLongtaskSupported ? interactionTasks().length : null,
    longtaskMaxMs: window.__wbfmPerfLongtaskSupported
      ? (interactionTasks().length ? Math.max(...interactionTasks()) : 0) : null,
    domNodes: document.getElementsByTagName('*').length,
    buttons: document.querySelectorAll('button, [role="button"]').length,
    scrollWidth: document.documentElement.scrollWidth,
  });

  if (name.startsWith('meeting-')) {
    const input = document.querySelector('[data-testid="meeting-input"]');
    if (!input) return evidence('skipped', null, 'meeting-composer-not-present');
    const original = input.value;
    try {
      if (name === 'meeting-roll-call') {
        const button = document.querySelector('[data-testid="meeting-mention-members"] button');
        if (!button) return evidence('skipped', null, 'manual-mention-not-present');
        setInputValue(input, '');
        await waitFor(() => input.value === '');
        const before = input.value;
        const eventStart = performance.now();
        button.click();
        const changed = await waitFor(() => input.value !== before && input.value.includes('@'));
        return changed
          ? evidence('measured', performance.now() - eventStart)
          : evidence('failed', performance.now() - eventStart, 'no-observable-change');
      }
      if (name === 'meeting-no-mention-hint') {
        setInputValue(input, '');
        await waitFor(() => input.value === '');
        const eventStart = performance.now();
        setInputValue(input, 'wbfm-perf-draft');
        const visible = await waitFor(() => {
          const hint = document.querySelector('[data-testid="meeting-no-mention-hint"]');
          return Boolean(hint?.getClientRects().length);
        });
        return visible
          ? evidence('measured', performance.now() - eventStart)
          : evidence('failed', performance.now() - eventStart, 'no-observable-change');
      }
    } finally {
      setInputValue(input, original);
    }
  }

  if (name === 'settings-scope') {
    let wrapper = document.querySelector('[data-testid="settings-panel-background"]');
    if (!wrapper) {
      document.getElementById('panel-background')?.scrollIntoView({ block: 'center' });
      wrapper = await waitFor(() => document.querySelector('[data-testid="settings-panel-background"]'));
    }
    if (!wrapper) return evidence('skipped', null, 'background-panel-not-present');
    wrapper.scrollIntoView({ block: 'center' });
    const tab = await waitFor(() => document.querySelector('[data-testid="background-scope-pet"]'));
    if (!tab) return evidence('skipped', null, 'scope-control-not-present');
    const mainTab = document.querySelector('[data-testid="background-scope-main"]');
    mainTab?.click();
    await waitFor(() => mainTab?.getAttribute('aria-selected') === 'true');
    const eventStart = performance.now();
    tab.click();
    const changed = await waitFor(() => tab.getAttribute('aria-selected') === 'true');
    const result = changed
      ? evidence('measured', performance.now() - eventStart)
      : evidence('failed', performance.now() - eventStart, 'no-observable-change');
    mainTab?.click();
    return result;
  }

  if (name === 'settings-search') {
    const input = document.querySelector('[data-testid="settings-search"]');
    if (!input) return evidence('skipped', null, 'search-not-present');
    const original = input.value;
    try {
      const panelCount = () => document.querySelectorAll('[data-testid^="settings-panel-"]').length;
      const ready = await waitFor(() => panelCount() > 0);
      if (!ready) return evidence('skipped', null, 'settings-panels-not-present');
      setInputValue(input, '');
      await waitFor(() => panelCount() > 0);
      const before = panelCount();
      const eventStart = performance.now();
      setInputValue(input, 'wbfm-perf-no-results');
      const changed = await waitFor(() => panelCount() < before);
      return changed
        ? evidence('measured', performance.now() - eventStart)
        : evidence('failed', performance.now() - eventStart, 'no-observable-change');
    } finally {
      setInputValue(input, original);
    }
  }

  return evidence('skipped', null, 'unknown-interaction');
}

export function categorizeError(error) {
  const name = String(error?.name ?? '');
  const message = String(error?.message ?? '');
  if (name === 'TimeoutError' || /timeout/i.test(message)) return 'timeout';
  if (/hydrat/i.test(message)) return 'hydration';
  if (/chunk|dynamically imported module/i.test(message)) return 'chunk-load';
  if (/network|failed to fetch|load failed|ERR_/i.test(message)) return 'network';
  if (name === 'AbortError' || /aborted/i.test(message)) return 'abort';
  if (['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError'].includes(name)) {
    return name.replace(/Error$/, '').toLowerCase();
  }
  return 'other';
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

function statistics(values) {
  if (!values.length) return { n: 0, median: null, p95: null, min: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    n: sorted.length,
    median: round(median),
    p95: round(sorted[p95Index]),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
  };
}

function countCategories(samples, key) {
  const counts = {};
  for (const sample of samples) {
    for (const [category, count] of Object.entries(sample[key] ?? {})) {
      counts[category] = (counts[category] ?? 0) + count;
    }
  }
  return counts;
}

function countFailures(samples) {
  const counts = {};
  for (const sample of samples) {
    const category = sample.failure?.category;
    if (category) counts[category] = (counts[category] ?? 0) + 1;
  }
  return counts;
}

export function summarizeRoutes(samples, routes) {
  return routes.map((route) => {
    const forRoute = samples.filter((sample) => sample.route === route);
    const phases = {};
    for (const phase of ['cold', 'warm']) {
      const attempts = forRoute.filter((sample) => sample.phase === phase);
      const valid = attempts.filter((sample) => sample.ok);
      const metrics = {};
      for (const metric of NAVIGATION_METRICS) {
        const values = valid
          .map((sample) => sample[metric])
          .filter((value) => Number.isFinite(value));
        metrics[metric] = statistics(values);
      }
      phases[phase] = {
        attempts: attempts.length,
        validSamples: valid.length,
        failedSamples: attempts.length - valid.length,
        isolationModes: [...new Set(attempts.map((sample) => sample.isolation).filter(Boolean))],
        pageerrorCategories: countCategories(attempts, 'pageerrorCategories'),
        failureCategories: countFailures(attempts),
        metrics,
      };
    }
    return { route, phases };
  });
}

export function summarizeInteractions(samples, names) {
  const summary = {};
  for (const name of names) {
    const attempts = samples.filter((sample) => sample.name === name);
    const measured = attempts.filter((sample) => sample.status === 'measured');
    const metrics = {};
    for (const metric of INTERACTION_METRICS) {
      metrics[metric] = statistics(measured
        .map((sample) => sample[metric])
        .filter((value) => Number.isFinite(value)));
    }
    const skipReasons = {};
    const failureCategories = {};
    for (const sample of attempts) {
      const target = sample.status === 'skipped' ? skipReasons : failureCategories;
      if (sample.reason) target[sample.reason] = (target[sample.reason] ?? 0) + 1;
    }
    summary[name] = {
      attempts: attempts.length,
      measured: measured.length,
      skipped: attempts.filter((sample) => sample.status === 'skipped').length,
      failed: attempts.filter((sample) => sample.status === 'failed').length,
      skipReasons,
      failureCategories,
      pageerrorCategories: countCategories(attempts, 'pageerrorCategories'),
      metrics,
    };
  }
  return summary;
}
