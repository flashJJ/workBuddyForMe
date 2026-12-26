import {
  BROWSER_OBSERVE_MAX_ELEMENTS,
  BROWSER_OBSERVE_NAME_MAX,
  BROWSER_OBSERVE_TEXT_MAX,
} from '@wbfm/shared/schemas';
import { SENSITIVE_FIELD_MASK, SENSITIVE_AUTOCOMPLETE_PATTERN, SENSITIVE_FIELD_NAME_PATTERN } from './browser-guard';

/** v7.9 Task 4：隔离浏览器只读 DOM/ARIA 观察（原始结构归一化、大变更判定与只读注入脚本）。 */

interface RawObservedElement {
  role: string;
  name: string;
  textSummary?: string;
  rect: { x: number; y: number; width: number; height: number };
  visible: boolean;
  disabled?: boolean;
  masked?: boolean;
  weakPath: string;
}

export interface RawBrowserObservation {
  dpr: number;
  scroll: { x: number; y: number };
  viewport: { width: number; height: number };
  signature: string;
  iframes: number;
  canvases: number;
  shadowRoots: number;
  elements: RawObservedElement[];
  truncated: boolean;
}

const ROLE_MAX = 40;
const WEAK_PATH_MAX = 200;
const MAX_VISITED_DEPTH = 40;
const ELEMENT_DELTA_THRESHOLD = 30;
const CHILD_DELTA_THRESHOLD = 4;
const TEXT_DELTA_THRESHOLD = 400;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function rectOf(value: unknown): { x: number; y: number; width: number; height: number } | null {
  if (!value || typeof value !== 'object') return null;
  const rect = value as Record<string, unknown>;
  if (![rect.x, rect.y, rect.width, rect.height].every(finite)) return null;
  if ((rect.width as number) < 0 || (rect.height as number) < 0) return null;
  return {
    x: rect.x as number, y: rect.y as number,
    width: rect.width as number, height: rect.height as number,
  };
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** 检查页面返回的原始观察结构；任何字段类型错误整包拒绝，交 OBSERVE_FAILED。 */
export function normalizeRawObservation(raw: unknown): RawBrowserObservation | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;
  if (!finite(input.dpr) || input.dpr <= 0) return null;
  const scroll = input.scroll as Record<string, unknown> | undefined;
  const viewport = input.viewport as Record<string, unknown> | undefined;
  if (!scroll || !viewport || !finite(scroll.x) || !finite(scroll.y) ||
      !finite(viewport.width) || !finite(viewport.height) ||
      viewport.width < 0 || viewport.height < 0) return null;
  if (typeof input.signature !== 'string' || input.signature.length > 120) return null;
  if (!Number.isSafeInteger(input.iframes) || (input.iframes as number) < 0 ||
      !Number.isSafeInteger(input.canvases) || (input.canvases as number) < 0 ||
      !Number.isSafeInteger(input.shadowRoots) || (input.shadowRoots as number) < 0) return null;
  if (!Array.isArray(input.elements) || typeof input.truncated !== 'boolean') return null;
  const elements: RawObservedElement[] = [];
  for (const item of input.elements) {
    if (!item || typeof item !== 'object') return null;
    const element = item as Record<string, unknown>;
    if (typeof element.role !== 'string' || !element.role.trim() ||
        typeof element.name !== 'string' || typeof element.weakPath !== 'string' ||
        typeof element.visible !== 'boolean') return null;
    const rect = rectOf(element.rect);
    if (!rect) return null;
    if (element.disabled !== undefined && typeof element.disabled !== 'boolean') return null;
    if (element.masked !== undefined && typeof element.masked !== 'boolean') return null;
    if (element.textSummary !== undefined && typeof element.textSummary !== 'string') return null;
    elements.push({
      role: cleanText(element.role, ROLE_MAX).toLowerCase(),
      name: cleanText(element.name, BROWSER_OBSERVE_NAME_MAX),
      ...(element.textSummary ? { textSummary: cleanText(element.textSummary, BROWSER_OBSERVE_TEXT_MAX) } : {}),
      rect, visible: element.visible,
      ...(element.disabled !== undefined ? { disabled: element.disabled } : {}),
      ...(element.masked === true ? { masked: true } : {}),
      weakPath: element.weakPath.slice(0, WEAK_PATH_MAX),
    });
  }
  return {
    dpr: input.dpr,
    scroll: { x: scroll.x as number, y: scroll.y as number },
    viewport: { width: viewport.width as number, height: viewport.height as number },
    signature: input.signature,
    iframes: input.iframes as number,
    canvases: input.canvases as number,
    shadowRoots: input.shadowRoots as number,
    elements,
    truncated: input.truncated,
  };
}

function signatureParts(signature: string): [number, number, number] | null {
  const parts = signature.split(':').map((part) => Number(part));
  if (parts.length !== 3 || parts.some((part) => !Number.isSafeInteger(part) || part < 0)) return null;
  return parts as [number, number, number];
}

/** 元素数/主体子节点数/正文长度大幅变化才升代际；轻微文本或滚动变化不整体失效。 */
export function isLargeDomSignatureChange(previous: string | null, next: string): boolean {
  if (previous === null) return false;
  const before = signatureParts(previous);
  const after = signatureParts(next);
  if (!before || !after) return true;
  return Math.abs(after[0] - before[0]) >= ELEMENT_DELTA_THRESHOLD ||
    Math.abs(after[1] - before[1]) >= CHILD_DELTA_THRESHOLD ||
    Math.abs(after[2] - before[2]) >= TEXT_DELTA_THRESHOLD;
}

/** 只读注入脚本：仅遍历 DOM 并读取几何/可访问名称，不点击、不聚焦、不写输入、不导航。 */
export function buildBrowserObserveScript(maxElements: number): string {
  const limit = Math.min(Math.max(Math.trunc(maxElements), 1), BROWSER_OBSERVE_MAX_ELEMENTS);
  return `(() => {
  const maxElements = ${limit};
  const roleByTag = {
    A: 'link', BUTTON: 'button', TEXTAREA: 'textbox', SELECT: 'combobox',
    H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading',
    IMG: 'img', NAV: 'navigation', MAIN: 'main', FORM: 'form', TABLE: 'table',
    UL: 'list', OL: 'list', LI: 'listitem', DIALOG: 'dialog',
    HEADER: 'banner', FOOTER: 'contentinfo',
  };
  const skipTags = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, META: 1, LINK: 1, HEAD: 1 };
  const structural = { navigation: 1, main: 1, form: 1, table: 1, list: 1, dialog: 1, banner: 1, contentinfo: 1 };
  const clean = (value, max) => String(value == null ? '' : value).replace(/\\s+/g, ' ').trim().slice(0, max);
  const sensitiveAuto = new RegExp(${JSON.stringify(SENSITIVE_AUTOCOMPLETE_PATTERN.source)}, 'i');
  const sensitiveName = new RegExp(${JSON.stringify(SENSITIVE_FIELD_NAME_PATTERN.source)}, 'i');
  const isSensitive = (el) => el.tagName === 'INPUT' && (
    (el.getAttribute('type') || '').toLowerCase() === 'password' ||
    sensitiveAuto.test(el.getAttribute('autocomplete') || '') ||
    sensitiveName.test((el.getAttribute('name') || '') + ' ' + (el.id || '')));
  const roleOf = (el) => {
    const explicit = clean(el.getAttribute('role'), 40).toLowerCase().split(' ')[0];
    if (explicit) return explicit;
    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'search') return 'searchbox';
      if (type === 'hidden') return '';
      return 'textbox';
    }
    if (el.tagName === 'A' && !el.hasAttribute('href')) return '';
    return roleByTag[el.tagName] || '';
  };
  const textOf = (el, role) => {
    if (structural[role]) return '';
    // 表单控件不读取当前输入值，避免密码/已输入凭据随观察响应外传。
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return '';
    return clean(el.innerText || el.textContent || '', 160);
  };
  const nameOf = (el, role) => {
    const aria = clean(el.getAttribute('aria-label'), 120);
    if (aria) return aria;
    const labelledBy = (el.getAttribute('aria-labelledby') || '').trim();
    if (labelledBy) {
      const joined = labelledBy.split(/\\s+/).map((id) => {
        const node = document.getElementById(id);
        return node ? (node.innerText || node.textContent || '') : '';
      }).join(' ');
      if (joined.trim()) return clean(joined, 120);
    }
    if (el.tagName === 'IMG') return clean(el.getAttribute('alt'), 120);
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      const placeholder = clean(el.getAttribute('placeholder') || el.getAttribute('title'), 120);
      if (placeholder) return placeholder;
      const id = el.id;
      if (id) {
        const label = Array.from(document.getElementsByTagName('label')).find((item) => item.htmlFor === id);
        if (label) return clean(label.innerText || label.textContent, 120);
      }
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') {
        return clean(el.getAttribute('value'), 120);
      }
      return '';
    }
    if (structural[role]) return '';
    return clean(el.innerText || el.textContent || '', 120);
  };
  const visibleOf = (el, rect) => {
    if (!(rect.width > 0 && rect.height > 0)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    return el.getAttribute('aria-hidden') !== 'true';
  };
  const elements = [];
  let truncated = false;
  let visited = 0;
  let shadowRoots = 0;
  const walk = (el, path, depth) => {
    if (!el || el.nodeType !== 1) return;
    if (elements.length >= maxElements) { truncated = true; return; }
    if (visited >= 4000 || depth > ${MAX_VISITED_DEPTH}) { truncated = true; return; }
    visited += 1;
    // 开放 Shadow DOM 不遍历也不伪装覆盖，只计数为缺口；closed root 无法检测。
    if (el.shadowRoot) shadowRoots += 1;
    if (!skipTags[el.tagName]) {
      const role = roleOf(el);
      if (role) {
        const rect = el.getBoundingClientRect();
        const sensitive = isSensitive(el);
        const textSummary = sensitive ? '' : textOf(el, role);
        elements.push({
          role,
          name: sensitive ? ${JSON.stringify(SENSITIVE_FIELD_MASK)} : nameOf(el, role),
          ...(textSummary ? { textSummary } : {}),
          ...(sensitive ? { masked: true } : {}),
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          visible: visibleOf(el, rect),
          ...(el.disabled || el.getAttribute('aria-disabled') === 'true' ? { disabled: true } : {}),
          weakPath: path,
        });
      }
    }
    const children = el.children || [];
    for (let i = 0; i < children.length; i += 1) {
      if (elements.length >= maxElements) { truncated = true; break; }
      walk(children[i], path + '/' + i, depth + 1);
    }
  };
  const root = document.body || document.documentElement;
  if (root) walk(root, '0', 0);
  const body = document.body;
  const textLength = body ? String(body.innerText || '').length : 0;
  return {
    dpr: window.devicePixelRatio || 1,
    scroll: { x: window.scrollX || 0, y: window.scrollY || 0 },
    viewport: { width: window.innerWidth || 0, height: window.innerHeight || 0 },
    signature: [
      document.getElementsByTagName('*').length,
      body ? body.childElementCount : 0,
      textLength,
    ].join(':'),
    iframes: document.querySelectorAll('iframe').length,
    canvases: document.querySelectorAll('canvas').length,
    shadowRoots,
    elements,
    truncated: truncated || elements.length > maxElements,
  };
})()`;
}
