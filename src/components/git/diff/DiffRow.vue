<script setup lang="ts">
/**
 * DiffRow.vue
 * Diff 单行渲染组件
 *
 * 参考 GitHub Desktop 的 side-by-side-diff-row.tsx
 * 每一行由左右两侧组成，每侧包含行号和内容
 */
import { computed } from "vue";
import { DiffRowType, type DiffRow } from "./diff-types";
import { computeInlineDiff, type DiffToken } from "./inline-diff";

const props = defineProps<{
  row: DiffRow;
  /** 行号列宽度（字符数），用于统一对齐 */
  lineNumberWidth: number;
  /** 此行在 rows 数组中的索引 */
  index: number;
  /** 此行是否在选择范围内 */
  isSelected: boolean;
  /** 选择的侧面（仅当 isSelected 时有效） */
  selectedSide?: "LEFT" | "RIGHT";
  /** 此行是否被 hover（gutter 区域） */
  isHovered: boolean;
}>();

const emit = defineEmits<{
  (e: "gutter-mousedown", index: number, side: "LEFT" | "RIGHT"): void;
  (e: "gutter-mouseenter", index: number): void;
  (e: "gutter-mouseleave", index: number): void;
  (e: "comment-click", index: number, side: "LEFT" | "RIGHT"): void;
}>();

/** 行号格式化，右对齐补空格 */
const formatLineNumber = (num: number | undefined): string => {
  if (num === undefined) return "";
  return String(num);
};

/** 行类型对应的 CSS class */
const rowClass = computed(() => {
  switch (props.row.type) {
    case DiffRowType.Context:
      return "diff-row-context";
    case DiffRowType.Hunk:
      return "diff-row-hunk";
    case DiffRowType.Added:
      return "diff-row-added";
    case DiffRowType.Deleted:
      return "diff-row-deleted";
    case DiffRowType.Modified:
      return "diff-row-modified";
  }
});

/** 为 Modified 行计算行内差异高亮 token */
const inlineDiff = computed(() => {
  if (props.row.type !== DiffRowType.Modified) return null;
  return computeInlineDiff(
    props.row.beforeData.content,
    props.row.afterData.content,
  );
});

const onGutterMouseDown = (side: "LEFT" | "RIGHT") => {
  emit("gutter-mousedown", props.index, side);
};

const onGutterMouseEnter = () => {
  emit("gutter-mouseenter", props.index);
};

const onGutterMouseLeave = () => {
  emit("gutter-mouseleave", props.index);
};

const onCommentClick = (side: "LEFT" | "RIGHT") => {
  emit("comment-click", props.index, side);
};
</script>

<template>
  <!-- Hunk 分隔行 -->
  <div v-if="row.type === DiffRowType.Hunk" :class="['diff-row', rowClass]">
    <div class="diff-side diff-side-before hunk-side">
      <div class="diff-gutter hunk-gutter">...</div>
      <div class="diff-content hunk-content">{{ row.header }}</div>
    </div>
    <div class="diff-side diff-side-after hunk-side">
      <div class="diff-gutter hunk-gutter">...</div>
      <div class="diff-content hunk-content">{{ row.header }}</div>
    </div>
  </div>

  <!-- Context 上下文行 -->
  <div
    v-else-if="row.type === DiffRowType.Context"
    :class="['diff-row', rowClass]"
  >
    <div class="diff-side diff-side-before">
      <div
        class="diff-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number">{{
          formatLineNumber(row.beforeLineNumber)
        }}</span>
        <button
          v-if="isHovered"
          class="comment-btn"
          title="评论"
          @click.stop="onCommentClick('LEFT')"
        >
          +
        </button>
      </div>
      <div class="diff-content">
        <pre><code>{{ row.content }}</code></pre>
      </div>
    </div>
    <div class="diff-side diff-side-after">
      <div
        class="diff-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number">{{
          formatLineNumber(row.afterLineNumber)
        }}</span>
        <button
          v-if="isHovered"
          class="comment-btn"
          title="评论"
          @click.stop="onCommentClick('RIGHT')"
        >
          +
        </button>
      </div>
      <div class="diff-content">
        <pre><code>{{ row.content }}</code></pre>
      </div>
    </div>
  </div>

  <!-- Added 新增行 -->
  <div
    v-else-if="row.type === DiffRowType.Added"
    :class="[
      'diff-row',
      rowClass,
      { 'row-selected': isSelected && selectedSide === 'RIGHT' },
    ]"
  >
    <div class="diff-side diff-side-before empty-side">
      <div class="diff-gutter empty-gutter"></div>
      <div class="diff-content empty-content"></div>
    </div>
    <div class="diff-side diff-side-after added-side">
      <div
        class="diff-gutter added-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number">{{
          formatLineNumber(row.data.lineNumber)
        }}</span>
        <button
          v-if="isHovered"
          class="comment-btn"
          title="评论"
          @click.stop="onCommentClick('RIGHT')"
        >
          +
        </button>
      </div>
      <div class="diff-content added-content">
        <pre><code>{{ row.data.content }}</code></pre>
      </div>
    </div>
  </div>

  <!-- Deleted 删除行 -->
  <div
    v-else-if="row.type === DiffRowType.Deleted"
    :class="[
      'diff-row',
      rowClass,
      { 'row-selected': isSelected && selectedSide === 'LEFT' },
    ]"
  >
    <div class="diff-side diff-side-before deleted-side">
      <div
        class="diff-gutter deleted-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number">{{
          formatLineNumber(row.data.lineNumber)
        }}</span>
        <button
          v-if="isHovered"
          class="comment-btn"
          title="评论"
          @click.stop="onCommentClick('LEFT')"
        >
          +
        </button>
      </div>
      <div class="diff-content deleted-content">
        <pre><code>{{ row.data.content }}</code></pre>
      </div>
    </div>
    <div class="diff-side diff-side-after empty-side">
      <div class="diff-gutter empty-gutter"></div>
      <div class="diff-content empty-content"></div>
    </div>
  </div>

  <!-- Modified 修改行（左删右增对齐显示 + 行内差异高亮） -->
  <div
    v-else-if="row.type === DiffRowType.Modified"
    :class="['diff-row', rowClass, { 'row-selected': isSelected }]"
  >
    <div class="diff-side diff-side-before deleted-side">
      <div
        class="diff-gutter deleted-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number">{{
          formatLineNumber(row.beforeData.lineNumber)
        }}</span>
        <button
          v-if="isHovered"
          class="comment-btn"
          title="评论"
          @click.stop="onCommentClick('LEFT')"
        >
          +
        </button>
      </div>
      <div class="diff-content deleted-content">
        <pre><code><template v-if="inlineDiff"><span
          v-for="(token, ti) in inlineDiff.beforeTokens"
          :key="ti"
          :class="{ 'inline-highlight-del': token.removed }"
        >{{ token.value }}</span></template><template v-else>{{ row.beforeData.content }}</template></code></pre>
      </div>
    </div>
    <div class="diff-side diff-side-after added-side">
      <div
        class="diff-gutter added-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number">{{
          formatLineNumber(row.afterData.lineNumber)
        }}</span>
        <button
          v-if="isHovered"
          class="comment-btn"
          title="评论"
          @click.stop="onCommentClick('RIGHT')"
        >
          +
        </button>
      </div>
      <div class="diff-content added-content">
        <pre><code><template v-if="inlineDiff"><span
          v-for="(token, ti) in inlineDiff.afterTokens"
          :key="ti"
          :class="{ 'inline-highlight-add': token.added }"
        >{{ token.value }}</span></template><template v-else>{{ row.afterData.content }}</template></code></pre>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-row {
  display: flex;
  width: 100%;
  font-family: "SF Mono", "Menlo", "Monaco", "Consolas", monospace;
  font-size: 12px;
  line-height: 20px;
  border-bottom: 1px solid transparent;
  background-color: #ffffff;
  color: #1f2328;
}

.diff-side {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.diff-gutter {
  position: relative;
  flex-shrink: 0;
  width: 60px;
  min-width: 60px;
  padding: 0 8px 0 4px;
  text-align: right;
  color: rgba(31, 35, 40, 0.38);
  background-color: #ffffff;
  user-select: none;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.diff-gutter:hover {
  background-color: rgba(9, 105, 218, 0.1);
}

.line-number {
  font-variant-numeric: tabular-nums;
}

.diff-content {
  flex: 1;
  padding: 0 8px;
  min-width: 0;
  white-space: pre-wrap;
  word-break: break-all;
  overflow-wrap: break-word;
  color: #1f2328;
}

.diff-content pre {
  margin: 0 !important;
  padding: 0 !important;
  font-family: inherit !important;
  font-size: inherit !important;
  line-height: inherit !important;
  white-space: pre-wrap !important;
  word-break: break-all !important;
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  border-radius: 0 !important;
  color: inherit !important;
  box-shadow: none !important;
  overflow: visible !important;
}

.diff-content code {
  font-family: inherit !important;
  background: transparent !important;
  background-color: transparent !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 0 !important;
  color: inherit !important;
  font-size: inherit !important;
  line-height: inherit !important;
}

/* === Hunk 分隔行 === */
.diff-row-hunk {
  background-color: #f6f8fa;
}

.hunk-gutter {
  background-color: #ddf4ff;
  color: rgba(31, 35, 40, 0.38);
  cursor: default;
}

.hunk-content {
  color: rgba(31, 35, 40, 0.7);
  font-style: italic;
}

.hunk-side {
  border-bottom: 1px solid #d0d7de;
}

/* === Context 上下文行 === */
.diff-row-context {
  background-color: #ffffff;
}

/* === Added 新增行 === */
.added-side {
  background-color: #e6ffec;
}

.added-gutter {
  background-color: #ccffd8;
}

.added-content {
  background-color: #e6ffec;
}

/* === Deleted 删除行 === */
.deleted-side {
  background-color: #ffebe9;
}

.deleted-gutter {
  background-color: #ffd7d5;
}

.deleted-content {
  background-color: #ffebe9;
}

/* === Empty 空白侧 === */
.empty-side {
  background-color: #f6f8fa;
}

.empty-gutter {
  background-color: #f6f8fa;
  cursor: default;
}

.empty-content {
  background-color: #f6f8fa;
}

/* === 选中状态 === */
.row-selected .diff-gutter,
.row-selected .added-gutter,
.row-selected .deleted-gutter {
  background-color: rgba(255, 238, 128, 0.4);
  border-left: 3px solid #0969da;
}

/* === Hover 状态 === */
.gutter-hovered {
  background-color: rgba(9, 105, 218, 0.15) !important;
}

/* === 评论按钮 === */
.comment-btn {
  position: absolute;
  left: 2px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background-color: #0969da;
  color: white;
  font-size: 12px;
  font-weight: bold;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
  transition: transform 0.1s ease;
  z-index: 10;
}

.comment-btn:hover {
  transform: translateY(-50%) scale(1.15);
  background-color: #0860c7;
}

/* === 行内差异高亮（word-level diff） === */
.inline-highlight-del {
  background-color: rgba(255, 129, 130, 0.4);
  border-radius: 2px;
}

.inline-highlight-add {
  background-color: rgba(171, 242, 188, 0.5);
  border-radius: 2px;
}

/* === 分隔线 === */
.diff-side-before {
  border-right: 1px solid #d0d7de;
}
</style>
