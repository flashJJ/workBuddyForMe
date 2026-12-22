import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { CapabilityTrustedKey } from '@wbfm/shared/schemas';
import {
  createDatabase,
  createInstalledEventScriptRepository,
  createReportWidgetRepository,
  createWorkflowRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { McpRegistry } from '../../mcp/registry';
import { createMotionService } from '../../services/media/motion-service';
import { createSkillService } from '../../skills/skill-service';
import { createCapabilityService } from '../capability-service';
import { buildFakeVrma } from '../capability-test-helpers';

export interface CapabilityServiceHarness {
  db: DatabaseInstance;
  root: string;
  skillsDir: string;
  skills: ReturnType<typeof createSkillService>;
  mcp: McpRegistry;
  workflows: ReturnType<typeof createWorkflowRepository>;
  motions: ReturnType<typeof createMotionService>;
  eventScripts: ReturnType<typeof createInstalledEventScriptRepository>;
  reportWidgets: ReturnType<typeof createReportWidgetRepository>;
  service: ReturnType<typeof createCapabilityService>;
  signatureSettings: {
    capabilitySignaturePolicy: 'off' | 'warn' | 'require';
    capabilityTrustedKeys: CapabilityTrustedKey[];
  };
}

export function createCapabilityServiceHarness(): CapabilityServiceHarness {
  const signatureSettings: CapabilityServiceHarness['signatureSettings'] = {
    capabilitySignaturePolicy: 'warn', capabilityTrustedKeys: [],
  };
  const root = mkdtempSync(join(tmpdir(), 'wbfm-cap-'));
  setDataRootForTest(root);
  const db = createDatabase();
  const skillsDir = join(root, 'skills');
  const skills = createSkillService({ db }, { skillsDir, seedBuiltins: false });
  const createServer = vi.fn(() => ({ id: 'server-1' })) as unknown as McpRegistry['createServer'];
  const removeServer = vi.fn() as unknown as McpRegistry['removeServer'];
  const mcp = { createServer, removeServer } as unknown as McpRegistry;
  const workflows = createWorkflowRepository(db);
  const motions = createMotionService(db);
  const eventScripts = createInstalledEventScriptRepository(db);
  const reportWidgets = createReportWidgetRepository(db);
  const service = createCapabilityService({
    db,
    skills,
    mcp,
    workflows,
    motions,
    eventScripts,
    reportWidgets,
    settings: { get: () => signatureSettings },
    rootDir: join(root, 'capabilities'),
    skillsDir,
    sampleMotionAsset: () => buildFakeVrma(),
  });
  return {
    db, root, skillsDir, skills, mcp, workflows, motions, eventScripts, reportWidgets, service,
    signatureSettings,
  };
}

export function disposeCapabilityServiceHarness(db: DatabaseInstance): void {
  db.close();
  resetDataRootForTest();
}
