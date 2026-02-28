/**
 * diff-parser.ts
 * 将两段文本解析为 DiffRow[] 用于渲染
 *
 * 核心思路（对标 GitHub Desktop）：
 * 1. 使用 diff 库的 structuredPatch 获得 hunks
 * 2. 将每个 hunk 中的行按类型归类
 * 3. 将连续的 delete+add 配对为 Modified 行（side-by-side 对齐）
 */

import { structuredPatch } from "diff";

import {
  DiffRowType,
  type DiffRow,
  type IDiffRowContext,
  type IDiffRowHunk,
  type IDiffRowAdded,
  type IDiffRowDeleted,
  type IDiffRowModified,
  type IDiffRowFoldedContext,
  type IChangeRange,
} from "./diff-types";

export interface ParsedDiff {
  /** 所有行数据 */
  rows: DiffRow[];
  /** 变更块列表（用于 Stage/Discard） */
  changes: IChangeRange[];
  /** 最大行号（用于决定行号列宽度） */
  maxLineNumber: number;
}

/**
 * 将原始文本和修改文本解析为 DiffRow 数组
 */
export function parseDiff(original: string, modified: string): ParsedDiff {
  const patch = structuredPatch(
    "original",
    "modified",
    original,
    modified,
    "",
    "",
    { context: 3 },
  );

  const rows: DiffRow[] = [];
  const changes: IChangeRange[] = [];
  let maxLineNumber = 0;

  // 跟踪上一个 hunk 的结束行，用于在 hunks 之间填充省略区
  let lastOrigLine = 0;
  let lastModLine = 0;

  for (const hunk of patch.hunks) {
    // 添加 Hunk 分隔符
    const hunkRow: IDiffRowHunk = {
      type: DiffRowType.Hunk,
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    };
    rows.push(hunkRow);

    // 当前 hunk 内的行号追踪
    let origLine = hunk.oldStart;
    let modLine = hunk.newStart;

    // 暂存连续的 delete 和 add 行，用于配对为 Modified
    let pendingDeletes: { content: string; lineNumber: number }[] = [];
    let pendingAdds: { content: string; lineNumber: number }[] = [];

    const flushPending = () => {
      // 将连续的 delete + add 配对为 Modified 行
      const pairCount = Math.min(pendingDeletes.length, pendingAdds.length);

      // 记录变更块范围
      if (pendingDeletes.length > 0 || pendingAdds.length > 0) {
        changes.push({
          originalStartLine:
            pendingDeletes.length > 0 ? pendingDeletes[0].lineNumber : 0,
          originalEndLine:
            pendingDeletes.length > 0
              ? pendingDeletes[pendingDeletes.length - 1].lineNumber
              : 0,
          modifiedStartLine:
            pendingAdds.length > 0 ? pendingAdds[0].lineNumber : 0,
          modifiedEndLine:
            pendingAdds.length > 0
              ? pendingAdds[pendingAdds.length - 1].lineNumber
              : 0,
        });
      }

      // 配对的行作为 Modified
      for (let i = 0; i < pairCount; i++) {
        const modifiedRow: IDiffRowModified = {
          type: DiffRowType.Modified,
          beforeData: {
            content: pendingDeletes[i].content,
            lineNumber: pendingDeletes[i].lineNumber,
          },
          afterData: {
            content: pendingAdds[i].content,
            lineNumber: pendingAdds[i].lineNumber,
          },
        };
        rows.push(modifiedRow);
      }

      // 多余的 delete（纯删除）
      for (let i = pairCount; i < pendingDeletes.length; i++) {
        const deletedRow: IDiffRowDeleted = {
          type: DiffRowType.Deleted,
          data: {
            content: pendingDeletes[i].content,
            lineNumber: pendingDeletes[i].lineNumber,
          },
        };
        rows.push(deletedRow);
      }

      // 多余的 add（纯新增）
      for (let i = pairCount; i < pendingAdds.length; i++) {
        const addedRow: IDiffRowAdded = {
          type: DiffRowType.Added,
          data: {
            content: pendingAdds[i].content,
            lineNumber: pendingAdds[i].lineNumber,
          },
        };
        rows.push(addedRow);
      }

      pendingDeletes = [];
      pendingAdds = [];
    };

    for (const line of hunk.lines) {
      const prefix = line[0]; // '+', '-', ' ', or '\'
      const content = line.substring(1);

      // 跳过 '\ No newline at end of file' 元数据标记
      if (prefix === "\\") {
        continue;
      }

      if (prefix === "-") {
        pendingDeletes.push({ content, lineNumber: origLine });
        maxLineNumber = Math.max(maxLineNumber, origLine);
        origLine++;
      } else if (prefix === "+") {
        pendingAdds.push({ content, lineNumber: modLine });
        maxLineNumber = Math.max(maxLineNumber, modLine);
        modLine++;
      } else {
        // 上下文行：先 flush 任何 pending 的变更
        flushPending();

        const contextRow: IDiffRowContext = {
          type: DiffRowType.Context,
          beforeLineNumber: origLine,
          afterLineNumber: modLine,
          content,
        };
        rows.push(contextRow);
        maxLineNumber = Math.max(maxLineNumber, origLine, modLine);
        origLine++;
        modLine++;
      }
    }

    // Hunk 结束：flush 剩余的 pending
    flushPending();

    lastOrigLine = origLine - 1;
    lastModLine = modLine - 1;
  }

  return { rows: foldContextRows(rows), changes, maxLineNumber };
}

/** 连续上下文行折叠阈值：超过此数量将折叠中间部分 */
const FOLD_THRESHOLD = 8;
/** 折叠时上下各保留的行数 */
const FOLD_MARGIN = 3;

/**
 * 将连续超过 FOLD_THRESHOLD 行的上下文行折叠，上下各保留 FOLD_MARGIN 行
 */
function foldContextRows(rows: DiffRow[]): DiffRow[] {
  const result: DiffRow[] = [];
  let contextBuffer: IDiffRowContext[] = [];

  const flushBuffer = () => {
    if (contextBuffer.length <= FOLD_THRESHOLD) {
      // 不超过阈值，直接保留
      result.push(...contextBuffer);
    } else {
      // 保留前 FOLD_MARGIN 行
      for (let i = 0; i < FOLD_MARGIN; i++) {
        result.push(contextBuffer[i]);
      }
      // 折叠中间行
      const foldedRows = contextBuffer.slice(
        FOLD_MARGIN,
        contextBuffer.length - FOLD_MARGIN,
      );
      const foldedRow: IDiffRowFoldedContext = {
        type: DiffRowType.FoldedContext,
        foldedCount: foldedRows.length,
        beforeStartLine: foldedRows[0].beforeLineNumber,
        afterStartLine: foldedRows[0].afterLineNumber,
        foldedRows,
      };
      result.push(foldedRow);
      // 保留后 FOLD_MARGIN 行
      for (
        let i = contextBuffer.length - FOLD_MARGIN;
        i < contextBuffer.length;
        i++
      ) {
        result.push(contextBuffer[i]);
      }
    }
    contextBuffer = [];
  };

  for (const row of rows) {
    if (row.type === DiffRowType.Context) {
      contextBuffer.push(row);
    } else {
      if (contextBuffer.length > 0) {
        flushBuffer();
      }
      result.push(row);
    }
  }

  // 最后一批上下文
  if (contextBuffer.length > 0) {
    flushBuffer();
  }

  return result;
}

/**
 * 计算行号列的显示宽度（字符数）
 */
export function getLineNumberWidth(maxLineNumber: number): number {
  return Math.max(3, String(maxLineNumber).length);
}
