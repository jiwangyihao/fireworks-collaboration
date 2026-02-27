/**
 * inline-diff.ts
 * 计算两行文本的行内差异（word-level diff），
 * 返回 HTML 标记以高亮变化的字符/单词。
 *
 * GitHub 风格：修改的字符使用更深的背景色
 * - 删除侧：深红色 (#ffc0c0)
 * - 新增侧：深绿色 (#a7f3d0 / #abf2bc)
 */

import { diffWordsWithSpace } from "diff";

/** 差异片段 */
export interface DiffToken {
  /** 片段文本 */
  value: string;
  /** 是否被添加 */
  added: boolean;
  /** 是否被删除 */
  removed: boolean;
}

/**
 * 计算两个字符串的行内差异
 * 返回 token 列表，每个 token 标注 added/removed
 */
export function computeInlineDiff(
  before: string,
  after: string,
): { beforeTokens: DiffToken[]; afterTokens: DiffToken[] } {
  const changes = diffWordsWithSpace(before, after);

  const beforeTokens: DiffToken[] = [];
  const afterTokens: DiffToken[] = [];

  for (const change of changes) {
    if (change.added) {
      afterTokens.push({
        value: change.value,
        added: true,
        removed: false,
      });
    } else if (change.removed) {
      beforeTokens.push({
        value: change.value,
        added: false,
        removed: true,
      });
    } else {
      // 相同部分两侧都有
      beforeTokens.push({
        value: change.value,
        added: false,
        removed: false,
      });
      afterTokens.push({
        value: change.value,
        added: false,
        removed: false,
      });
    }
  }

  return { beforeTokens, afterTokens };
}
