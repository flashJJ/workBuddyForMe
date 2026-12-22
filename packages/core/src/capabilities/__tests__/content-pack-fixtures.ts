import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  capabilityManifestSchema,
  capabilitySignaturePayload,
} from '@wbfm/shared/schemas';
import { buildTestPack, hashOf } from '../capability-test-helpers';

export function contentPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '测试统一内容包',
    description: '',
    actions: ['procedural:motion.wave'],
    requires: ['body'],
    interactions: [
      {
        id: 'pack.test-hello',
        triggerKey: 'touch::head::tap',
        priority: 'normal',
        cooldownMs: 500,
        actions: [{ type: 'controller.flashExpression', tag: 'joy', durationMs: 1000 }],
      },
    ],
    scenes: [
      {
        id: 'pack.test.nod',
        triggers: ['touch::head::tap'],
        beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'nod' } }],
      },
    ],
    ...over,
  };
}

export function contentPackZip(
  payload: Record<string, unknown>,
  options: { id?: string; version?: string; permissions?: string[]; extraManifest?: Record<string, unknown> } = {},
): Uint8Array {
  const body = JSON.stringify(payload, null, 2);
  return buildTestPack(
    {
      id: options.id ?? 'com.test.content-pack',
      version: options.version ?? '1.0.0',
      kind: 'content-pack',
      name: '测试统一内容包',
      description: 'U6-2 测试包',
      permissions: options.permissions ?? ['content:pack'],
      entry: 'payload/content-pack.json',
      dependencies: [],
      checksums: { 'payload/content-pack.json': hashOf(body) },
      ...(options.extraManifest ?? {}),
    },
    { 'payload/content-pack.json': body },
  );
}

export function signedPack(
  payload: Record<string, unknown>,
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  keyId: string,
): Uint8Array {
  const body = JSON.stringify(payload, null, 2);
  const manifest = capabilityManifestSchema.parse({
    id: 'com.test.signed-content',
    version: '1.0.0',
    kind: 'content-pack',
    name: '签名统一内容包',
    description: '',
    permissions: ['content:pack'],
    entry: 'payload/content-pack.json',
    dependencies: [],
    checksums: { 'payload/content-pack.json': hashOf(body) },
    signatureKeyId: keyId,
  });
  const signature = cryptoSign(
    null,
    Buffer.from(capabilitySignaturePayload(manifest)),
    privateKey,
  ).toString('base64');
  return buildTestPack(
    { ...manifest, signature },
    { 'payload/content-pack.json': body },
  );
}
