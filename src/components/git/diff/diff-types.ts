/**
 * diff-types.ts
 * DiffViewer 的类型定义
 * 参考 GitHub Desktop 的 DiffRowType 设计
 */

/** 行类型枚举 */
export enum DiffRowType {
  /** 上下文行（两侧相同） */
  Context = "Context",
  /** Hunk 分隔符 (@@ ... @@) */
  Hunk = "Hunk",
  /** 新增行（仅右侧有内容） */
  Added = "Added",
  /** 删除行（仅左侧有内容） */
  Deleted = "Deleted",
  /** 修改行（左右两侧都有内容但不同，side-by-side 对齐显示） */
  Modified = "Modified",
  /** 折叠的上下文行（可展开） */
  FoldedContext = "FoldedContext",
}

/** 单侧行数据 */
export interface IDiffLineData {
  /** 行内容文本 */
  content: string;
  /** 源文件行号（1-based） */
  lineNumber: number;
}

/** 上下文行 */
export interface IDiffRowContext {
  type: DiffRowType.Context;
  /** 左侧行号 */
  beforeLineNumber: number;
  /** 右侧行号 */
  afterLineNumber: number;
  /** 行内容（两侧相同） */
  content: string;
}

/** Hunk 分隔行 */
export interface IDiffRowHunk {
  type: DiffRowType.Hunk;
  /** Hunk Header 文本, 如 @@ -1,4 +1,6 @@ */
  header: string;
}

/** 新增行 */
export interface IDiffRowAdded {
  type: DiffRowType.Added;
  data: IDiffLineData;
}

/** 删除行 */
export interface IDiffRowDeleted {
  type: DiffRowType.Deleted;
  data: IDiffLineData;
}

/** 修改行（左删右增对齐） */
export interface IDiffRowModified {
  type: DiffRowType.Modified;
  beforeData: IDiffLineData;
  afterData: IDiffLineData;
}

/** 折叠的上下文区域 */
export interface IDiffRowFoldedContext {
  type: DiffRowType.FoldedContext;
  /** 折叠的行数 */
  foldedCount: number;
  /** 折叠区域对应的左侧起始行号 */
  beforeStartLine: number;
  /** 折叠区域对应的右侧起始行号 */
  afterStartLine: number;
  /** 被折叠的原始行（用于展开） */
  foldedRows: IDiffRowContext[];
}

/** 联合类型 */
export type DiffRow =
  | IDiffRowContext
  | IDiffRowHunk
  | IDiffRowAdded
  | IDiffRowDeleted
  | IDiffRowModified
  | IDiffRowFoldedContext;

/** 选择状态 */
export interface IDiffSelection {
  /** 起始行所在的 rows 索引 */
  startIndex: number;
  /** 结束行所在的 rows 索引 */
  endIndex: number;
  /** 选择的侧面 */
  side: "LEFT" | "RIGHT";
  /** 是否激活 */
  active: boolean;
}

/** 变更块信息（用于 Stage/Discard/Comment） */
export interface IChangeRange {
  originalStartLine: number;
  originalEndLine: number;
  modifiedStartLine: number;
  modifiedEndLine: number;
  /** 明确选中的行（rows 数组的索引），如果不含此字段，代表处理该范围内的所有变更 */
  selectedRowIndices?: Set<number>;
}
