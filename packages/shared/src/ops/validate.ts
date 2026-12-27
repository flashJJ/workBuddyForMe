import type { OpsJsonSchema } from './types';

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** v7.56：极简 JSON Schema 子集校验（object/string/number/boolean/array + required + enum + additionalProperties=false） */
export function validateOpsArgs(schema: OpsJsonSchema, raw: unknown): string | null {
  const value = raw ?? {};
  if (typeOf(value) !== schema.type) return `参数必须是 ${schema.type}`;
  if (schema.type === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (record[key] === undefined || record[key] === null) return `缺少必填参数：${key}`;
    }
    const properties = schema.properties ?? {};
    for (const [key, item] of Object.entries(record)) {
      if (item === undefined) continue;
      const property = properties[key];
      if (!property) {
        if (schema.additionalProperties === false) return `未知参数：${key}`;
        continue;
      }
      const error = validateOpsArgs(property, item);
      if (error) return `参数 ${key} 无效：${error}`;
    }
    return null;
  }
  if (schema.enum && !schema.enum.includes(String(value))) {
    return `取值必须是 ${schema.enum.join(' / ')} 之一`;
  }
  if (schema.type === 'array' && schema.items) {
    for (const [index, entry] of (value as unknown[]).entries()) {
      const error = validateOpsArgs(schema.items, entry);
      if (error) return `第 ${index + 1} 项无效：${error}`;
    }
  }
  return null;
}
