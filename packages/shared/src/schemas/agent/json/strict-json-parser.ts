/**
 * 严格 JSON 解析器（从 desktop-action-json.ts 外提，守 260 行预警）。
 * 逐字符实现：拒绝任意深度重复键、尾随内容、非对象根、非法语法；
 * 不使用 JSON.parse 后键覆盖的结果作为可信输入。
 */
/** JSON 最大嵌套深度（防止恶意深层嵌套导致栈溢出）。 */
export const MAX_JSON_DEPTH = 128;
export type StrictJsonErrorCode = 'invalid_json' | 'duplicate_json_key';
export type StrictJsonParseResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errorCode: StrictJsonErrorCode; message: string };
class StrictJsonError extends Error {
  readonly errorCode: StrictJsonErrorCode;
  constructor(errorCode: StrictJsonErrorCode, message: string) {
    super(message);
    this.name = 'StrictJsonError';
    this.errorCode = errorCode;
  }
}
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isJsonWhitespace = (ch: string): boolean =>
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

/** 严格解析 JSON 文本，且根节点必须是对象（返回 null 原型对象）。 */
function parseStrictJsonObjectText(text: string): Record<string, unknown> {
  const length = text.length;
  let index = 0;
  const invalid = (message: string): never => {
    throw new StrictJsonError('invalid_json', message);
  };
  const skipWhitespace = (): void => {
    while (index < length && isJsonWhitespace(text.charAt(index))) index += 1;
  };
  const parseString = (): string => {
    if (text.charAt(index) !== '"') return invalid('期望字符串');
    index += 1;
    let out = '';
    while (index < length) {
      const ch = text.charAt(index);
      if (ch === '"') {
        index += 1;
        return out;
      }
      if (ch === '\\') {
        index += 1;
        if (index >= length) return invalid('转义序列不完整');
        const escaped = text.charAt(index);
        index += 1;
        if (escaped === '"' || escaped === '\\' || escaped === '/') out += escaped;
        else if (escaped === 'b') out += '\b';
        else if (escaped === 'f') out += '\f';
        else if (escaped === 'n') out += '\n';
        else if (escaped === 'r') out += '\r';
        else if (escaped === 't') out += '\t';
        else if (escaped === 'u') {
          const hex = text.slice(index, index + 4);
          if (hex.length !== 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) return invalid('非法的 \\u 转义');
          out += String.fromCharCode(Number.parseInt(hex, 16));
          index += 4;
        } else return invalid('非法的转义字符');
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) return invalid('字符串中包含未转义控制字符');
      out += ch;
      index += 1;
    }
    return invalid('字符串未闭合');
  };
  const parseNumber = (): number => {
    const start = index;
    if (text.charAt(index) === '-') index += 1;
    const intStart = index;
    while (index < length && isDigit(text.charAt(index))) index += 1;
    if (index === intStart) return invalid('非法的数字');
    if (index - intStart > 1 && text.charAt(intStart) === '0') return invalid('数字不允许前导零');
    if (text.charAt(index) === '.') {
      index += 1;
      const fractionStart = index;
      while (index < length && isDigit(text.charAt(index))) index += 1;
      if (index === fractionStart) return invalid('小数点后缺少数字');
    }
    const exponent = text.charAt(index);
    if (exponent === 'e' || exponent === 'E') {
      index += 1;
      const sign = text.charAt(index);
      if (sign === '+' || sign === '-') index += 1;
      const exponentStart = index;
      while (index < length && isDigit(text.charAt(index))) index += 1;
      if (index === exponentStart) return invalid('指数缺少数字');
    }
    return Number(text.slice(start, index));
  };
  const parseArray = (depth: number): unknown[] => {
    if (depth > MAX_JSON_DEPTH) return invalid('JSON 嵌套过深');
    index += 1;
    const result: unknown[] = [];
    skipWhitespace();
    if (text.charAt(index) === ']') {
      index += 1;
      return result;
    }
    for (;;) {
      skipWhitespace();
      if (index >= length) return invalid('数组未闭合');
      result.push(parseValue(depth + 1));
      skipWhitespace();
      const separator = text.charAt(index);
      if (separator === ',') {
        index += 1;
        continue;
      }
      if (separator === ']') {
        index += 1;
        return result;
      }
      return invalid('数组缺少逗号或右方括号');
    }
  };
  const parseObject = (depth: number): Record<string, unknown> => {
    if (depth > MAX_JSON_DEPTH) return invalid('JSON 嵌套过深');
    index += 1;
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    skipWhitespace();
    if (text.charAt(index) === '}') {
      index += 1;
      return result;
    }
    for (;;) {
      skipWhitespace();
      if (index >= length) return invalid('对象未闭合');
      if (text.charAt(index) !== '"') return invalid('对象键必须是字符串');
      const key = parseString();
      if (Object.prototype.hasOwnProperty.call(result, key)) {
        throw new StrictJsonError('duplicate_json_key', `JSON 中重复的键：${key}`);
      }
      skipWhitespace();
      if (text.charAt(index) !== ':') return invalid('对象键后缺少冒号');
      index += 1;
      skipWhitespace();
      result[key] = parseValue(depth + 1);
      skipWhitespace();
      const separator = text.charAt(index);
      if (separator === ',') {
        index += 1;
        continue;
      }
      if (separator === '}') {
        index += 1;
        return result;
      }
      return invalid('对象缺少逗号或右花括号');
    }
  };
  const parseValue = (depth: number): unknown => {
    skipWhitespace();
    if (depth > MAX_JSON_DEPTH) return invalid('JSON 嵌套过深');
    const ch = text.charAt(index);
    if (ch === '{') return parseObject(depth);
    if (ch === '[') return parseArray(depth);
    if (ch === '"') return parseString();
    if (ch === '-' || isDigit(ch)) return parseNumber();
    if (text.startsWith('true', index)) {
      index += 4;
      return true;
    }
    if (text.startsWith('false', index)) {
      index += 5;
      return false;
    }
    if (text.startsWith('null', index)) {
      index += 4;
      return null;
    }
    return invalid('非法的 JSON 值');
  };
  skipWhitespace();
  if (text.charAt(index) !== '{') return invalid('JSON 根节点必须是对象');
  const root = parseObject(0);
  skipWhitespace();
  if (index !== length) return invalid('JSON 存在尾随内容');
  return root;
}

/** 严格解析 JSON 对象文本（不可信输入入口）。 */
export function parseStrictJsonObject(text: string): StrictJsonParseResult {
  try {
    return { ok: true, value: parseStrictJsonObjectText(text) };
  } catch (error) {
    if (error instanceof StrictJsonError) {
      return { ok: false, errorCode: error.errorCode, message: error.message };
    }
    return { ok: false, errorCode: 'invalid_json', message: 'JSON 解析失败' };
  }
}
