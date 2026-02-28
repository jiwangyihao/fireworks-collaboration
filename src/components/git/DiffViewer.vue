<script setup lang="ts">
/**
 * DiffViewer.vue (v2)
 * 基于原生 HTML 的 Side-by-Side Diff 查看器
 *
 * 参考 GitHub Desktop 的实现方式，完全移除 Monaco Editor 依赖
 * 使用纯 HTML <div> 渲染 + CSS 样式实现
 */
import { ref, computed, watch, onBeforeUnmount } from "vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import { useGitStore } from "../../stores/git";
import {
  parseDiff,
  getLineNumberWidth,
  type ParsedDiff,
} from "./diff/diff-parser";
import {
  DiffRowType,
  type DiffRow,
  type IDiffSelection,
  type IChangeRange,
} from "./diff/diff-types";
import DiffRowComponent from "./diff/DiffRow.vue";

const props = defineProps<{
  original: string;
  modified: string;
  path?: string;
  isStaged?: boolean;
  /** 是否显示行级评论按钮（PR 审查场景） */
  showComments?: boolean;
  /** 是否显示暂存/丢弃操作按钮（变更管理场景） */
  showStaging?: boolean;
}>();

const emit = defineEmits<{
  (e: "discarded"): void;
  (e: "staged"): void;
  (e: "unstaged"): void;
  (
    e: "comment-lines",
    range: { startLine: number; endLine: number; side: "LEFT" | "RIGHT" },
  ): void;
}>();

const gitStore = useGitStore();
const containerRef = ref<HTMLElement | null>(null);
const scrollContainerRef = ref<HTMLElement | null>(null);

// === 解析 Diff ===
const parsedDiff = computed<ParsedDiff>(() => {
  return parseDiff(props.original, props.modified);
});

// rows 用 ref 管理（支持折叠展开）
const rows = ref<DiffRow[]>([]);
watch(
  () => parsedDiff.value,
  (newParsed) => {
    rows.value = [...newParsed.rows];
  },
  { immediate: true },
);

const changes = computed(() => parsedDiff.value.changes);
const lineNumberWidth = computed(() =>
  getLineNumberWidth(parsedDiff.value.maxLineNumber),
);

/** 展开折叠的上下文区域 */
const expandFold = (index: number) => {
  const row = rows.value[index];
  if (row.type !== DiffRowType.FoldedContext) return;

  // 用原始的上下文行替换折叠行
  const newRows = [...rows.value];
  newRows.splice(index, 1, ...row.foldedRows);
  rows.value = newRows;
};

// === 原始文本和修改文本的行数组（用于 patch 生成） ===
const originalLines = computed(() => props.original.split("\n"));
const modifiedLines = computed(() => props.modified.split("\n"));

const originalHasTrailingNewline = computed(
  () => props.original.endsWith("\n") || props.original.endsWith("\r\n"),
);
const modifiedHasTrailingNewline = computed(
  () => props.modified.endsWith("\n") || props.modified.endsWith("\r\n"),
);

// === 虚拟滚动 ===
const VIRTUAL_THRESHOLD = 200; // 行数超过此值则启用虚拟化
const ROW_HEIGHT = 20; // 每行固定高度（px）
const useVirtual = computed(() => rows.value.length > VIRTUAL_THRESHOLD);

const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: rows.value.length,
    getScrollElement: () => scrollContainerRef.value,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  })),
);

const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems());
const totalVirtualHeight = computed(() => rowVirtualizer.value.getTotalSize());

// === 选择状态 ===
const selection = ref<IDiffSelection>({
  startIndex: -1,
  endIndex: -1,
  side: "LEFT",
  active: false,
});
const isDragging = ref(false);
const hoveredRowIndex = ref(-1);

// === Overlay 按钮（Stage/Discard） ===
interface OverlayButton {
  id: string;
  changeIndex: number;
  /** 按钮绑定到哪一行（rows 的索引） */
  rowIndex: number;
  isDeletion: boolean;
  change: IChangeRange;
}

const overlayButtons = computed<OverlayButton[]>(() => {
  if (!props.path) return [];

  const buttons: OverlayButton[] = [];
  const diffChanges = changes.value;
  const allRows = rows.value;

  for (let ci = 0; ci < diffChanges.length; ci++) {
    const change = diffChanges[ci];
    const isDeletion =
      change.modifiedEndLine === 0 ||
      change.modifiedEndLine < change.modifiedStartLine;

    // 找到此 change 对应的第一行在 rows 中的索引
    const rowIndex = allRows.findIndex((row) => {
      if (
        row.type === DiffRowType.Deleted ||
        row.type === DiffRowType.Modified
      ) {
        const lineNum =
          row.type === DiffRowType.Deleted
            ? row.data.lineNumber
            : row.beforeData.lineNumber;
        return lineNum === change.originalStartLine;
      }
      if (row.type === DiffRowType.Added) {
        return row.data.lineNumber === change.modifiedStartLine;
      }
      return false;
    });

    if (rowIndex >= 0) {
      buttons.push({
        id: `btn-${ci}`,
        changeIndex: ci,
        rowIndex,
        isDeletion,
        change,
      });
    }
  }
  return buttons;
});

// === 搜索功能 ===
const searchVisible = ref(false);
const searchQuery = ref("");
const searchInputRef = ref<HTMLInputElement | null>(null);
const currentMatchIndex = ref(0);

/** 搜索匹配项：返回匹配行的索引 */
const searchMatches = computed<number[]>(() => {
  const query = searchQuery.value.trim().toLowerCase();
  if (!query) return [];

  const matches: number[] = [];
  const allRows = rows.value;

  for (let i = 0; i < allRows.length; i++) {
    const row = allRows[i];
    let content = "";

    if (row.type === DiffRowType.Context) {
      content = row.content;
    } else if (row.type === DiffRowType.Added) {
      content = row.data.content;
    } else if (row.type === DiffRowType.Deleted) {
      content = row.data.content;
    } else if (row.type === DiffRowType.Modified) {
      content = row.beforeData.content + " " + row.afterData.content;
    } else if (row.type === DiffRowType.Hunk) {
      content = row.header;
    }

    if (content.toLowerCase().includes(query)) {
      matches.push(i);
    }
  }

  return matches;
});

const searchMatchCount = computed(() => searchMatches.value.length);

/** 当前高亮的匹配行索引 */
const currentMatchRowIndex = computed(() => {
  if (searchMatches.value.length === 0) return -1;
  const idx = currentMatchIndex.value % searchMatches.value.length;
  return searchMatches.value[idx];
});

/** 某行是否是搜索匹配行 */
const isSearchMatch = (index: number): boolean => {
  return searchMatches.value.includes(index);
};

/** 某行是否是当前高亮的搜索匹配行 */
const isCurrentSearchMatch = (index: number): boolean => {
  return currentMatchRowIndex.value === index;
};

/** 跳转到下一个匹配 */
const goToNextMatch = () => {
  if (searchMatches.value.length === 0) return;
  currentMatchIndex.value =
    (currentMatchIndex.value + 1) % searchMatches.value.length;
  scrollToMatch();
};

/** 跳转到上一个匹配 */
const goToPrevMatch = () => {
  if (searchMatches.value.length === 0) return;
  currentMatchIndex.value =
    (currentMatchIndex.value - 1 + searchMatches.value.length) %
    searchMatches.value.length;
  scrollToMatch();
};

/** 滚动到当前匹配行 */
const scrollToMatch = () => {
  const rowIdx = currentMatchRowIndex.value;
  if (rowIdx < 0) return;

  const container = scrollContainerRef.value;
  if (!container) return;

  const rowHeight = 20;
  const targetTop = rowIdx * rowHeight;
  const containerHeight = container.clientHeight;

  // 将匹配行滚动到容器中间
  container.scrollTop = Math.max(0, targetTop - containerHeight / 2);
};

/** 打开搜索栏 */
const openSearch = () => {
  searchVisible.value = true;
  // 下一帧聚焦输入框
  setTimeout(() => {
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
  }, 50);
};

/** 关闭搜索栏 */
const closeSearch = () => {
  searchVisible.value = false;
  searchQuery.value = "";
  currentMatchIndex.value = 0;
};

/** 监听 Ctrl+F */
const handleKeyDown = (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "f") {
    e.preventDefault();
    e.stopPropagation();
    openSearch();
  }
  if (e.key === "Escape" && searchVisible.value) {
    closeSearch();
  }
};

// 搜索 query 变化时重置索引
watch(searchQuery, () => {
  currentMatchIndex.value = 0;
});

// === Gutter 交互 ===
const onGutterMouseDown = (index: number, side: "LEFT" | "RIGHT") => {
  // 允许任意行被选中（Hunk 除外）
  const row = rows.value[index];
  if (!row || row.type === DiffRowType.Hunk) {
    return;
  }

  selection.value = {
    startIndex: index,
    endIndex: index,
    side,
    active: true,
  };
  isDragging.value = true;

  const onMouseMove = (e: MouseEvent) => {
    if (!isDragging.value) return;
    const container = scrollContainerRef.value;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const y = e.clientY - rect.top + container.scrollTop;
    const rowHeight = 20;
    const targetIndex = Math.max(
      0,
      Math.min(rows.value.length - 1, Math.floor(y / rowHeight)),
    );

    selection.value = {
      ...selection.value,
      endIndex: targetIndex,
    };
  };

  const onMouseUp = () => {
    isDragging.value = false;
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
  };

  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp, { once: true });
};

const onGutterMouseEnter = (index: number) => {
  hoveredRowIndex.value = index;
};

const onGutterMouseLeave = (_index: number) => {
  hoveredRowIndex.value = -1;
};

/** 获取某行的行号（用于 comment-lines 事件） */
const getRowLineNumber = (
  row: DiffRow,
  side: "LEFT" | "RIGHT",
): number | null => {
  if (row.type === DiffRowType.Context) {
    return side === "LEFT" ? row.beforeLineNumber : row.afterLineNumber;
  } else if (row.type === DiffRowType.Added) {
    return row.data.lineNumber;
  } else if (row.type === DiffRowType.Deleted) {
    return row.data.lineNumber;
  } else if (row.type === DiffRowType.Modified) {
    return side === "LEFT"
      ? row.beforeData.lineNumber
      : row.afterData.lineNumber;
  }
  return null;
};

const onCommentClick = (index: number, side: "LEFT" | "RIGHT") => {
  // 如果有选区且此行在选区范围内，使用整个选区的范围
  if (selection.value.active) {
    const selStart = Math.min(
      selection.value.startIndex,
      selection.value.endIndex,
    );
    const selEnd = Math.max(
      selection.value.startIndex,
      selection.value.endIndex,
    );

    if (index >= selStart && index <= selEnd) {
      // 从选区中提取行号范围
      const effectiveSide = selection.value.side;
      let startLine: number | null = null;
      let endLine: number | null = null;

      for (let i = selStart; i <= selEnd; i++) {
        const row = rows.value[i];
        if (!row) continue;
        const ln = getRowLineNumber(row, effectiveSide);
        if (ln !== null) {
          if (startLine === null) startLine = ln;
          endLine = ln;
        }
      }

      if (startLine !== null && endLine !== null) {
        emit("comment-lines", {
          startLine,
          endLine,
          side: effectiveSide,
        });
        return;
      }
    }
  }

  // 无选区或点击不在选区内，使用单行
  const row = rows.value[index];
  if (!row) return;
  const lineNumber = getRowLineNumber(row, side);
  if (lineNumber === null) return;

  emit("comment-lines", {
    startLine: lineNumber,
    endLine: lineNumber,
    side,
  });
};

// === 判断行是否在选择范围内 ===
const isRowSelected = (index: number): boolean => {
  if (!selection.value.active) return false;
  const start = Math.min(selection.value.startIndex, selection.value.endIndex);
  const end = Math.max(selection.value.startIndex, selection.value.endIndex);
  return index >= start && index <= end;
};

// === 选区浮动操作栏 ===
/** 选区中是否包含变更行（用来决定是否显示 Stage/Discard 按钮） */
const selectionHasChanges = computed(() => {
  if (!selection.value.active) return false;
  const start = Math.min(selection.value.startIndex, selection.value.endIndex);
  const end = Math.max(selection.value.startIndex, selection.value.endIndex);
  for (let i = start; i <= end; i++) {
    const row = rows.value[i];
    if (
      row &&
      (row.type === DiffRowType.Added ||
        row.type === DiffRowType.Deleted ||
        row.type === DiffRowType.Modified)
    ) {
      return true;
    }
  }
  return false;
});

/** 选区操作栏的位置（基于选区第一行） */
const selectionActionTop = computed(() => {
  if (!selection.value.active) return "0px";
  const startIdx = Math.min(
    selection.value.startIndex,
    selection.value.endIndex,
  );
  return `${startIdx * 20}px`;
});

/** 根据选区范围构造一个对应的 IChangeRange（用于 patch 生成） */
const getSelectionChangeRange = (): IChangeRange | null => {
  if (!selection.value.active) return null;
  const start = Math.min(selection.value.startIndex, selection.value.endIndex);
  const end = Math.max(selection.value.startIndex, selection.value.endIndex);

  // 找到选区内覆盖的 change，合并行号范围
  let orgStart = Infinity,
    orgEnd = 0;
  let modStart = Infinity,
    modEnd = 0;
  let hasChange = false;

  for (let i = start; i <= end; i++) {
    const row = rows.value[i];
    if (!row) continue;
    if (row.type === DiffRowType.Deleted) {
      hasChange = true;
      orgStart = Math.min(orgStart, row.data.lineNumber);
      orgEnd = Math.max(orgEnd, row.data.lineNumber);
    } else if (row.type === DiffRowType.Added) {
      hasChange = true;
      modStart = Math.min(modStart, row.data.lineNumber);
      modEnd = Math.max(modEnd, row.data.lineNumber);
    } else if (row.type === DiffRowType.Modified) {
      hasChange = true;
      orgStart = Math.min(orgStart, row.beforeData.lineNumber);
      orgEnd = Math.max(orgEnd, row.beforeData.lineNumber);
      modStart = Math.min(modStart, row.afterData.lineNumber);
      modEnd = Math.max(modEnd, row.afterData.lineNumber);
    }
  }

  if (!hasChange) return null;

  return {
    originalStartLine: orgStart === Infinity ? 0 : orgStart,
    originalEndLine: orgEnd === 0 ? 0 : orgEnd,
    modifiedStartLine: modStart === Infinity ? 0 : modStart,
    modifiedEndLine: modEnd === 0 ? 0 : modEnd,
  };
};

// === 找到 change 对应的 row 位置（用于 overlay 按钮定位） ===
const getButtonTop = (btn: OverlayButton): string => {
  return `${btn.rowIndex * 20}px`;
};

// === Stage / Unstage / Discard ===
const handleStageHunk = async (change: IChangeRange) => {
  if (!props.path) return;

  const orgLines = originalLines.value;
  const modLines = modifiedLines.value;
  const CONTEXT_LINES = 3;

  const orgStart = change.originalStartLine;
  const orgEnd = change.originalEndLine;
  const modStart = change.modifiedStartLine;
  const modEnd = change.modifiedEndLine;

  const isAddition = orgEnd === 0 || orgEnd < orgStart;
  const isDeletion = modEnd === 0 || modEnd < modStart;

  const orgLineCount = orgLines.length;

  // 计算上下文范围
  let preCtxEnd: number;
  if (isAddition) {
    preCtxEnd = Math.min(orgLineCount, modStart - 1);
  } else {
    preCtxEnd = orgStart > 0 ? orgStart - 1 : 0;
  }
  const preCtxStart = Math.max(1, preCtxEnd - CONTEXT_LINES + 1);

  let postCtxStart: number;
  if (isAddition) {
    postCtxStart = modStart;
  } else {
    postCtxStart = orgEnd + 1;
  }
  const postCtxEnd = Math.min(orgLineCount, postCtxStart + CONTEXT_LINES - 1);

  // 计算 change 行数
  const orgChangeLen =
    orgEnd >= orgStart && orgStart > 0 ? orgEnd - orgStart + 1 : 0;
  const modChangeLen =
    modEnd >= modStart && modStart > 0 ? modEnd - modStart + 1 : 0;

  // 处理文件末尾无换行符的追加情况
  const isAppendNoNewline =
    isAddition && !originalHasTrailingNewline.value && modStart > orgLineCount;

  const effectivePreCtxEnd = isAppendNoNewline ? preCtxEnd - 1 : preCtxEnd;
  const effectivePreCtxLen =
    effectivePreCtxEnd >= preCtxStart
      ? effectivePreCtxEnd - preCtxStart + 1
      : 0;

  // 裁剪尾部空行
  let adjustedPostCtxEnd = postCtxEnd;
  while (
    adjustedPostCtxEnd >= postCtxStart &&
    orgLines[adjustedPostCtxEnd - 1]?.trim() === ""
  ) {
    adjustedPostCtxEnd--;
  }
  const postCtxLen =
    adjustedPostCtxEnd >= postCtxStart
      ? adjustedPostCtxEnd - postCtxStart + 1
      : 0;

  // 计算 hunk header
  let finalOrgLen = effectivePreCtxLen;
  let finalModLen = effectivePreCtxLen;

  if (isAppendNoNewline) {
    finalOrgLen += 1;
    finalModLen += 1;
  }
  finalOrgLen += orgChangeLen;
  finalModLen += modChangeLen;
  finalOrgLen += postCtxLen;
  finalModLen += postCtxLen;

  const hunkOrgStart =
    effectivePreCtxLen > 0 ? preCtxStart : orgStart > 0 ? orgStart : 1;
  const hunkModStart = hunkOrgStart;

  // 构建 patch
  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;
  patch += `@@ -${hunkOrgStart},${finalOrgLen} +${hunkModStart},${finalModLen} @@\n`;

  // Pre-context
  for (let i = preCtxStart; i <= effectivePreCtxEnd && i > 0; i++) {
    patch += " " + (orgLines[i - 1] ?? "") + "\n";
  }

  // 处理末尾无换行符追加
  if (isAppendNoNewline && preCtxEnd >= preCtxStart) {
    const lastOrigLine = orgLines[preCtxEnd - 1] ?? "";
    patch += "-" + lastOrigLine + "\n";
    patch += "\\ No newline at end of file\n";
    patch += "+" + lastOrigLine + "\n";
  }

  // 删除的行
  if (orgChangeLen > 0) {
    for (let i = orgStart; i <= orgEnd; i++) {
      patch += "-" + (orgLines[i - 1] ?? "") + "\n";
    }
  }

  // 新增的行
  if (modChangeLen > 0) {
    for (let i = modStart; i <= modEnd; i++) {
      patch += "+" + (modLines[i - 1] ?? "") + "\n";
    }
  }

  // Post-context
  for (
    let i = postCtxStart;
    i <= adjustedPostCtxEnd && i <= orgLineCount;
    i++
  ) {
    patch += " " + (orgLines[i - 1] ?? "") + "\n";
  }

  try {
    await gitStore.applyPatch(patch);
    emit("staged");
  } catch (e) {
    console.error("Failed to stage hunk", e);
  }
};

const handleUnstageHunk = async (change: IChangeRange) => {
  if (!props.path) return;

  const orgLines = originalLines.value; // HEAD
  const modLines = modifiedLines.value; // INDEX
  const CONTEXT_LINES = 3;

  let orgStart = change.originalStartLine;
  let orgEnd = change.originalEndLine;
  let modStart = change.modifiedStartLine;
  let modEnd = change.modifiedEndLine;

  const isAddition = orgEnd === 0 || orgEnd < orgStart;
  const isDeletion = modEnd === 0 || modEnd < modStart;

  const modLineCount = modLines.length;
  const destLineCount = orgLines.length;

  let preCtxStart: number, preCtxEnd: number;
  let postCtxStart: number, postCtxEnd: number;

  if (isAddition) {
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  } else if (isDeletion) {
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES + 1);
    preCtxEnd = modStart;
    postCtxStart = modStart + 1;
    postCtxEnd = Math.min(modLineCount, modStart + CONTEXT_LINES);
  } else {
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  }

  const isAppendNoNewline =
    isAddition && !originalHasTrailingNewline.value && modStart > destLineCount;

  if (isAppendNoNewline) {
    if (preCtxEnd >= preCtxStart) preCtxEnd--;
    modStart--;
    orgStart = destLineCount;
    orgEnd = destLineCount;
  }

  if (preCtxEnd < preCtxStart) preCtxEnd = preCtxStart - 1;
  if (postCtxEnd < postCtxStart) postCtxEnd = postCtxStart - 1;

  let adjustedPostCtxEnd = postCtxEnd;
  while (
    adjustedPostCtxEnd >= postCtxStart &&
    modLines[adjustedPostCtxEnd - 1]?.trim() === ""
  ) {
    adjustedPostCtxEnd--;
  }

  const preCtxLen = preCtxEnd >= preCtxStart ? preCtxEnd - preCtxStart + 1 : 0;
  const postCtxLen =
    adjustedPostCtxEnd >= postCtxStart
      ? adjustedPostCtxEnd - postCtxStart + 1
      : 0;

  const removeLen =
    modStart > 0 && modEnd >= modStart ? modEnd - modStart + 1 : 0;
  const addLen = orgStart > 0 && orgEnd >= orgStart ? orgEnd - orgStart + 1 : 0;

  const hunkOldStart =
    preCtxLen > 0 ? preCtxStart : modStart > 0 ? modStart : 1;
  const hunkOldLen = preCtxLen + removeLen + postCtxLen;
  const hunkNewStart = hunkOldStart;
  const hunkNewLen = preCtxLen + addLen + postCtxLen;

  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;
  patch += `@@ -${hunkOldStart},${hunkOldLen} +${hunkNewStart},${hunkNewLen} @@\n`;

  const addPatchLine = (
    prefix: string,
    content: string,
    isLastSource: boolean,
    isLastDest: boolean,
  ) => {
    const isSourceNoNewline =
      (prefix === " " || prefix === "-") &&
      isLastSource &&
      !modifiedHasTrailingNewline.value;
    const isDestNoNewline =
      (prefix === " " || prefix === "+") &&
      isLastDest &&
      !originalHasTrailingNewline.value;

    patch += prefix + content + "\n";
    if (isSourceNoNewline || isDestNoNewline) {
      patch += "\\ No newline at end of file\n";
    }
  };

  for (let i = preCtxStart; i <= preCtxEnd; i++) {
    const isLastSource =
      i === modLineCount && adjustedPostCtxEnd < postCtxStart;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  if (removeLen > 0) {
    for (let i = modStart; i <= modEnd; i++) {
      const isLastSource =
        i === modLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("-", modLines[i - 1] ?? "", isLastSource, false);
    }
  }

  if (addLen > 0) {
    for (let i = orgStart; i <= orgEnd; i++) {
      const isLastDest =
        i === destLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("+", orgLines[i - 1] ?? "", false, isLastDest);
    }
  }

  for (let i = postCtxStart; i <= adjustedPostCtxEnd; i++) {
    const isLastSource = i === modLineCount;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  try {
    await gitStore.applyPatch(patch);
    emit("unstaged");
  } catch (e) {
    console.error("Failed to unstage hunk", e);
  }
};

const handleDiscardHunk = async (change: IChangeRange) => {
  if (!props.path) return;

  const orgLines = originalLines.value;
  const modLines = modifiedLines.value;
  const CONTEXT_LINES = 3;

  let orgStart = change.originalStartLine;
  let orgEnd = change.originalEndLine;
  let modStart = change.modifiedStartLine;
  let modEnd = change.modifiedEndLine;

  const isAddition = orgEnd === 0 || orgEnd < orgStart;
  const isDeletion = modEnd === 0 || modEnd < modStart;

  const modLineCount = modLines.length;
  const destLineCount = orgLines.length;

  let preCtxStart: number, preCtxEnd: number;
  let postCtxStart: number, postCtxEnd: number;

  if (isAddition) {
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  } else if (isDeletion) {
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES + 1);
    preCtxEnd = modStart;
    postCtxStart = modStart + 1;
    postCtxEnd = Math.min(modLineCount, modStart + CONTEXT_LINES);
  } else {
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  }

  const isAppendNoNewline =
    isAddition && !originalHasTrailingNewline.value && modStart > destLineCount;

  if (isAppendNoNewline) {
    if (preCtxEnd >= preCtxStart) preCtxEnd--;
    modStart--;
    orgStart = destLineCount;
    orgEnd = destLineCount;
  }

  if (preCtxEnd < preCtxStart) preCtxEnd = preCtxStart - 1;
  if (postCtxEnd < postCtxStart) postCtxEnd = postCtxStart - 1;

  let adjustedPostCtxEnd = postCtxEnd;
  while (
    adjustedPostCtxEnd >= postCtxStart &&
    modLines[adjustedPostCtxEnd - 1]?.trim() === ""
  ) {
    adjustedPostCtxEnd--;
  }

  const preCtxLen = preCtxEnd >= preCtxStart ? preCtxEnd - preCtxStart + 1 : 0;
  const postCtxLen =
    adjustedPostCtxEnd >= postCtxStart
      ? adjustedPostCtxEnd - postCtxStart + 1
      : 0;

  const removeLen =
    modStart > 0 && modEnd >= modStart ? modEnd - modStart + 1 : 0;
  const addLen = orgStart > 0 && orgEnd >= orgStart ? orgEnd - orgStart + 1 : 0;

  const hunkOldStart =
    preCtxLen > 0 ? preCtxStart : modStart > 0 ? modStart : 1;
  const hunkOldLen = preCtxLen + removeLen + postCtxLen;
  const hunkNewStart = hunkOldStart;
  const hunkNewLen = preCtxLen + addLen + postCtxLen;

  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;
  patch += `@@ -${hunkOldStart},${hunkOldLen} +${hunkNewStart},${hunkNewLen} @@\n`;

  const addPatchLine = (
    prefix: string,
    content: string,
    isLastSource: boolean,
    isLastDest: boolean,
  ) => {
    const isSourceNoNewline =
      (prefix === " " || prefix === "-") &&
      isLastSource &&
      !modifiedHasTrailingNewline.value;
    const isDestNoNewline =
      (prefix === " " || prefix === "+") &&
      isLastDest &&
      !originalHasTrailingNewline.value;

    patch += prefix + content + "\n";
    if (isSourceNoNewline || isDestNoNewline) {
      patch += "\\ No newline at end of file\n";
    }
  };

  for (let i = preCtxStart; i <= preCtxEnd; i++) {
    const isLastSource =
      i === modLineCount && adjustedPostCtxEnd < postCtxStart;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  if (removeLen > 0) {
    for (let i = modStart; i <= modEnd; i++) {
      const isLastSource =
        i === modLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("-", modLines[i - 1] ?? "", isLastSource, false);
    }
  }

  if (addLen > 0) {
    for (let i = orgStart; i <= orgEnd; i++) {
      const isLastDest =
        i === destLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("+", orgLines[i - 1] ?? "", false, isLastDest);
    }
  }

  for (let i = postCtxStart; i <= adjustedPostCtxEnd; i++) {
    const isLastSource = i === modLineCount;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  try {
    await gitStore.discardHunk(patch);
    emit("discarded");
  } catch (e) {
    console.error("Failed to discard hunk", e);
  }
};

// === 按钮点击处理 ===
const handleStageClick = (btn: OverlayButton) => {
  handleStageHunk(btn.change);
};

const handleDiscardClick = (btn: OverlayButton) => {
  if (props.isStaged) {
    handleUnstageHunk(btn.change);
  } else {
    handleDiscardHunk(btn.change);
  }
};

/** 选区内的 Stage 操作 */
const handleSelectionStage = () => {
  const change = getSelectionChangeRange();
  if (!change) return;
  handleStageHunk(change);
  selection.value = {
    startIndex: -1,
    endIndex: -1,
    side: "LEFT",
    active: false,
  };
};

/** 选区内的 Discard / Unstage 操作 */
const handleSelectionDiscard = () => {
  const change = getSelectionChangeRange();
  if (!change) return;
  if (props.isStaged) {
    handleUnstageHunk(change);
  } else {
    handleDiscardHunk(change);
  }
  selection.value = {
    startIndex: -1,
    endIndex: -1,
    side: "LEFT",
    active: false,
  };
};
</script>

<template>
  <div
    ref="containerRef"
    class="h-full w-full diff-viewer-container relative"
    :style="{ backgroundColor: 'var(--diff-bg, #ffffff)' }"
    tabindex="0"
    @keydown="handleKeyDown"
  >
    <!-- 搜索栏 -->
    <div v-if="searchVisible" class="diff-search-bar">
      <input
        ref="searchInputRef"
        v-model="searchQuery"
        class="diff-search-input"
        placeholder="搜索 diff 内容..."
        @keydown.enter.prevent="goToNextMatch"
        @keydown.shift.enter.prevent="goToPrevMatch"
        @keydown.escape="closeSearch"
      />
      <span class="diff-search-count">
        <template v-if="searchQuery && searchMatchCount > 0">
          {{ (currentMatchIndex % searchMatchCount) + 1 }} /
          {{ searchMatchCount }}
        </template>
        <template v-else-if="searchQuery"> 无匹配 </template>
      </span>
      <button class="diff-search-nav-btn" title="上一个" @click="goToPrevMatch">
        ↑
      </button>
      <button class="diff-search-nav-btn" title="下一个" @click="goToNextMatch">
        ↓
      </button>
      <button class="diff-search-close-btn" title="关闭" @click="closeSearch">
        ✕
      </button>
    </div>

    <!-- 空状态 -->
    <div
      v-if="rows.length === 0"
      class="flex items-center justify-center h-full text-gray-400 text-sm"
    >
      无差异
    </div>

    <!-- Diff 表格 -->
    <div v-else ref="scrollContainerRef" class="diff-scroll-container">
      <!-- 虚拟滚动模式（大文件） -->
      <div
        v-if="useVirtual"
        class="diff-table"
        :style="{ height: `${totalVirtualHeight}px`, position: 'relative' }"
      >
        <DiffRowComponent
          v-for="vRow in virtualRows"
          :key="vRow.index"
          :row="rows[vRow.index]"
          :index="vRow.index"
          :line-number-width="lineNumberWidth"
          :is-selected="isRowSelected(vRow.index)"
          :selected-side="selection.side"
          :is-hovered="hoveredRowIndex === vRow.index"
          :is-search-match="isSearchMatch(vRow.index)"
          :is-current-search-match="isCurrentSearchMatch(vRow.index)"
          :show-comments="showComments"
          :show-staging="showStaging"
          :is-staged="isStaged"
          :style="{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: `${vRow.size}px`,
            transform: `translateY(${vRow.start}px)`,
          }"
          @gutter-mousedown="onGutterMouseDown"
          @gutter-mouseenter="onGutterMouseEnter"
          @gutter-mouseleave="onGutterMouseLeave"
          @comment-click="onCommentClick"
          @expand-fold="expandFold"
        />
      </div>

      <!-- 普通渲染模式（小文件） -->
      <div v-else class="diff-table">
        <DiffRowComponent
          v-for="(row, index) in rows"
          :key="index"
          :row="row"
          :index="index"
          :line-number-width="lineNumberWidth"
          :is-selected="isRowSelected(index)"
          :selected-side="selection.side"
          :is-hovered="hoveredRowIndex === index"
          :is-search-match="isSearchMatch(index)"
          :is-current-search-match="isCurrentSearchMatch(index)"
          :show-comments="showComments"
          :show-staging="showStaging"
          :is-staged="isStaged"
          @gutter-mousedown="onGutterMouseDown"
          @gutter-mouseenter="onGutterMouseEnter"
          @gutter-mouseleave="onGutterMouseLeave"
          @comment-click="onCommentClick"
          @expand-fold="expandFold"
        />
      </div>

      <!-- Overlay 按钮（仅变更管理模式显示） -->
      <div v-if="path && showStaging" class="overlay-buttons-container">
        <!-- 选区操作栏（选中行时显示） -->
        <div
          v-if="selection.active && selectionHasChanges"
          class="button-group selection-actions"
          :style="{ top: selectionActionTop }"
        >
          <!-- Discard/Unstage -->
          <div
            class="tooltip tooltip-right z-50 hover:z-51"
            :data-tip="isStaged ? '取消暂存选中行' : '丢弃选中行'"
          >
            <button class="discard-hunk-btn" @click="handleSelectionDiscard">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M19 13H5v-2h14v2z" />
              </svg>
            </button>
          </div>
          <!-- Stage（仅未暂存时） -->
          <div
            v-if="!isStaged"
            class="tooltip tooltip-right z-50 hover:z-51"
            :data-tip="'暂存选中行'"
          >
            <button class="stage-hunk-btn" @click="handleSelectionStage">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
            </button>
          </div>
        </div>

        <!-- Per-hunk 按钮（无选区时显示） -->
        <template v-if="!selection.active">
          <div
            v-for="btn in overlayButtons"
            :key="btn.id"
            class="button-group"
            :style="{ top: getButtonTop(btn) }"
          >
            <div
              class="tooltip tooltip-right z-50 hover:z-51"
              :data-tip="isStaged ? '取消暂存此变更' : '丢弃此变更'"
            >
              <button class="discard-hunk-btn" @click="handleDiscardClick(btn)">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 13H5v-2h14v2z" />
                </svg>
              </button>
            </div>
            <div
              v-if="!isStaged"
              class="tooltip tooltip-right z-50 hover:z-51"
              :data-tip="btn.isDeletion ? '暂存此删除' : '暂存此变更'"
            >
              <button class="stage-hunk-btn" @click="handleStageClick(btn)">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
                </svg>
              </button>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-viewer-container {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.diff-scroll-container {
  flex: 1;
  overflow: auto;
  position: relative;
  min-height: 0;
}

.diff-table {
  min-width: 100%;
}

/* === Overlay 按钮 === */
.overlay-buttons-container {
  position: absolute;
  top: 0;
  left: 0;
  width: 24px;
  height: 100%;
  pointer-events: none;
  z-index: 10;
}

.button-group {
  position: absolute;
  display: flex;
  left: 2px;
  flex-direction: row;
  gap: 2px;
  pointer-events: auto;
  z-index: 50;
}

.stage-hunk-btn,
.discard-hunk-btn {
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.1s,
    filter 0.1s;
}

.stage-hunk-btn {
  background-color: var(--color-primary);
  color: var(--color-primary-content);
}

.discard-hunk-btn {
  background-color: var(--color-error);
  color: var(--color-error-content);
}

.stage-hunk-btn svg,
.discard-hunk-btn svg {
  width: 12px;
  height: 12px;
}

.stage-hunk-btn:hover,
.discard-hunk-btn:hover {
  filter: brightness(0.85);
  transform: scale(1.15);
  z-index: 51;
}

/* === 搜索栏 === */
.diff-search-bar {
  position: sticky;
  top: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: var(--diff-gutter-bg, #ffffff);
  border-bottom: 1px solid var(--diff-border, #d0d7de);
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.08);
}

.diff-search-input {
  flex: 1;
  max-width: 300px;
  padding: 4px 8px;
  border: 1px solid var(--diff-border, #d0d7de);
  border-radius: 4px;
  font-size: 12px;
  font-family: inherit;
  background: var(--diff-bg, #ffffff);
  color: var(--diff-text, #1f2328);
  outline: none;
}

.diff-search-input:focus {
  border-color: var(--diff-comment-btn-bg, #0969da);
  box-shadow: 0 0 0 2px rgba(9, 105, 218, 0.2);
}

.diff-search-count {
  font-size: 11px;
  color: var(--diff-gutter-color, rgba(31, 35, 40, 0.5));
  min-width: 60px;
  text-align: center;
}

.diff-search-nav-btn,
.diff-search-close-btn {
  background: none;
  border: 1px solid var(--diff-border, #d0d7de);
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 12px;
  cursor: pointer;
  color: var(--diff-text, #1f2328);
  transition: background 0.15s;
}

.diff-search-nav-btn:hover,
.diff-search-close-btn:hover {
  background: var(--diff-gutter-hover, rgba(9, 105, 218, 0.1));
}

.diff-viewer-container:focus {
  outline: none;
}
</style>
