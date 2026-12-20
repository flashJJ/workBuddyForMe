import { externalRefDigest, tailLabel } from './path-policy';
import type { ExternalObservationCandidate } from './types';

/**
 * v7.9 Task 3：Windows-MCP Snapshot 文本解析（只读、最小化、不伪造矩形）。
 * Snapshot 文本只给出元素中心坐标 `(x,y)` 与控件标签，不含宽高；本模块保留中心点
 * 与 provider 引用摘要，rect 恒为 null、actionable 恒为 false。
 */
export const WINDOWS_MCP_PROVIDER = 'external:windows-mcp' as const;

const ROLE_KIND: Record<string, ExternalObservationCandidate['kind']> = {
  button: 'button', 按钮: 'button', checkbox: 'button', 复选框: 'button', radiobutton: 'button',
  edit: 'text', 编辑: 'text', 文本框: 'text', text: 'text', 文本: 'text', textblock: 'text',
  document: 'text', 文档: 'text', link: 'point', hyperlink: 'point', 链接: 'point',
  listitem: 'file', 列表项: 'file', menuitem: 'point', 菜单项: 'point', tabitem: 'point',
  window: 'window', 窗口: 'window', pane: 'region', 窗格: 'region', group: 'region', 组: 'region',
};

export interface WindowsMcpSnapshotElement {
  lineIndex: number;
  role: string;
  name: string;
  center: { x: number; y: number } | null;
  action: string | null;
  windowTitle: string;
}

export interface WindowsMcpParsedSnapshot {
  windows: Array<{ title: string; elements: WindowsMcpSnapshotElement[] }>;
  truncated: boolean;
  elementCount: number;
}

const WINDOW_LINE = /(?:^|[│├└─\s])window\s+"([^"]*)"/gi;
const ELEMENT_LINE = /\((-?\d+),\s*(-?\d+)\)\s+([^\s"]+)\s+"([^"]*)"/;

function parseRoleKind(role: string): ExternalObservationCandidate['kind'] {
  return ROLE_KIND[role.trim().toLowerCase()] ?? 'point';
}

function unwrapSnapshotText(output: string): string {
  const trimmed = output.trim();
  if (!trimmed.startsWith('[')) return output;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((item) => typeof item === 'string')) {
      return parsed.join('\n');
    }
  } catch {
    // 不是 JSON 字符串数组则按原文解析
  }
  return output;
}

export function parseWindowsMcpSnapshot(output: string): WindowsMcpParsedSnapshot | null {
  if (typeof output !== 'string' || !output.trim()) return null;
  const text = unwrapSnapshotText(output);
  const lines = text.split(/\r?\n/);
  const windows: WindowsMcpParsedSnapshot['windows'] = [];
  let currentTitle = '';
  let currentElements: WindowsMcpSnapshotElement[] = [];
  let elementCount = 0;
  const flush = () => {
    if (!currentTitle && currentElements.length === 0) return;
    const existing = windows.find((win) => win.title === currentTitle);
    if (existing) existing.elements.push(...currentElements);
    else windows.push({ title: currentTitle, elements: currentElements });
    currentElements = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^\s*desktop\s*$/.test(line) || /^\s*(Active Desktop|All Desktops|Focused Window|Opened Windows|UI Tree|Cursor Position|Visible Displays)\s*:?/.test(line)) {
      continue;
    }
    const elementMatch = ELEMENT_LINE.exec(line);
    const windowMatch = WINDOW_LINE.exec(line);
    WINDOW_LINE.lastIndex = 0;
    if (windowMatch && !elementMatch) {
      flush();
      currentTitle = tailLabel(windowMatch[1] ?? '', 200);
      continue;
    }
    if (!elementMatch) continue;
    const x = Number(elementMatch[1]);
    const y = Number(elementMatch[2]);
    const role = tailLabel(elementMatch[3] ?? '', 60);
    const name = tailLabel(elementMatch[4] ?? '', 160);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !role) continue;
    const actionMatch = /\[action:\s*([^\]]+)\]/.exec(line);
    currentElements.push({
      lineIndex: i,
      role,
      name,
      center: { x, y },
      action: actionMatch ? tailLabel(actionMatch[1]!, 40) : null,
      windowTitle: currentTitle,
    });
    elementCount += 1;
  }
  flush();
  if (elementCount === 0 && windows.length === 0) return null;
  return {
    windows,
    truncated: /\[truncated:\s*reached/i.test(text),
    elementCount,
  };
}

export function windowsMcpElementsToCandidates(
  elements: readonly WindowsMcpSnapshotElement[],
  options: { maxCandidates?: number } = {},
): { candidates: ExternalObservationCandidate[]; total: number } {
  const max = Number.isInteger(options.maxCandidates) && (options.maxCandidates as number) > 0
    ? Math.min(options.maxCandidates as number, 200)
    : 50;
  const total = elements.length;
  const candidates = elements.slice(0, max).map((element): ExternalObservationCandidate => {
    const refSeed = `${element.windowTitle}|${element.role}|${element.name}|${element.center?.x ?? ''},${element.center?.y ?? ''}`;
    return {
      provider: WINDOWS_MCP_PROVIDER,
      rawRef: `snapshot:${element.lineIndex}:${externalRefDigest(refSeed)}`,
      label: element.name || '(无名称)',
      detail: `windows-mcp ${element.role}${element.action ? ` · ${element.action}` : ''}（中心点，无矩形）`,
      kind: parseRoleKind(element.role),
      windowTitleDigest: `sha256:${externalRefDigest(element.windowTitle)}`,
      ...(element.center ? { center: { ...element.center, space: 'physicalGlobal' as const } } : {}),
      rect: null,
      verificationState: 'unverified',
      actionable: false,
      unlocated: false,
      confidence: 0.4,
    };
  });
  return { candidates, total };
}
