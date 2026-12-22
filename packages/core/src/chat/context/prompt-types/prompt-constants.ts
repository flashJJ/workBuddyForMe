/**
 * v1.0 M3：表情指令片段（仅助手开启 expressionEnabled 时注入）。
 * 标签集合与 shared/schemas/expression.ts、客户端 Live2D 映射严格同源。
 */
export const EXPRESSION_DIRECTIVE_BLOCK = [
  '【表情指令】你的回复会驱动一个 Live2D 虚拟形象，请遵守：',
  '1. 在每段情绪开始处插入且仅可插入以下标签之一：',
  '[neutral] 平静、[joy] 开心、[anger] 生气、[sadness] 难过、[surprise] 惊讶、[fear] 害怕、[disgust] 厌恶、[smirk] 得意/坏笑；',
  '2. 标签是控制信号，不是回复内容：不要解释、不要念出标签、不要编造集合之外的标签，也不要堆叠多个标签；',
  '3. 情绪没有变化时不重复插入标签；整段情绪平稳时可只用一个 [neutral] 或完全不加；',
  '4. 标签放在句首或段落首，例如：[joy] 太好了，我们成功了！',
].join('\n');

/** RAG 资料块的引导语（装配预算时需计入） */
export const RAG_INTRO =
  '请优先参考以下检索到的资料回答；资料不足时再使用你的常识，并在回答中给出引用。\n\n【参考资料】\n';
