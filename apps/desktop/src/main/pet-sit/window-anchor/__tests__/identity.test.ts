import { describe, expect, it } from 'vitest';
import {
  boundsLag,
  evaluateAnchorObservation,
  identityFromObservation,
  monitorKey,
  sameAnchorIdentity,
  sameMonitorGeometry,
} from '../identity';
import { TEST_WINDOW_PID, makeMonitor, makeObservation } from './test-harness';

describe('v7.11 Task 2：窗口锚点身份与资格过滤（TR-2.1）', () => {
  it('身份快照只保留不透明哈希（不含原始类名/userData）；同 HWND 任一身份变化即判复用', () => {
    const base = makeObservation();
    const identity = identityFromObservation(base);
    expect(identity).toMatchObject({ pid: TEST_WINDOW_PID, threadId: 88 });
    expect(identity.classHash).toMatch(/^[0-9a-f]{12}$/);
    expect(identity.userDataHash).toMatch(/^[0-9a-f]{12}$/);
    expect(identity.tokenHash).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(identity)).not.toContain('TestWindowClass');
    expect(JSON.stringify(identity)).not.toContain('abc123');

    expect(sameAnchorIdentity(identity, base)).toBe(true);
    for (const changed of [
      makeObservation({}, { hwnd: 7, className: 'ReusedClass' }),
      makeObservation({}, { hwnd: 7, userData: 'def456' }),
      makeObservation({}, { hwnd: 7, pid: TEST_WINDOW_PID + 1 }),
      makeObservation({}, { hwnd: 7, threadId: 99 }),
    ]) {
      expect(changed.identity.hwnd).toBe(7);
      expect(sameAnchorIdentity(identity, changed)).toBe(false);
    }
    expect(sameAnchorIdentity(identity, null)).toBe(false);
  });

  it('资格过滤复用 Task 1：排除原因映射明确且矩形非法拒绝', () => {
    const ownPid = 1000;
    const valid = evaluateAnchorObservation(makeObservation(), { ownPid });
    expect(valid).toEqual({ eligible: true, rectDip: { x: 400, y: 600, width: 500, height: 400 } });

    const cases: Array<[Partial<ReturnType<typeof makeObservation>>, string]> = [
      [{ visible: false }, 'window-hidden'],
      [{ minimized: true }, 'window-minimized'],
      [{ cloaked: true }, 'window-cloaked'],
      [{ toolWindow: true }, 'window-hidden'],
      [{ noActivate: true }, 'window-hidden'],
      [{ layered: true, layeredAlpha: 100 }, 'window-hidden'],
      [{ rectDip: { x: 0, y: 0, width: 20, height: 10 } }, 'no-legal-bounds'],
      [{ rectDip: { x: 0, y: 0, width: -1, height: 10 } }, 'rect-invalid'],
    ];
    for (const [patch, reason] of cases) {
      expect(evaluateAnchorObservation(makeObservation(patch), { ownPid }))
        .toEqual({ eligible: false, reason });
    }
    expect(evaluateAnchorObservation(makeObservation({}, { pid: ownPid }), { ownPid }))
      .toEqual({ eligible: false, reason: 'window-hidden' });
    expect(evaluateAnchorObservation(makeObservation({}, { hwnd: 0 }), { ownPid }))
      .toEqual({ eligible: false, reason: 'window-invalid' });
  });

  it('显示器几何比较/键与位置落后度量', () => {
    const a = makeMonitor();
    const b = makeMonitor();
    expect(sameMonitorGeometry(a, b)).toBe(true);
    expect(monitorKey(a)).toBe(monitorKey(b));
    expect(sameMonitorGeometry(a, makeMonitor({ scaleFactor: 1.75 }))).toBe(false);
    expect(sameMonitorGeometry(a, makeMonitor({ workAreaDip: { x: 0, y: 0, width: 1900, height: 1080 } }))).toBe(false);
    expect(sameMonitorGeometry(a, makeMonitor({ displayId: 'display-2' }))).toBe(false);
    expect(boundsLag({ x: 0, y: 0, width: 10, height: 10 }, { x: 35, y: -20, width: 10, height: 10 })).toBe(35);
  });
});
