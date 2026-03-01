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
} from "@/components/git/diff/diff-types";

export interface ParsedDiff {
  /** 所有行数据 */
  rows: DiffRow[];
  /** 变更块列表（用于 Stage/Discard） */
  changes: IChangeRange[];
  /** 最大行号（用于决定行号列宽度） */
  maxLineNumber: number;
}

interface LineData {
  content: string;
  lineNumber: number;
}

interface PairedResult {
  type: "modified" | "deleted" | "added";
  del?: LineData;
  add?: LineData;
}

/**
 * 使用 LCS（最长公共子序列）智能配对 delete 和 add 行
 *
 * 优先匹配内容完全相同的行（保持相对顺序），
 * 剩余不匹配的行按位置配对为 Modified 或标记为纯删除/新增。
 *
 * 例：deletes=[A, B, C], adds=[X, A, B, C]
 * → LCS 匹配 A↔A, B↔B, C↔C，X 为纯新增
 */
function smartPairLines(deletes: LineData[], adds: LineData[]): PairedResult[] {
  const n = deletes.length;
  const m = adds.length;

  if (n === 0) {
    return adds.map((a) => ({ type: "added" as const, add: a }));
  }
  if (m === 0) {
    return deletes.map((d) => ({ type: "deleted" as const, del: d }));
  }

  // 计算 LCS DP 表（基于内容完全相等）
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array(m + 1).fill(0),
  );
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (deletes[i - 1].content === adds[j - 1].content) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // 回溯找到匹配的行对 [deleteIdx, addIdx]
  const matchedPairs: [number, number][] = [];
  let i = n,
    j = m;
  while (i > 0 && j > 0) {
    if (deletes[i - 1].content === adds[j - 1].content) {
      matchedPairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (dp[i - 1][j] > dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }
  matchedPairs.reverse();

  // 构建输出：在匹配对之间插入未匹配的行
  const result: PairedResult[] = [];
  let delIdx = 0;
  let addIdx = 0;

  for (const [matchDel, matchAdd] of matchedPairs) {
    // 处理此匹配对之前的未匹配行
    const unmatchedDels: LineData[] = [];
    const unmatchedAdds: LineData[] = [];

    while (delIdx < matchDel) {
      unmatchedDels.push(deletes[delIdx++]);
    }
    while (addIdx < matchAdd) {
      unmatchedAdds.push(adds[addIdx++]);
    }

    // 未匹配行按位置配对
    const pairCount = Math.min(unmatchedDels.length, unmatchedAdds.length);
    for (let k = 0; k < pairCount; k++) {
      result.push({
        type: "modified",
        del: unmatchedDels[k],
        add: unmatchedAdds[k],
      });
    }
    for (let k = pairCount; k < unmatchedDels.length; k++) {
      result.push({ type: "deleted", del: unmatchedDels[k] });
    }
    for (let k = pairCount; k < unmatchedAdds.length; k++) {
      result.push({ type: "added", add: unmatchedAdds[k] });
    }

    // 输出匹配对（内容相同，作为 Modified 以保持 side-by-side 对齐）
    result.push({
      type: "modified",
      del: deletes[matchDel],
      add: adds[matchAdd],
    });
    delIdx = matchDel + 1;
    addIdx = matchAdd + 1;
  }

  // 处理最后一批未匹配行
  const tailDels: LineData[] = [];
  const tailAdds: LineData[] = [];
  while (delIdx < n) {
    tailDels.push(deletes[delIdx++]);
  }
  while (addIdx < m) {
    tailAdds.push(adds[addIdx++]);
  }
  const tailPairCount = Math.min(tailDels.length, tailAdds.length);
  for (let k = 0; k < tailPairCount; k++) {
    result.push({ type: "modified", del: tailDels[k], add: tailAdds[k] });
  }
  for (let k = tailPairCount; k < tailDels.length; k++) {
    result.push({ type: "deleted", del: tailDels[k] });
  }
  for (let k = tailPairCount; k < tailAdds.length; k++) {
    result.push({ type: "added", add: tailAdds[k] });
  }

  return result;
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
    { context: Infinity },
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
      if (pendingDeletes.length === 0 && pendingAdds.length === 0) return;

      // 记录变更块范围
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

      // 使用 LCS（最长公共子序列）按内容匹配 delete 和 add 行
      // 这样"插入一行"场景下，后续内容相同的行会被正确配对
      const paired = smartPairLines(pendingDeletes, pendingAdds);

      for (const item of paired) {
        if (item.type === "modified") {
          const modifiedRow: IDiffRowModified = {
            type: DiffRowType.Modified,
            beforeData: {
              content: item.del!.content,
              lineNumber: item.del!.lineNumber,
            },
            afterData: {
              content: item.add!.content,
              lineNumber: item.add!.lineNumber,
            },
          };
          rows.push(modifiedRow);
        } else if (item.type === "deleted") {
          const deletedRow: IDiffRowDeleted = {
            type: DiffRowType.Deleted,
            data: {
              content: item.del!.content,
              lineNumber: item.del!.lineNumber,
            },
          };
          rows.push(deletedRow);
        } else {
          const addedRow: IDiffRowAdded = {
            type: DiffRowType.Added,
            data: {
              content: item.add!.content,
              lineNumber: item.add!.lineNumber,
            },
          };
          rows.push(addedRow);
        }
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

/**
 * 解析 Git 后端输出的 unified diff 字符串
 *
 * 格式示例：
 * ```
 * @@ -1,5 +1,7 @@
 *  context line
 * -deleted line
 * +added line
 *  context line
 * ```
 *
 * 输出格式与 parseDiff 完全一致的 ParsedDiff
 */
export function parseUnifiedDiff(
  unifiedDiff: string,
  originalText?: string,
): ParsedDiff {
  if (!unifiedDiff || !unifiedDiff.trim()) {
    return { rows: [], changes: [], maxLineNumber: 0 };
  }

  const lines = unifiedDiff.split("\n");
  const originalLines = originalText ? originalText.split(/\r?\n/) : [];
  const rows: DiffRow[] = [];
  const changes: IChangeRange[] = [];
  let maxLineNumber = 0;

  // 当前 hunk 的行号追踪
  let origLine = 0;
  let modLine = 0;

  // 暂存连续的 delete 和 add 行
  let pendingDeletes: LineData[] = [];
  let pendingAdds: LineData[] = [];

  const flushPending = () => {
    if (pendingDeletes.length === 0 && pendingAdds.length === 0) return;

    // 记录变更块范围
    changes.push({
      originalStartLine:
        pendingDeletes.length > 0 ? pendingDeletes[0].lineNumber : 0,
      originalEndLine:
        pendingDeletes.length > 0
          ? pendingDeletes[pendingDeletes.length - 1].lineNumber
          : 0,
      modifiedStartLine: pendingAdds.length > 0 ? pendingAdds[0].lineNumber : 0,
      modifiedEndLine:
        pendingAdds.length > 0
          ? pendingAdds[pendingAdds.length - 1].lineNumber
          : 0,
    });

    // 使用 LCS 智能配对
    const paired = smartPairLines(pendingDeletes, pendingAdds);

    for (const item of paired) {
      if (item.type === "modified") {
        const modifiedRow: IDiffRowModified = {
          type: DiffRowType.Modified,
          beforeData: {
            content: item.del!.content,
            lineNumber: item.del!.lineNumber,
          },
          afterData: {
            content: item.add!.content,
            lineNumber: item.add!.lineNumber,
          },
        };
        rows.push(modifiedRow);
      } else if (item.type === "deleted") {
        const deletedRow: IDiffRowDeleted = {
          type: DiffRowType.Deleted,
          data: {
            content: item.del!.content,
            lineNumber: item.del!.lineNumber,
          },
        };
        rows.push(deletedRow);
      } else {
        const addedRow: IDiffRowAdded = {
          type: DiffRowType.Added,
          data: {
            content: item.add!.content,
            lineNumber: item.add!.lineNumber,
          },
        };
        rows.push(addedRow);
      }
    }

    pendingDeletes = [];
    pendingAdds = [];
  };

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch) {
      // 先 flush 上一个 hunk 的 pending
      flushPending();

      const nextOrigLine = parseInt(hunkMatch[1], 10);
      const nextModLine = parseInt(hunkMatch[3], 10);

      // 如果有 originalText，填充上个变更块和当前变更块之间的未修改内容
      if (originalLines.length > 0) {
        const gapStartOrig = origLine === 0 ? 1 : origLine;
        const gapStartMod = modLine === 0 ? 1 : modLine;

        if (nextOrigLine > gapStartOrig) {
          for (let i = gapStartOrig; i < nextOrigLine; i++) {
            rows.push({
              type: DiffRowType.Context,
              beforeLineNumber: i,
              afterLineNumber: gapStartMod + (i - gapStartOrig),
              content: originalLines[i - 1] ?? "",
            });
            maxLineNumber = Math.max(
              maxLineNumber,
              i,
              gapStartMod + (i - gapStartOrig),
            );
          }
        }
      } else {
        // 如果没有完整的原始内容，回退到使用单纯的 Hunk 占位符
        const oldLines = hunkMatch[2] ? parseInt(hunkMatch[2], 10) : 1;
        const newLines = hunkMatch[4] ? parseInt(hunkMatch[4], 10) : 1;
        const hunkRow: IDiffRowHunk = {
          type: DiffRowType.Hunk,
          header: `@@ -${nextOrigLine},${oldLines} +${nextModLine},${newLines} @@`,
        };
        rows.push(hunkRow);
      }

      origLine = nextOrigLine;
      modLine = nextModLine;
      continue;
    }

    // 空行末尾不处理
    if (line === "" && lines.indexOf(line) === lines.length - 1) {
      continue;
    }

    const prefix = line[0];
    const content = line.substring(1);

    if (prefix === "-") {
      pendingDeletes.push({ content, lineNumber: origLine });
      maxLineNumber = Math.max(maxLineNumber, origLine);
      origLine++;
    } else if (prefix === "+") {
      pendingAdds.push({ content, lineNumber: modLine });
      maxLineNumber = Math.max(maxLineNumber, modLine);
      modLine++;
    } else if (prefix === " ") {
      // 上下文行：先 flush pending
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
    // 跳过其他类型的行（如 '\\' 表示 no newline at end of file）
  }

  // 最后 flush
  flushPending();

  // 补齐到文件结尾的无变更内容
  if (
    originalLines.length > 0 &&
    origLine > 0 &&
    origLine <= originalLines.length
  ) {
    const gapStartOrig = origLine;
    const gapStartMod = modLine;

    for (let i = gapStartOrig; i <= originalLines.length; i++) {
      rows.push({
        type: DiffRowType.Context,
        beforeLineNumber: i,
        afterLineNumber: gapStartMod + (i - gapStartOrig),
        content: originalLines[i - 1] ?? "",
      });
      maxLineNumber = Math.max(
        maxLineNumber,
        i,
        gapStartMod + (i - gapStartOrig),
      );
    }
  }

  return { rows: foldContextRows(rows), changes, maxLineNumber };
}
