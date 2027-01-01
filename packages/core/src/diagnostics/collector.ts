import {
  DIAGNOSTIC_FORMAT_VERSION,
  type DiagnosticEntry,
  type DiagnosticManifest,
} from '@wbfm/shared/schemas';
import { APP_VERSION } from '@wbfm/shared/version';
import { getSchemaVersion } from '@wbfm/database';
import {
  DEFAULT_TIMEOUT_MS,
  README,
  assertWithinBudget,
  buildAuditVerify,
  buildCapabilities,
  buildErrorsLog,
  buildRunsSummary,
  buildSettingsSummary,
  buildServicePorts,
  buildVersions,
  sha256,
} from './builders';
import type {
  DiagnosticBundle,
  DiagnosticFile,
  DiagnosticsOptions,
  DiagnosticsSources,
} from './types';
export type {
  DiagnosticBundle,
  DiagnosticFile,
  DiagnosticsOptions,
  DiagnosticsSources,
} from './types';

export function collectDiagnostics(
  sources: DiagnosticsSources,
  options: DiagnosticsOptions = {},
): DiagnosticBundle {
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  assertWithinBudget(deadline);

  const generatedAt = new Date().toISOString();
  const contents: DiagnosticFile[] = [];
  const add = (path: string, content: string) => {
    assertWithinBudget(deadline);
    contents.push({ path, content });
  };

  add('versions.json', buildVersions(sources.db));
  add('audit-verify.json', buildAuditVerify(sources));
  add('capabilities.json', buildCapabilities(sources));
  add('runs-summary.json', buildRunsSummary(sources.db));
  add('settings-summary.json', buildSettingsSummary(sources));
  add('service-ports.json', buildServicePorts(sources));
  add('errors.log', buildErrorsLog(sources));
  add('README.txt', README);

  const entries: DiagnosticEntry[] = contents.map((file) => ({
    path: file.path,
    size: Buffer.byteLength(file.content, 'utf8'),
    sha256: sha256(file.content),
  }));
  const manifest: DiagnosticManifest = {
    formatVersion: DIAGNOSTIC_FORMAT_VERSION,
    appVersion: APP_VERSION,
    schemaVersion: getSchemaVersion(sources.db),
    platform: process.platform,
    arch: process.arch,
    generatedAt,
    entries,
  };
  const manifestFile = { path: 'manifest.json', content: JSON.stringify(manifest, null, 2) };
  return {
    generatedAt,
    manifest,
    files: [...contents, manifestFile],
  };
}
