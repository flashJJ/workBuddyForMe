/** v5.8 自传体记忆的内容红线与去重归一化（纯函数，便于单测）。 */

/** 用户指代：出现即说明这条更像操作者记忆，不属于「她自己」 */
const USER_REFERENCE = /用户|他(?=[\u4e00-\u9fff])|她(?=[\u4e00-\u9fff])|TA|对方/;
/** 用户敏感属性：仅当同时出现用户指代时丢弃；她自己的情绪不受影响 */
const SENSITIVE = /健康|疾病|病史|病历|抑郁|焦虑症|政治|党派|宗教|信仰|性取向|同性恋|收入|工资|存款|负债/;

/** 去掉空白与标点，用于相似判断 */
export function normalizeSelfContent(content: string): string {
  return content.replace(/[\s，。！？、；：,.!?;:'"“”‘’（）()【】[\]]/g, '');
}

/** 第一人称硬校验：必须写「我」，且不能以用户/第三人称开头 */
export function isFirstPersonSelfMemory(content: string): boolean {
  const text = content.trim();
  if (!text || text.length > 80) return false;
  if (!text.includes('我')) return false;
  if (/^(用户|他|她|TA|对方)/.test(text)) return false;
  if (text.includes('用户')) return false;
  return true;
}

/** 敏感属性红线：用户指代 + 敏感词同时出现即丢弃 */
export function hitsSensitiveAttribute(content: string): boolean {
  return USER_REFERENCE.test(content) && SENSITIVE.test(content);
}

/** 是否允许写入自传体记忆（内容级过滤，模型提示之外的兜底） */
export function isAcceptableSelfMemory(content: string): boolean {
  return isFirstPersonSelfMemory(content) && !hitsSensitiveAttribute(content);
}

/** 同主体内容相似：归一化后相等，或较短一方被较长一方包含且长度占比 ≥60% */
export function isSimilarSelfContent(a: string, b: string): boolean {
  const left = normalizeSelfContent(a);
  const right = normalizeSelfContent(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.length / long.length >= 0.6 && long.includes(short);
}
