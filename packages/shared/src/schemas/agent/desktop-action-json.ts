/**
 * v7.10 Task 0：桌面动作不可信输入的严格 JSON 解析与结构守卫。
 * 严格解析器逐字符实现：拒绝任意深度重复键、尾随内容、非对象根、非法语法；
 * 不使用 JSON.parse 后键覆盖的结果作为可信输入。
 */

import { MAX_JSON_DEPTH } from './json/strict-json-parser';

export {
  parseStrictJsonObject,
  type StrictJsonErrorCode,
  type StrictJsonParseResult,
} from './json/strict-json-parser';

/** 普通对象判定：非 null、非数组、非类实例/内建对象（原型为 Object.prototype 或 null）。 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 文本是否包含未配对的代理项（正确区分合法代理对）。 */
export function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return true;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

/** 深度扫描对象/数组键名，返回首个命中的受信任字段路径（未命中返回 null）。 */
export function findTrustedFieldPath(
  root: unknown,
  trustedFields: ReadonlySet<string>,
): string | null {
  const scan = (value: unknown, path: string, ancestors: Set<object>): string | null => {
    if (Array.isArray(value)) {
      if (ancestors.has(value)) return null;
      ancestors.add(value);
      for (let i = 0; i < value.length; i += 1) {
        const found = scan(value[i], `${path}[${i}]`, ancestors);
        if (found !== null) return found;
      }
      ancestors.delete(value);
      return null;
    }
    if (!isPlainObject(value)) return null;
    if (ancestors.has(value)) return null;
    ancestors.add(value);
    const keys = Object.keys(value);
    for (const key of keys) {
      if (trustedFields.has(key)) return path === '' ? key : `${path}.${key}`;
    }
    for (const key of keys) {
      const found = scan(value[key], path === '' ? key : `${path}.${key}`, ancestors);
      if (found !== null) return found;
    }
    ancestors.delete(value);
    return null;
  };
  return scan(root, '', new Set<object>());
}

/** 校验值树只含 JSON 兼容类型（有限数字/字符串/布尔/null/数组/普通对象），返回错误信息或 null。 */
export function validateJsonTree(root: unknown): string | null {
  const visit = (value: unknown, ancestors: Set<object>, depth: number): string | null => {
    if (depth > MAX_JSON_DEPTH) return '参数嵌套过深';
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return null;
    if (typeof value === 'number') {
      return Number.isFinite(value) ? null : '参数包含非有限数字';
    }
    if (typeof value !== 'object') return '参数只能是 JSON 对象、数组或基础类型';
    if (ancestors.has(value)) return '参数不能包含循环引用';
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        for (const item of value) {
          const error = visit(item, ancestors, depth + 1);
          if (error !== null) return error;
        }
        return null;
      }
      if (!isPlainObject(value)) return '参数只能是普通 JSON 对象';
      for (const key of Object.keys(value)) {
        const error = visit(value[key], ancestors, depth + 1);
        if (error !== null) return error;
      }
      return null;
    } finally {
      ancestors.delete(value);
    }
  };
  return visit(root, new Set<object>(), 0);
}

/** 递归冻结规范化结果（顶层与嵌套对象/数组均不可变）。 */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) deepFreeze(record[key]);
  }
  return value;
}
