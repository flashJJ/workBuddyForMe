import * as React from 'react';

/**
 * v7.71 U2-1：跨命中盒单主指门控。
 * 同屏多指时仅首个落在任一命中盒上的指针生效；另一命中盒的 down/move/up 全部忽略，
 * 避免 head/body 各自长按或拖拽并发。挂载实例卸载时释放，模块级状态仅作用于单个 pet 渲染进程。
 */
let activeOwner: symbol | null = null;

export function useHitRegionGate() {
  const ownerRef = React.useRef<symbol | null>(null);
  if (!ownerRef.current) ownerRef.current = Symbol('pet-hit-region');
  const rejectedRef = React.useRef(false);

  React.useEffect(() => () => {
    if (activeOwner === ownerRef.current) activeOwner = null;
  }, []);

  return React.useMemo(() => ({
    claim(): boolean {
      if (activeOwner !== null && activeOwner !== ownerRef.current) {
        rejectedRef.current = true;
        return false;
      }
      activeOwner = ownerRef.current;
      rejectedRef.current = false;
      return true;
    },
    release(): void {
      if (activeOwner === ownerRef.current) activeOwner = null;
    },
    consumeRejectedClick(): boolean {
      if (!rejectedRef.current) return false;
      rejectedRef.current = false;
      return true;
    },
  }), []);
}
