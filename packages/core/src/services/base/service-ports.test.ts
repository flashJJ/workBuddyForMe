import { describe, expect, it, vi } from 'vitest';
import type { ServiceDeps } from './service-deps';
import {
  SERVICE_PORT_MANIFEST,
  formatServicePortSummary,
  inspectServicePorts,
  logServicePorts,
} from './service-ports';

const EXPECTED_KEYS = [
  'agentPolicy',
  'approvals',
  'artifacts',
  'audit',
  'bindAssistantTools',
  'breakers',
  'cancelRunTickets',
  'capabilityCatalog',
  'cipher',
  'closeBrowserSession',
  'confirmations',
  'db',
  'desktopRunControl',
  'events',
  'flowToolLister',
  'flowToolResolver',
  'mcp',
  'observationScene',
  'permissions',
  'pet',
  'search',
  'skills',
  'taskGrants',
  'taskRunner',
  'workPlans',
];

describe('v7.70 ARC-04 服务端口清单', () => {
  it('穷尽 ServiceDeps 全部 25 个端口（2 必需 / 23 可选），且均带职责与装配来源', () => {
    expect(Object.keys(SERVICE_PORT_MANIFEST).sort()).toEqual(EXPECTED_KEYS);
    const metas = Object.values(SERVICE_PORT_MANIFEST);
    expect(metas.filter((meta) => meta.kind === 'required').map((meta) => meta.kind)).toHaveLength(2);
    expect(metas.filter((meta) => meta.kind === 'optional')).toHaveLength(23);
    expect(SERVICE_PORT_MANIFEST.db.kind).toBe('required');
    expect(SERVICE_PORT_MANIFEST.cipher.kind).toBe('required');
    for (const meta of metas) {
      expect(meta.purpose.trim().length).toBeGreaterThan(0);
      expect(meta.wiredBy.trim().length).toBeGreaterThan(0);
    }
  });

  it('inspectServicePorts 分开报告已装配、可选缺省与必需缺失', () => {
    const minimal = inspectServicePorts({ db: {}, cipher: {} } as unknown as ServiceDeps);
    expect(minimal.declared).toBe(25);
    expect(minimal.required).toBe(2);
    expect(minimal.optional).toBe(23);
    expect(minimal.wired).toBe(2);
    expect(minimal.missingRequired).toEqual([]);
    expect(minimal.missingOptional).toHaveLength(23);
    expect(minimal.ports.find((port) => port.key === 'db')).toMatchObject({ kind: 'required', wired: true });
    expect(minimal.ports.find((port) => port.key === 'search')).toMatchObject({
      kind: 'optional',
      wired: false,
    });

    const empty = inspectServicePorts({} as ServiceDeps);
    expect(empty.missingRequired.sort()).toEqual(['cipher', 'db']);
    expect(empty.wired).toBe(0);
  });

  it('启动摘要与日志：正常只 info；必需端口缺失时额外 error', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ok = inspectServicePorts({ db: {}, cipher: {} } as unknown as ServiceDeps);
    expect(formatServicePortSummary(ok)).toContain('2/25 wired');
    expect(formatServicePortSummary(ok)).toContain('required 2/2');
    logServicePorts(ok);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('2/25 wired'));
    expect(error).not.toHaveBeenCalled();

    logServicePorts(inspectServicePorts({} as ServiceDeps));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('缺少必需服务端口'));
    info.mockRestore();
    error.mockRestore();
  });
});
