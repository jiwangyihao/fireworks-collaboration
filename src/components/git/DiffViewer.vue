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
import { useGitStore } from "@/stores/git";
import {
  parseDiff,
  parseUnifiedDiff,
  getLineNumberWidth,
  type ParsedDiff,
} from "@/components/git/diff/diff-parser";
import {
  DiffRowType,
  type DiffRow,
  type IDiffSelection,
  type IChangeRange,
} from "@/components/git/diff/diff-types";
import DiffRowComponent from "@/components/git/diff/DiffRow.vue";

const props = defineProps<{
  original: string;
  modified: string;
  /** Git 后端输出的 unified diff 字符串（优先使用，保证与 Git 结果一致） */
  unifiedDiff?: string;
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
    range: {
      startLine: number;
      endLine: number;
      side: "LEFT" | "RIGHT";
      startSide?: "LEFT" | "RIGHT";
    },
  ): void;
}>();

const gitStore = useGitStore();
const containerRef = ref<HTMLElement | null>(null);
const scrollContainerRef = ref<HTMLElement | null>(null);

// === 解析 Diff ===
const parsedDiff = computed<ParsedDiff>(() => {
  // 优先使用 Git 后端输出的 unified diff（与 Git 结果完全一致）
  if (props.unifiedDiff) {
    return parseUnifiedDiff(props.unifiedDiff, props.original);
  }
  // 回退：前端计算 diff（用于调试页面等非 Git 场景）
  return parseDiff(props.original, props.modified);
});

// rows 用 ref 管理（支持折叠展开）
const rows = ref<DiffRow[]>([]);

/** 展开折叠的上下文区域 */
const expandFold = (index: number) => {
  const row = rows.value[index];
  if (!row || row.type !== DiffRowType.FoldedContext) return;

  // 用原始的上下文行替换折叠行
  const newRows = [...rows.value];
  newRows.splice(index, 1, ...row.foldedRows);
  rows.value = newRows;
};

const changes = computed(() => parsedDiff.value.changes);
const lineNumberWidth = computed(() =>
  getLineNumberWidth(parsedDiff.value.maxLineNumber),
);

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
const wasDragging = ref(false); // 用于防止 drag 结束后立刻触发 click 清除
const hoveredRowIndex = ref(-1);

watch(
  () => parsedDiff.value,
  (newParsed) => {
    rows.value = [...newParsed.rows];
    // diff 变动（例如切换文件）时，重置所有状态
    selection.value = {
      startIndex: -1,
      endIndex: -1,
      side: "LEFT",
      active: false,
    };
    isDragging.value = false;
    wasDragging.value = false;
    hoveredRowIndex.value = -1;
  },
  { immediate: true },
);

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

/** 点击容器（非 gutter 区域）时清除选中 */
const onContainerClick = (e: MouseEvent) => {
  if (wasDragging.value) {
    // 刚刚结束拖拽，不要清除选中
    wasDragging.value = false;
    return;
  }

  const target = e.target as HTMLElement;
  // 如果点击的是 gutter 或 gutter 内的子元素，不清除
  if (target.closest(".diff-gutter")) return;
  // 如果点击的是操作按钮，不清除
  if (target.closest(".gutter-action-btn")) return;

  if (selection.value.active) {
    selection.value = {
      startIndex: 0,
      endIndex: 0,
      side: "LEFT",
      active: false,
    };
  }
};

const onGutterDoubleClick = (index: number, side: "LEFT" | "RIGHT") => {
  if (!props.showStaging && !props.showComments) return;
  const row = rows.value[index];
  if (
    !row ||
    row.type === DiffRowType.Hunk ||
    row.type === DiffRowType.Context ||
    row.type === DiffRowType.FoldedContext
  ) {
    return;
  }

  let startIndex = index;
  while (startIndex > 0) {
    const prev = rows.value[startIndex - 1];
    if (
      prev.type === DiffRowType.Context ||
      prev.type === DiffRowType.Hunk ||
      prev.type === DiffRowType.FoldedContext
    )
      break;
    startIndex--;
  }

  let endIndex = index;
  while (endIndex < rows.value.length - 1) {
    const next = rows.value[endIndex + 1];
    if (
      next.type === DiffRowType.Context ||
      next.type === DiffRowType.Hunk ||
      next.type === DiffRowType.FoldedContext
    )
      break;
    endIndex++;
  }

  selection.value = {
    startIndex,
    endIndex,
    side,
    active: true,
  };
};

const onGutterMouseDown = (index: number, side: "LEFT" | "RIGHT") => {
  if (!props.showStaging && !props.showComments) return;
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
  wasDragging.value = false;

  const onMouseMove = (e: MouseEvent) => {
    if (!isDragging.value) return;

    // 如果鼠标划动超过几像素，认为发生了真实的拖拽
    wasDragging.value = true;

    // 当鼠标移动到了具体的行上（利用 hoveredRowIndex 更精准跟手）
    let targetIndex = hoveredRowIndex.value;

    // 如果未 hover 到特定行（比如鼠标在组件外），还是通过坐标计算
    if (targetIndex === -1) {
      const container = scrollContainerRef.value;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const y = e.clientY - rect.top + container.scrollTop;
      const rowHeight = 20;

      // 判断 y 是否在容器内（比如拉过了顶部/底部），如果是则按坐标算
      targetIndex = Math.max(
        0,
        Math.min(rows.value.length - 1, Math.floor(y / rowHeight)),
      );
    }

    if (targetIndex >= 0 && targetIndex < rows.value.length) {
      selection.value = {
        ...selection.value,
        endIndex: targetIndex,
      };
    }
  };

  const onMouseUp = () => {
    isDragging.value = false;
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);

    // 如果发生了拖拽，一小段时间后重置 wasDragging 避免影响正常点击
    if (wasDragging.value) {
      setTimeout(() => {
        wasDragging.value = false;
      }, 0);
    }
  };

  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp, { once: true });
};

const onGutterMouseEnter = (index: number) => {
  hoveredRowIndex.value = index;
  if (isDragging.value) {
    wasDragging.value = true;
    selection.value = {
      ...selection.value,
      endIndex: index,
    };
  }
};

const onGutterMouseLeave = (_index: number) => {
  if (!isDragging.value) {
    hoveredRowIndex.value = -1;
  }
};

/** 获取某行的行号（用于 comment-lines 事件）。如果指定侧没有行号，则返回 null */
const getRowLineNumber = (
  row: DiffRow,
  side: "LEFT" | "RIGHT",
): number | null => {
  if (row.type === DiffRowType.Context) {
    return side === "LEFT" ? row.beforeLineNumber : row.afterLineNumber;
  } else if (row.type === DiffRowType.Added) {
    return side === "RIGHT" ? row.data.lineNumber : null;
  } else if (row.type === DiffRowType.Deleted) {
    return side === "LEFT" ? row.data.lineNumber : null;
  } else if (row.type === DiffRowType.Modified) {
    return side === "LEFT"
      ? row.beforeData.lineNumber
      : row.afterData.lineNumber;
  }
  return null;
};

const getRowCanonicalLineAndSide = (
  row: DiffRow,
): { line: number; side: "LEFT" | "RIGHT" } | null => {
  if (row.type === DiffRowType.Added) {
    return { line: row.data.lineNumber, side: "RIGHT" };
  } else if (row.type === DiffRowType.Deleted) {
    return { line: row.data.lineNumber, side: "LEFT" };
  } else if (row.type === DiffRowType.Modified) {
    return { line: row.beforeData.lineNumber, side: "LEFT" };
  } else if (row.type === DiffRowType.Context) {
    return { line: row.beforeLineNumber, side: "LEFT" };
  }
  return null;
};

const onCommentClick = (index: number, _: "LEFT" | "RIGHT") => {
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
      let startLine: number | null = null;
      let startSide: "LEFT" | "RIGHT" | null = null;
      let endLine: number | null = null;
      let endSide: "LEFT" | "RIGHT" | null = null;

      // 遍历选区中的所有的行，由于我们想要记录最开始行的CanonicalSide和最后一行的CanonicalSide
      for (let i = selStart; i <= selEnd; i++) {
        const row = rows.value[i];
        if (!row) continue;
        const res = getRowCanonicalLineAndSide(row);
        if (res !== null) {
          if (startLine === null) {
            startLine = res.line;
            startSide = res.side;
          }
          endLine = res.line;
          endSide = res.side;
        }
      }

      if (startLine !== null && endLine !== null) {
        emit("comment-lines", {
          startLine,
          endLine,
          side: endSide!,
          startSide: startSide!,
        });
        return;
      }
    }
  }

  // 无选区或点击不在选区内，使用单行
  const row = rows.value[index];
  if (!row) return;
  const res = getRowCanonicalLineAndSide(row);
  if (res === null) return;

  emit("comment-lines", {
    startLine: res.line,
    endLine: res.line,
    side: res.side,
    startSide: res.side,
  });
};

// === 判断行是否在选择范围内 ===
const isRowSelected = (index: number): boolean => {
  if (!selection.value.active) return false;
  const start = Math.min(selection.value.startIndex, selection.value.endIndex);
  const end = Math.max(selection.value.startIndex, selection.value.endIndex);
  return index >= start && index <= end;
};

/** 根据选区范围构造一个对应的 IChangeRange（用于 patch 边界）以及具体选中的行 */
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
  const selectedRowIndices = new Set<number>();

  for (let i = start; i <= end; i++) {
    const row = rows.value[i];
    if (!row) continue;
    if (row.type === DiffRowType.Deleted) {
      hasChange = true;
      orgStart = Math.min(orgStart, row.data.lineNumber);
      orgEnd = Math.max(orgEnd, row.data.lineNumber);
      selectedRowIndices.add(i);
    } else if (row.type === DiffRowType.Added) {
      hasChange = true;
      modStart = Math.min(modStart, row.data.lineNumber);
      modEnd = Math.max(modEnd, row.data.lineNumber);
      selectedRowIndices.add(i);
    } else if (row.type === DiffRowType.Modified) {
      hasChange = true;
      orgStart = Math.min(orgStart, row.beforeData.lineNumber);
      orgEnd = Math.max(orgEnd, row.beforeData.lineNumber);
      modStart = Math.min(modStart, row.afterData.lineNumber);
      modEnd = Math.max(modEnd, row.afterData.lineNumber);
      selectedRowIndices.add(i);
    }
  }

  if (!hasChange) return null;

  return {
    originalStartLine: orgStart === Infinity ? 0 : orgStart,
    originalEndLine: orgEnd === 0 ? 0 : orgEnd,
    modifiedStartLine: modStart === Infinity ? 0 : modStart,
    modifiedEndLine: modEnd === 0 ? 0 : modEnd,
    selectedRowIndices,
  };
};

/** 当前选区内是否包含至少一行实际对应的变更行（过滤掉仅选择了上下文行的无意义情况） */
const hasSelectionChange = computed(() => {
  if (!selection.value.active) return false;
  return getSelectionChangeRange() !== null;
});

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

  // Pre-context
  let patchBody = "";
  for (let i = preCtxStart; i <= effectivePreCtxEnd && i > 0; i++) {
    patchBody += " " + (orgLines[i - 1] ?? "") + "\n";
  }

  // 处理末尾无换行符追加
  if (isAppendNoNewline && preCtxEnd >= preCtxStart) {
    const lastOrigLine = orgLines[preCtxEnd - 1] ?? "";
    patchBody += "-" + lastOrigLine + "\n";
    patchBody += "\\ No newline at end of file\n";
    patchBody += "+" + lastOrigLine + "\n";
  }

  // 查找到这段范围在 rows 中的起始和结束索引
  let startRowIdx = -1;
  let endRowIdx = -1;
  for (let i = 0; i < rows.value.length; i++) {
    const row = rows.value[i];

    let rowOrgLine = -1;
    let rowModLine = -1;

    if (row.type === DiffRowType.Context) {
      rowOrgLine = row.beforeLineNumber;
      rowModLine = row.afterLineNumber;
    } else if (row.type === DiffRowType.Added) {
      rowModLine = row.data.lineNumber;
    } else if (row.type === DiffRowType.Deleted) {
      rowOrgLine = row.data.lineNumber;
    } else if (row.type === DiffRowType.Modified) {
      rowOrgLine = row.beforeData.lineNumber;
      rowModLine = row.afterData.lineNumber;
    } else if (row.type === DiffRowType.FoldedContext) {
      rowOrgLine = row.beforeStartLine;
      rowModLine = row.afterStartLine;
    }

    // FoldedContext 需要检测范围（而不是单行）
    if (row.type === DiffRowType.FoldedContext) {
      const foldOrgEnd = row.beforeStartLine + row.foldedCount - 1;
      const foldModEnd = row.afterStartLine + row.foldedCount - 1;
      if (
        (orgStart <= foldOrgEnd && orgEnd >= row.beforeStartLine) ||
        (modStart <= foldModEnd && modEnd >= row.afterStartLine)
      ) {
        if (startRowIdx === -1) startRowIdx = i;
        endRowIdx = i;
      }
    } else if (
      (rowOrgLine >= orgStart && rowOrgLine <= orgEnd) ||
      (rowModLine >= modStart && rowModLine <= modEnd)
    ) {
      if (startRowIdx === -1) startRowIdx = i;
      endRowIdx = i;
    }
  }

  // 跟踪 body 循环中实际输出的最大原始行号，用于避免 post-context 重复
  let maxBodyOrgLine = orgEnd;

  if (startRowIdx !== -1 && endRowIdx !== -1) {
    for (let i = startRowIdx; i <= endRowIdx; i++) {
      const row = rows.value[i];
      const isSelected = change.selectedRowIndices
        ? change.selectedRowIndices.has(i)
        : true; // 如果未指定，则默认全选

      if (row.type === DiffRowType.Context) {
        maxBodyOrgLine = Math.max(maxBodyOrgLine, row.beforeLineNumber);
        patchBody += " " + row.content + "\n";
      } else if (row.type === DiffRowType.Added) {
        if (isSelected) {
          patchBody += "+" + row.data.content + "\n";
        }
      } else if (row.type === DiffRowType.Deleted) {
        maxBodyOrgLine = Math.max(maxBodyOrgLine, row.data.lineNumber);
        if (isSelected) {
          patchBody += "-" + row.data.content + "\n";
        } else {
          patchBody += " " + row.data.content + "\n";
        }
      } else if (row.type === DiffRowType.Modified) {
        maxBodyOrgLine = Math.max(maxBodyOrgLine, row.beforeData.lineNumber);
        if (isSelected) {
          patchBody += "-" + row.beforeData.content + "\n";
          patchBody += "+" + row.afterData.content + "\n";
        } else {
          patchBody += " " + row.beforeData.content + "\n";
        }
      } else if (row.type === DiffRowType.FoldedContext) {
        // 折叠块：将其中的每一行作为上下文行输出
        const foldLastOrgLine = row.beforeStartLine + row.foldedCount - 1;
        maxBodyOrgLine = Math.max(maxBodyOrgLine, foldLastOrgLine);
        for (const foldedRow of row.foldedRows) {
          patchBody += " " + foldedRow.content + "\n";
        }
      }
    }
  }

  // Post-context：从 body 实际覆盖到的最大行号之后开始，避免与折叠上下文重复
  const effectivePostCtxStart = Math.max(postCtxStart, maxBodyOrgLine + 1);
  const effectivePostCtxEnd = Math.min(
    orgLineCount,
    effectivePostCtxStart + CONTEXT_LINES - 1,
  );

  // 裁剪尾部空行
  let finalPostCtxEnd = effectivePostCtxEnd;
  while (
    finalPostCtxEnd >= effectivePostCtxStart &&
    orgLines[finalPostCtxEnd - 1]?.trim() === ""
  ) {
    finalPostCtxEnd--;
  }

  for (
    let i = effectivePostCtxStart;
    i <= finalPostCtxEnd && i <= orgLineCount;
    i++
  ) {
    patchBody += " " + (orgLines[i - 1] ?? "") + "\n";
  }

  // 重新计算 add/remove 行数
  let finalDel = 0;
  let finalAdd = 0;
  const splitPatch = patchBody.split("\n");
  for (let i = 0; i < splitPatch.length; i++) {
    const line = splitPatch[i];
    if (line.startsWith("-")) finalDel++;
    else if (line.startsWith("+")) finalAdd++;
    else if (line.startsWith(" ")) {
      finalDel++;
      finalAdd++;
    }
  }

  patch += `@@ -${hunkOrgStart},${finalDel} +${hunkModStart},${finalAdd} @@\n`;
  patch += patchBody;

  try {
    console.log(
      "[DEBUG handleStageHunk] orgStart:",
      orgStart,
      "orgEnd:",
      orgEnd,
      "modStart:",
      modStart,
      "modEnd:",
      modEnd,
    );
    console.log(
      "[DEBUG handleStageHunk] preCtxStart:",
      preCtxStart,
      "effectivePreCtxEnd:",
      effectivePreCtxEnd,
    );
    console.log(
      "[DEBUG handleStageHunk] postCtxStart:",
      postCtxStart,
      "adjustedPostCtxEnd:",
      adjustedPostCtxEnd,
    );
    console.log(
      "[DEBUG handleStageHunk] startRowIdx:",
      startRowIdx,
      "endRowIdx:",
      endRowIdx,
    );
    console.log("[DEBUG handleStageHunk] patch:\n", patch);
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
  const hunkOldStart =
    preCtxLen > 0 ? preCtxStart : modStart > 0 ? modStart : 1;
  const hunkNewStart = hunkOldStart;

  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;

  let patchBody = "";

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

    patchBody += prefix + content + "\n";
    if (isSourceNoNewline || isDestNoNewline) {
      patchBody += "\\ No newline at end of file\n";
    }
  };

  for (let i = preCtxStart; i <= preCtxEnd; i++) {
    const isLastSource =
      i === modLineCount && adjustedPostCtxEnd < postCtxStart;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  // 查找到这段范围在 rows 中的起始和结束索引
  let startRowIdx = -1;
  let endRowIdx = -1;
  for (let i = 0; i < rows.value.length; i++) {
    const row = rows.value[i];

    let rowOrgLine = -1;
    let rowModLine = -1;

    if (row.type === DiffRowType.Context) {
      rowOrgLine = row.beforeLineNumber;
      rowModLine = row.afterLineNumber;
    } else if (row.type === DiffRowType.Added) {
      rowModLine = row.data.lineNumber;
    } else if (row.type === DiffRowType.Deleted) {
      rowOrgLine = row.data.lineNumber;
    } else if (row.type === DiffRowType.Modified) {
      rowOrgLine = row.beforeData.lineNumber;
      rowModLine = row.afterData.lineNumber;
    } else if (row.type === DiffRowType.FoldedContext) {
      rowOrgLine = row.beforeStartLine;
      rowModLine = row.afterStartLine;
    }

    if (row.type === DiffRowType.FoldedContext) {
      const foldOrgEnd = row.beforeStartLine + row.foldedCount - 1;
      const foldModEnd = row.afterStartLine + row.foldedCount - 1;
      if (
        (orgStart <= foldOrgEnd && orgEnd >= row.beforeStartLine) ||
        (modStart <= foldModEnd && modEnd >= row.afterStartLine)
      ) {
        if (startRowIdx === -1) startRowIdx = i;
        endRowIdx = i;
      }
    } else if (
      (rowOrgLine >= orgStart && rowOrgLine <= orgEnd) ||
      (rowModLine >= modStart && rowModLine <= modEnd)
    ) {
      if (startRowIdx === -1) startRowIdx = i;
      endRowIdx = i;
    }
  }

  if (startRowIdx !== -1 && endRowIdx !== -1) {
    for (let i = startRowIdx; i <= endRowIdx; i++) {
      const row = rows.value[i];
      const isSelected = change.selectedRowIndices
        ? change.selectedRowIndices.has(i)
        : true;

      // Unstage is a REVERSE operation: origin target = modLines, destination target = orgLines
      if (row.type === DiffRowType.Context) {
        addPatchLine(" ", row.content, false, false);
      } else if (row.type === DiffRowType.Added) {
        const isLastSource =
          row.data.lineNumber === modLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        if (isSelected) {
          addPatchLine("-", row.data.content, isLastSource, false);
        } else {
          addPatchLine(" ", row.data.content, isLastSource, false);
        }
      } else if (row.type === DiffRowType.Deleted) {
        const isLastDest =
          row.data.lineNumber === destLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        if (isSelected) {
          addPatchLine("+", row.data.content, false, isLastDest);
        }
      } else if (row.type === DiffRowType.Modified) {
        const isLastSource =
          row.afterData.lineNumber === modLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        const isLastDest =
          row.beforeData.lineNumber === destLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        if (isSelected) {
          addPatchLine("-", row.afterData.content, isLastSource, false);
          addPatchLine("+", row.beforeData.content, false, isLastDest);
        } else {
          addPatchLine(" ", row.afterData.content, isLastSource, false);
        }
      } else if (row.type === DiffRowType.FoldedContext) {
        for (const foldedRow of row.foldedRows) {
          addPatchLine(" ", foldedRow.content, false, false);
        }
      }
    }
  }

  for (let i = postCtxStart; i <= adjustedPostCtxEnd; i++) {
    const isLastSource = i === modLineCount;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  // 重新计算 add/remove 行数
  let finalDel = 0;
  let finalAdd = 0;
  const splitPatch = patchBody.split("\n");
  for (let i = 0; i < splitPatch.length; i++) {
    const line = splitPatch[i];
    if (line.startsWith("-")) finalDel++;
    else if (line.startsWith("+")) finalAdd++;
    else if (line.startsWith(" ") && line !== "\\ No newline at end of file") {
      finalDel++;
      finalAdd++;
    }
  }

  patch += `@@ -${hunkOldStart},${finalDel} +${hunkNewStart},${finalAdd} @@\n`;
  patch += patchBody;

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
  const hunkOldStart =
    preCtxLen > 0 ? preCtxStart : modStart > 0 ? modStart : 1;
  const hunkNewStart = hunkOldStart;

  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;

  let patchBody = "";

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

    patchBody += prefix + content + "\n";
    if (isSourceNoNewline || isDestNoNewline) {
      patchBody += "\\ No newline at end of file\n";
    }
  };

  for (let i = preCtxStart; i <= preCtxEnd; i++) {
    const isLastSource =
      i === modLineCount && adjustedPostCtxEnd < postCtxStart;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  // 查找到这段范围在 rows 中的起始和结束索引
  let startRowIdx = -1;
  let endRowIdx = -1;
  for (let i = 0; i < rows.value.length; i++) {
    const row = rows.value[i];

    let rowOrgLine = -1;
    let rowModLine = -1;

    if (row.type === DiffRowType.Context) {
      rowOrgLine = row.beforeLineNumber;
      rowModLine = row.afterLineNumber;
    } else if (row.type === DiffRowType.Added) {
      rowModLine = row.data.lineNumber;
    } else if (row.type === DiffRowType.Deleted) {
      rowOrgLine = row.data.lineNumber;
    } else if (row.type === DiffRowType.Modified) {
      rowOrgLine = row.beforeData.lineNumber;
      rowModLine = row.afterData.lineNumber;
    } else if (row.type === DiffRowType.FoldedContext) {
      rowOrgLine = row.beforeStartLine;
      rowModLine = row.afterStartLine;
    }

    if (row.type === DiffRowType.FoldedContext) {
      const foldOrgEnd = row.beforeStartLine + row.foldedCount - 1;
      const foldModEnd = row.afterStartLine + row.foldedCount - 1;
      if (
        (orgStart <= foldOrgEnd && orgEnd >= row.beforeStartLine) ||
        (modStart <= foldModEnd && modEnd >= row.afterStartLine)
      ) {
        if (startRowIdx === -1) startRowIdx = i;
        endRowIdx = i;
      }
    } else if (
      (rowOrgLine >= orgStart && rowOrgLine <= orgEnd) ||
      (rowModLine >= modStart && rowModLine <= modEnd)
    ) {
      if (startRowIdx === -1) startRowIdx = i;
      endRowIdx = i;
    }
  }

  if (startRowIdx !== -1 && endRowIdx !== -1) {
    for (let i = startRowIdx; i <= endRowIdx; i++) {
      const row = rows.value[i];
      const isSelected = change.selectedRowIndices
        ? change.selectedRowIndices.has(i)
        : true;

      // Discard is a REVERSE operation: origin target = modLines, destination target = orgLines
      if (row.type === DiffRowType.Context) {
        addPatchLine(" ", row.content, false, false);
      } else if (row.type === DiffRowType.Added) {
        const isLastSource =
          row.data.lineNumber === modLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        if (isSelected) {
          addPatchLine("-", row.data.content, isLastSource, false);
        } else {
          addPatchLine(" ", row.data.content, isLastSource, false);
        }
      } else if (row.type === DiffRowType.Deleted) {
        const isLastDest =
          row.data.lineNumber === destLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        if (isSelected) {
          addPatchLine("+", row.data.content, false, isLastDest);
        }
      } else if (row.type === DiffRowType.Modified) {
        const isLastSource =
          row.afterData.lineNumber === modLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        const isLastDest =
          row.beforeData.lineNumber === destLineCount &&
          adjustedPostCtxEnd < postCtxStart;
        if (isSelected) {
          addPatchLine("-", row.afterData.content, isLastSource, false);
          addPatchLine("+", row.beforeData.content, false, isLastDest);
        } else {
          addPatchLine(" ", row.afterData.content, isLastSource, false);
        }
      } else if (row.type === DiffRowType.FoldedContext) {
        for (const foldedRow of row.foldedRows) {
          addPatchLine(" ", foldedRow.content, false, false);
        }
      }
    }
  }

  for (let i = postCtxStart; i <= adjustedPostCtxEnd; i++) {
    const isLastSource = i === modLineCount;
    addPatchLine(" ", modLines[i - 1] ?? "", isLastSource, false);
  }

  // 重新计算 add/remove 行数
  let finalDel = 0;
  let finalAdd = 0;
  const splitPatch = patchBody.split("\n");
  for (let i = 0; i < splitPatch.length; i++) {
    const line = splitPatch[i];
    if (line.startsWith("-")) finalDel++;
    else if (line.startsWith("+")) finalAdd++;
    else if (line.startsWith(" ") && line !== "\\ No newline at end of file") {
      finalDel++;
      finalAdd++;
    }
  }

  patch += `@@ -${hunkOldStart},${finalDel} +${hunkNewStart},${finalAdd} @@\n`;
  patch += patchBody;

  try {
    await gitStore.discardHunk(patch);
    emit("discarded");
  } catch (e) {
    console.error("Failed to discard hunk", e);
  }
};

// === 行级 Stage/Discard/Unstage 事件桥接 ===

/** 将单行索引转换为 IChangeRange */
const getLineChangeRange = (
  index: number,
  side: "LEFT" | "RIGHT",
): IChangeRange | null => {
  const row = rows.value[index];
  if (!row) return null;

  const selectedRowIndices = new Set([index]);

  if (row.type === DiffRowType.Added) {
    return {
      originalStartLine: 0,
      originalEndLine: 0,
      modifiedStartLine: row.data.lineNumber,
      modifiedEndLine: row.data.lineNumber,
      selectedRowIndices,
    };
  } else if (row.type === DiffRowType.Deleted) {
    return {
      originalStartLine: row.data.lineNumber,
      originalEndLine: row.data.lineNumber,
      modifiedStartLine: 0,
      modifiedEndLine: 0,
      selectedRowIndices,
    };
  } else if (row.type === DiffRowType.Modified) {
    return {
      originalStartLine: row.beforeData.lineNumber,
      originalEndLine: row.beforeData.lineNumber,
      modifiedStartLine: row.afterData.lineNumber,
      modifiedEndLine: row.afterData.lineNumber,
      selectedRowIndices,
    };
  }
  return null;
};

/** 行级暂存/取消暂存（如果点在选中区内，则作用于选区） */
const onStageLineClick = (index: number, side: "LEFT" | "RIGHT") => {
  let change: IChangeRange | null = null;
  if (isRowSelected(index)) {
    change = getSelectionChangeRange();
  } else {
    change = getLineChangeRange(index, side);
  }

  if (!change) return;

  if (props.isStaged) {
    handleUnstageHunk(change);
  } else {
    handleStageHunk(change);
  }
};

/** 行级丢弃（如果点在选中区内，则作用于选区） */
const onDiscardLineClick = (index: number, side: "LEFT" | "RIGHT") => {
  let change: IChangeRange | null = null;
  if (isRowSelected(index)) {
    change = getSelectionChangeRange();
  } else {
    change = getLineChangeRange(index, side);
  }

  if (!change) return;
  handleDiscardHunk(change);
};

// === Hunk 级 Stage/Discard/Unstage 事件桥接 ===

/** 根据 hunk header 行索引，找到该 hunk 下所有变更行的合并 IChangeRange */
const getHunkChangeRange = (hunkIndex: number): IChangeRange | null => {
  let orgStart = Infinity,
    orgEnd = 0;
  let modStart = Infinity,
    modEnd = 0;
  let hasChange = false;

  // 从 hunkIndex+1 开始向下遍历，直到遇到下一个 Hunk 或末尾
  for (let i = hunkIndex + 1; i < rows.value.length; i++) {
    const row = rows.value[i];
    if (row.type === DiffRowType.Hunk) break;
    if (row.type === DiffRowType.FoldedContext) break;

    if (row.type === DiffRowType.Added) {
      hasChange = true;
      modStart = Math.min(modStart, row.data.lineNumber);
      modEnd = Math.max(modEnd, row.data.lineNumber);
    } else if (row.type === DiffRowType.Deleted) {
      hasChange = true;
      orgStart = Math.min(orgStart, row.data.lineNumber);
      orgEnd = Math.max(orgEnd, row.data.lineNumber);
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

/** Hunk 级暂存/取消暂存 */
const onStageHunkClick = (hunkIndex: number) => {
  const change = getHunkChangeRange(hunkIndex);
  if (!change) return;

  if (props.isStaged) {
    handleUnstageHunk(change);
  } else {
    handleStageHunk(change);
  }
};

/** Hunk 级丢弃 */
const onDiscardHunkClick = (hunkIndex: number) => {
  const change = getHunkChangeRange(hunkIndex);
  if (!change) return;
  handleDiscardHunk(change);
};
</script>

<template>
  <div
    ref="containerRef"
    class="h-full w-full diff-viewer-container relative"
    :style="{ backgroundColor: 'var(--diff-bg, #ffffff)' }"
    tabindex="0"
    @keydown="handleKeyDown"
    @click="onContainerClick"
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
          :show-actions-on-select="
            selection.active &&
            !isDragging &&
            vRow.index === selection.endIndex &&
            hasSelectionChange
          "
          :style="{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: `${vRow.size}px`,
            transform: `translateY(${vRow.start}px)`,
          }"
          @gutter-mousedown="onGutterMouseDown"
          @gutter-dblclick="onGutterDoubleClick"
          @gutter-mouseenter="onGutterMouseEnter"
          @gutter-mouseleave="onGutterMouseLeave"
          @comment-click="onCommentClick"
          @stage-line-click="onStageLineClick"
          @discard-line-click="onDiscardLineClick"
          @stage-hunk-click="onStageHunkClick"
          @discard-hunk-click="onDiscardHunkClick"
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
          :show-actions-on-select="
            selection.active &&
            !isDragging &&
            index === selection.endIndex &&
            hasSelectionChange
          "
          @gutter-mousedown="onGutterMouseDown"
          @gutter-dblclick="onGutterDoubleClick"
          @gutter-mouseenter="onGutterMouseEnter"
          @gutter-mouseleave="onGutterMouseLeave"
          @comment-click="onCommentClick"
          @stage-line-click="onStageLineClick"
          @discard-line-click="onDiscardLineClick"
          @stage-hunk-click="onStageHunkClick"
          @discard-hunk-click="onDiscardHunkClick"
          @expand-fold="expandFold"
        />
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
