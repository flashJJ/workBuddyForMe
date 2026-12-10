'use client';

import * as React from 'react';

/**
 * 设置分组首次接近视口前不挂载面板组件，只保留标题与最小占位。
 * 搜索、深链或跳组通过 forceMount 立即显示；一旦挂载就保持，避免来回滚动丢状态。
 */
export function SettingsSectionGate({
  section,
  forceMount = false,
  children,
}: {
  section: string;
  forceMount?: boolean;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = React.useState(forceMount);

  React.useEffect(() => {
    if (forceMount) {
      setMounted(true);
      return;
    }
    const node = ref.current;
    if (!node || mounted) return;
    if (typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active || !entries.some((entry) => entry.isIntersecting)) return;
      active = false;
      setMounted(true);
      observer.disconnect();
    }, { rootMargin: '400px' });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [forceMount, mounted]);

  return (
    <div
      ref={ref}
      data-testid={`settings-section-body-${section}`}
      data-mounted={mounted || forceMount}
      className={mounted || forceMount ? 'space-y-4 pt-4' : 'min-h-24 pt-4'}
    >
      {mounted || forceMount ? children : null}
    </div>
  );
}
