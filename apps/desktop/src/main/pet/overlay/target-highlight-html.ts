/**
 * v7.9 Task 6：桌面目标框的受控静态页面（本地 data: URL）。
 * 无脚本、无远程资源、无 eval；仅用纯 CSS 绘制目标框与边缘标记，内容只包含已校验的数字与枚举色调。
 */
import type {
  TargetHighlightEdgeFlags,
  TargetHighlightLocalRect,
  TargetHighlightTone,
  TargetHighlightVisibleView,
} from './target-highlight-contract';

export const TARGET_HIGHLIGHT_CSP =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

const MAX_PX = 100_000;

function px(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_PX) {
    throw new Error('invalid target highlight geometry');
  }
  const rounded = Math.round(value * 100) / 100;
  return `${Object.is(rounded, -0) ? 0 : rounded}px`;
}

function parseLocalRect(raw: TargetHighlightLocalRect): TargetHighlightLocalRect {
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !Number.isFinite(raw.left) ||
    !Number.isFinite(raw.top) ||
    !Number.isFinite(raw.width) ||
    !Number.isFinite(raw.height) ||
    raw.width <= 0 ||
    raw.height <= 0
  ) {
    throw new Error('invalid target highlight rect');
  }
  return { left: raw.left, top: raw.top, width: raw.width, height: raw.height };
}

function sanitizeEdges(raw: TargetHighlightEdgeFlags): TargetHighlightEdgeFlags {
  return {
    left: raw?.left === true,
    top: raw?.top === true,
    right: raw?.right === true,
    bottom: raw?.bottom === true,
  };
}

const EDGE_MARKERS: ReadonlyArray<{ flag: keyof TargetHighlightEdgeFlags; html: string }> = [
  { flag: 'left', html: '<i class="edge edge-left"></i>' },
  { flag: 'top', html: '<i class="edge edge-top"></i>' },
  { flag: 'right', html: '<i class="edge edge-right"></i>' },
  { flag: 'bottom', html: '<i class="edge edge-bottom"></i>' },
];

/** 生成受控 HTML；只读取 view 的已知字段，忽略调用方对象上的任何额外属性。 */
export function buildTargetHighlightHtml(view: TargetHighlightVisibleView): string {
  const rect = parseLocalRect(view.targetRect);
  const tone: TargetHighlightTone = view.tone === 'uncertain' ? 'uncertain' : 'default';
  const clipped = sanitizeEdges(view.clipped);
  const edges = EDGE_MARKERS.filter((marker) => clipped[marker.flag]).map((marker) => marker.html).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${TARGET_HIGHLIGHT_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Target Highlight</title><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent}
*,*::before,*::after{box-sizing:border-box;pointer-events:none!important}
body{position:relative;user-select:none;-webkit-user-select:none}
.frame{position:fixed;left:${px(rect.left)};top:${px(rect.top)};width:${px(rect.width)};height:${px(rect.height)};border:2px solid var(--hl);border-radius:8px;box-shadow:0 0 0 1px rgba(15,23,42,.35),0 0 18px var(--glow)}
body.tone-default{--hl:rgba(125,211,252,.95);--glow:rgba(56,189,248,.4)}
body.tone-uncertain{--hl:rgba(253,224,71,.95);--glow:rgba(250,204,21,.4)}
body.tone-uncertain .frame{border-style:dashed}
.corner{position:absolute;width:14px;height:14px;border:3px solid var(--hl)}
.corner.tl{left:-3px;top:-3px;border-right:none;border-bottom:none}
.corner.tr{right:-3px;top:-3px;border-left:none;border-bottom:none}
.corner.bl{left:-3px;bottom:-3px;border-right:none;border-top:none}
.corner.br{right:-3px;bottom:-3px;border-left:none;border-top:none}
.edge{position:absolute;background:var(--hl);border-radius:2px}
.edge-left{left:-8px;top:50%;width:4px;height:28px;transform:translateY(-50%)}
.edge-top{top:-8px;left:50%;width:28px;height:4px;transform:translateX(-50%)}
.edge-right{right:-8px;top:50%;width:4px;height:28px;transform:translateY(-50%)}
.edge-bottom{bottom:-8px;left:50%;width:28px;height:4px;transform:translateX(-50%)}
</style></head><body class="tone-${tone}"><div class="frame" aria-hidden="true"><i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>${edges}</div></body></html>`;
}

export function buildTargetHighlightDataUrl(view: TargetHighlightVisibleView): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(buildTargetHighlightHtml(view))}`;
}
