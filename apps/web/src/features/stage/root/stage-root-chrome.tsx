import * as React from 'react';

/** 2D 暖光层（不做三维光照） */
export function StageWarmFilter({ color, opacity }: { color: string; opacity: number }) {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[5]"
      aria-hidden="true"
      data-testid="stage-warm-filter"
      style={{
        backgroundColor: color,
        opacity,
        mixBlendMode: 'soft-light',
      }}
    />
  );
}

/** 快捷键提示（与控制栏同隐显；截图不含） */
export function StageHideHint({
  narrow,
  showChrome,
  text,
}: {
  narrow: boolean;
  showChrome: boolean;
  text: string;
}) {
  return (
    <div
      className={`pointer-events-none absolute left-1/2 top-2 z-40 -translate-x-1/2 rounded bg-black/40 px-2 py-0.5 text-[11px] text-white/70 transition-opacity duration-300 ${narrow ? 'hidden' : ''}`}
      style={{ opacity: showChrome ? 1 : 0 }}
    >
      {text}
    </div>
  );
}
