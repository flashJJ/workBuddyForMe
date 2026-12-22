import { ApiError } from '@wbfm/shared/errors';
import { buildTestPack, hashOf } from '../capability-test-helpers';

export function catchError(fn: () => unknown): ApiError | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error as ApiError;
  }
}

export function skillPack(version: string, description = '技能'): Uint8Array {
  const skill = JSON.stringify({ name: 'guard-skill', description });
  return buildTestPack(
    {
      id: 'com.test.guard.skill',
      version,
      kind: 'skill',
      name: '守卫技能',
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies: [],
      checksums: { 'payload/skill.json': hashOf(skill) },
    },
    { 'payload/skill.json': skill },
  );
}

export function childPack(depVersion: string): Uint8Array {
  const skill = JSON.stringify({ name: 'guard-child', description: '依赖守卫技能' });
  return buildTestPack(
    {
      id: 'com.test.guard.child',
      version: '1.0.0',
      kind: 'skill',
      name: '从属技能',
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies: [{ id: 'com.test.guard.skill', version: depVersion }],
      checksums: { 'payload/skill.json': hashOf(skill) },
    },
    { 'payload/skill.json': skill },
  );
}

export function mcpPack(version: string): Uint8Array {
  const server = JSON.stringify({ name: 'guard-mcp', transport: 'stdio', command: 'node' });
  return buildTestPack(
    {
      id: 'com.test.guard.mcp',
      version,
      kind: 'mcp',
      name: '守卫 MCP',
      permissions: ['mcp:connect'],
      entry: 'payload/server.json',
      dependencies: [],
      checksums: { 'payload/server.json': hashOf(server) },
    },
    { 'payload/server.json': server },
  );
}

export function namedSkillPack(
  id: string,
  name: string,
  version: string,
  dependencies: Array<{ id: string; version?: string }> = [],
  coreVersion?: string,
): Uint8Array {
  const skill = JSON.stringify({ name, description: name });
  return buildTestPack(
    {
      id,
      version,
      kind: 'skill',
      name,
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies,
      ...(coreVersion ? { coreVersion } : {}),
      checksums: { 'payload/skill.json': hashOf(skill) },
    },
    { 'payload/skill.json': skill },
  );
}
