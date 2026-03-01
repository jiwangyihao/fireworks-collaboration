<script setup lang="ts">
/**
 * DiffRow.vue
 * Diff 单行渲染组件
 *
 * 参考 GitHub Desktop 的 side-by-side-diff-row.tsx
 * 每一行由左右两侧组成，每侧包含行号和内容
 */
import { computed } from "vue";
import { DiffRowType, type DiffRow } from "@/components/git/diff/diff-types";
import { computeInlineDiff, type DiffToken } from "@/components/git/diff/inline-diff";
import BaseIcon from "@/components/ui/BaseIcon.vue";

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
  /** 此行是否匹配搜索 */
  isSearchMatch?: boolean;
  /** 此行是否是当前搜索焦点 */
  isCurrentSearchMatch?: boolean;
  /** 是否显示行级评论按钮 */
  showComments?: boolean;
  /** 是否显示行级暂存按钮 */
  showStaging?: boolean;
  /** 当前文件是否已暂存（影响暂存按钮图标和行为） */
  isStaged?: boolean;
  /** 是否因为是选区的边缘而始终显示操作按钮，并且代表操作整个选区 */
  showActionsOnSelect?: boolean;
}>();

const emit = defineEmits<{
  (e: "gutter-mousedown", index: number, side: "LEFT" | "RIGHT"): void;
  (e: "gutter-dblclick", index: number, side: "LEFT" | "RIGHT"): void;
  (e: "gutter-mouseenter", index: number): void;
  (e: "gutter-mouseleave", index: number): void;
  (e: "comment-click", index: number, side: "LEFT" | "RIGHT"): void;
  (e: "expand-fold", index: number): void;
  (e: "stage-line-click", index: number, side: "LEFT" | "RIGHT"): void;
  (e: "discard-line-click", index: number, side: "LEFT" | "RIGHT"): void;
  (e: "stage-hunk-click", index: number): void;
  (e: "discard-hunk-click", index: number): void;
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

/** 当前行是否是变更行（Added / Deleted / Modified），用于决定是否显示行级暂存按钮 */
const isChangeLine = computed(() => {
  const t = props.row.type;
  return (
    t === DiffRowType.Added ||
    t === DiffRowType.Deleted ||
    t === DiffRowType.Modified
  );
});

const onGutterMouseDown = (side: "LEFT" | "RIGHT") => {
  emit("gutter-mousedown", props.index, side);
};

const onGutterDoubleClick = (side: "LEFT" | "RIGHT") => {
  emit("gutter-dblclick", props.index, side);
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

const onStageLineClick = (side: "LEFT" | "RIGHT") => {
  emit("stage-line-click", props.index, side);
};

const onDiscardLineClick = (side: "LEFT" | "RIGHT") => {
  emit("discard-line-click", props.index, side);
};

const onStageHunkClick = () => {
  emit("stage-hunk-click", props.index);
};

const onDiscardHunkClick = () => {
  emit("discard-hunk-click", props.index);
};

/** 通过给行号数字本身设定最小宽度并取消 gutter 的固定宽度，利用 padding 自然撑开容器，实现对齐和自适应 */
const lineNumberStyle = computed(() => ({
  minWidth: `${Math.max(3, props.lineNumberWidth)}ch`,
  textAlign: "right" as const,
}));
</script>

<template>
  <!-- Hunk 分隔行 -->
  <div
    v-if="row.type === DiffRowType.Hunk"
    :class="[
      'diff-row',
      rowClass,
      { 'search-match': isSearchMatch, 'search-current': isCurrentSearchMatch },
    ]"
    @mouseenter="onGutterMouseEnter"
    @mouseleave="onGutterMouseLeave"
  >
    <div class="diff-side diff-side-before hunk-side">
      <div class="diff-gutter hunk-gutter">
        <div
          v-if="showStaging && isHovered"
          class="gutter-actions"
          @mousedown.stop
        >
          <div
            v-if="!isStaged"
            class="tooltip tooltip-right"
            data-tip="暂存此变更块"
          >
            <button
              class="gutter-action-btn action-stage"
              @click.stop="onStageHunkClick"
            >
              <BaseIcon icon="ph--plus" size="xs" />
            </button>
          </div>
          <div
            v-if="!isStaged"
            class="tooltip tooltip-right"
            data-tip="丢弃此变更块"
          >
            <button
              class="gutter-action-btn action-discard"
              @click.stop="onDiscardHunkClick"
            >
              <BaseIcon icon="ph--arrow-counter-clockwise" size="xs" />
            </button>
          </div>
          <div
            v-if="isStaged"
            class="tooltip tooltip-right"
            data-tip="取消暂存此变更块"
          >
            <button
              class="gutter-action-btn action-unstage"
              @click.stop="onStageHunkClick"
            >
              <BaseIcon icon="ph--minus" size="xs" />
            </button>
          </div>
        </div>
        <span class="line-number" :style="lineNumberStyle"></span>
      </div>
      <div class="diff-content hunk-content">{{ row.header }}</div>
    </div>
    <div class="diff-side diff-side-after hunk-side">
      <div class="diff-gutter hunk-gutter"></div>
      <div class="diff-content hunk-content">{{ row.header }}</div>
    </div>
  </div>

  <!-- Context 上下文行 -->
  <div
    v-else-if="row.type === DiffRowType.Context"
    :class="[
      'diff-row',
      rowClass,
      {
        'row-selected': isSelected,
        'search-match': isSearchMatch,
        'search-current': isCurrentSearchMatch,
      },
    ]"
  >
    <div class="diff-side diff-side-before">
      <div
        class="diff-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @dblclick="onGutterDoubleClick('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle">{{
          formatLineNumber(row.beforeLineNumber)
        }}</span>
        <div
          v-if="
            (isHovered || showActionsOnSelect) &&
            (showComments ||
              (showStaging && (isChangeLine || showActionsOnSelect)))
          "
          class="gutter-actions"
          @mousedown.stop
        >
          <div
            v-if="showComments"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '评论选区' : '评论'"
          >
            <button
              class="gutter-action-btn action-comment"
              @click.stop="onCommentClick('LEFT')"
            >
              <BaseIcon icon="ph--chat-text" size="xs" />
            </button>
          </div>
          <div
            v-if="
              showStaging && !isStaged && (isChangeLine || showActionsOnSelect)
            "
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '暂存选区' : '暂存此行'"
          >
            <button
              class="gutter-action-btn action-stage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--plus" size="xs" />
            </button>
          </div>
          <div
            v-if="
              showStaging && !isStaged && (isChangeLine || showActionsOnSelect)
            "
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '丢弃选区' : '丢弃此行'"
          >
            <button
              class="gutter-action-btn action-discard"
              @click.stop="onDiscardLineClick('LEFT')"
            >
              <BaseIcon icon="ph--arrow-counter-clockwise" size="xs" />
            </button>
          </div>
          <div
            v-if="
              showStaging && isStaged && (isChangeLine || showActionsOnSelect)
            "
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '取消暂存选区' : '取消暂存此行'"
          >
            <button
              class="gutter-action-btn action-unstage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--minus" size="xs" />
            </button>
          </div>
        </div>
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
        @dblclick="onGutterDoubleClick('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle">{{
          formatLineNumber(row.afterLineNumber)
        }}</span>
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
      {
        'row-selected': isSelected,
        'search-match': isSearchMatch,
        'search-current': isCurrentSearchMatch,
      },
    ]"
  >
    <div class="diff-side diff-side-before empty-side">
      <div
        class="diff-gutter empty-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @dblclick="onGutterDoubleClick('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <div
          v-if="
            (isHovered || showActionsOnSelect) && (showComments || showStaging)
          "
          class="gutter-actions"
          @mousedown.stop
        >
          <div
            v-if="showComments"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '评论选区' : '评论'"
          >
            <button
              class="gutter-action-btn action-comment"
              @click.stop="onCommentClick('LEFT')"
            >
              <BaseIcon icon="ph--chat-text" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && !isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '暂存选区' : '暂存此行'"
          >
            <button
              class="gutter-action-btn action-stage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--plus" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && !isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '丢弃选区' : '丢弃此行'"
          >
            <button
              class="gutter-action-btn action-discard"
              @click.stop="onDiscardLineClick('LEFT')"
            >
              <BaseIcon icon="ph--arrow-counter-clockwise" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '取消暂存选区' : '取消暂存此行'"
          >
            <button
              class="gutter-action-btn action-unstage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--minus" size="xs" />
            </button>
          </div>
        </div>
        <span class="line-number" :style="lineNumberStyle"></span>
      </div>
      <div class="diff-content empty-content"></div>
    </div>
    <div class="diff-side diff-side-after added-side">
      <div
        class="diff-gutter added-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('RIGHT')"
        @dblclick="onGutterDoubleClick('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle">{{
          formatLineNumber(row.data.lineNumber)
        }}</span>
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
      {
        'row-selected': isSelected,
        'search-match': isSearchMatch,
        'search-current': isCurrentSearchMatch,
      },
    ]"
  >
    <div class="diff-side diff-side-before deleted-side">
      <div
        class="diff-gutter deleted-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @dblclick="onGutterDoubleClick('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle">{{
          formatLineNumber(row.data.lineNumber)
        }}</span>
        <div
          v-if="
            (isHovered || showActionsOnSelect) && (showComments || showStaging)
          "
          class="gutter-actions"
          @mousedown.stop
        >
          <div
            v-if="showComments"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '评论选区' : '评论'"
          >
            <button
              class="gutter-action-btn action-comment"
              @click.stop="onCommentClick('LEFT')"
            >
              <BaseIcon icon="ph--chat-text" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && !isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '暂存选区' : '暂存此行'"
          >
            <button
              class="gutter-action-btn action-stage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--plus" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && !isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '丢弃选区' : '丢弃此行'"
          >
            <button
              class="gutter-action-btn action-discard"
              @click.stop="onDiscardLineClick('LEFT')"
            >
              <BaseIcon icon="ph--arrow-counter-clockwise" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '取消暂存选区' : '取消暂存此行'"
          >
            <button
              class="gutter-action-btn action-unstage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--minus" size="xs" />
            </button>
          </div>
        </div>
      </div>
      <div class="diff-content deleted-content">
        <pre><code>{{ row.data.content }}</code></pre>
      </div>
    </div>
    <div class="diff-side diff-side-after empty-side">
      <div
        class="diff-gutter empty-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('RIGHT')"
        @dblclick="onGutterDoubleClick('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle"></span>
      </div>
      <div class="diff-content empty-content"></div>
    </div>
  </div>

  <!-- Modified 修改行（左删右增对齐显示 + 行内差异高亮） -->
  <div
    v-else-if="row.type === DiffRowType.Modified"
    :class="[
      'diff-row',
      rowClass,
      {
        'row-selected': isSelected,
        'search-match': isSearchMatch,
        'search-current': isCurrentSearchMatch,
      },
    ]"
  >
    <div class="diff-side diff-side-before deleted-side">
      <div
        class="diff-gutter deleted-gutter"
        :class="{ 'gutter-hovered': isHovered }"
        @mousedown.prevent="onGutterMouseDown('LEFT')"
        @dblclick="onGutterDoubleClick('LEFT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle">{{
          formatLineNumber(row.beforeData.lineNumber)
        }}</span>
        <div
          v-if="
            (isHovered || showActionsOnSelect) && (showComments || showStaging)
          "
          class="gutter-actions"
          @mousedown.stop
        >
          <div
            v-if="showComments"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '评论选区' : '评论'"
          >
            <button
              class="gutter-action-btn action-comment"
              @click.stop="onCommentClick('LEFT')"
            >
              <BaseIcon icon="ph--chat-text" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && !isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '暂存选区' : '暂存此行'"
          >
            <button
              class="gutter-action-btn action-stage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--plus" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && !isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '丢弃选区' : '丢弃此行'"
          >
            <button
              class="gutter-action-btn action-discard"
              @click.stop="onDiscardLineClick('LEFT')"
            >
              <BaseIcon icon="ph--arrow-counter-clockwise" size="xs" />
            </button>
          </div>
          <div
            v-if="showStaging && isStaged"
            class="tooltip tooltip-right"
            :data-tip="showActionsOnSelect ? '取消暂存选区' : '取消暂存此行'"
          >
            <button
              class="gutter-action-btn action-unstage"
              @click.stop="onStageLineClick('LEFT')"
            >
              <BaseIcon icon="ph--minus" size="xs" />
            </button>
          </div>
        </div>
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
        @dblclick="onGutterDoubleClick('RIGHT')"
        @mouseenter="onGutterMouseEnter"
        @mouseleave="onGutterMouseLeave"
      >
        <span class="line-number" :style="lineNumberStyle">{{
          formatLineNumber(row.afterData.lineNumber)
        }}</span>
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

  <!-- FoldedContext 折叠的上下文区域 -->
  <div
    v-else-if="row.type === DiffRowType.FoldedContext"
    class="diff-row diff-row-folded"
  >
    <div class="diff-side diff-side-before folded-side">
      <div
        class="diff-gutter folded-gutter"
        @click="emit('expand-fold', index)"
      >
        <span class="line-number" :style="lineNumberStyle">⋯</span>
      </div>
      <div
        class="diff-content folded-content"
        @click="emit('expand-fold', index)"
      >
        <span class="folded-label">↕ 展开 {{ row.foldedCount }} 行</span>
      </div>
    </div>
    <div class="diff-side diff-side-after folded-side">
      <div
        class="diff-gutter folded-gutter"
        @click="emit('expand-fold', index)"
      >
        <span class="line-number" :style="lineNumberStyle">⋯</span>
      </div>
      <div
        class="diff-content folded-content"
        @click="emit('expand-fold', index)"
      >
        <span class="folded-label">↕ 展开 {{ row.foldedCount }} 行</span>
      </div>
    </div>
  </div>
</template>

<!-- 全局 CSS 变量（不 scoped，用于定义 diff 主题色） -->
<style>
:root {
  --diff-bg: #ffffff;
  --diff-text: #1f2328;
  --diff-gutter-color: rgba(31, 35, 40, 0.38);
  --diff-gutter-bg: #ffffff;
  --diff-gutter-hover: rgba(9, 105, 218, 0.1);
  --diff-border: #d0d7de;
  --diff-hunk-bg: #f6f8fa;
  --diff-hunk-gutter-bg: #ddf4ff;
  --diff-hunk-text: rgba(31, 35, 40, 0.7);
  --diff-context-bg: #ffffff;
  --diff-added-bg: #e6ffec;
  --diff-added-gutter-bg: #ccffd8;
  --diff-deleted-bg: #ffebe9;
  --diff-deleted-gutter-bg: #ffd7d5;
  --diff-empty-bg: #f6f8fa;
  --diff-selected-gutter-bg: rgba(255, 238, 128, 0.4);
  --diff-selected-border: #0969da;
  --diff-hover-bg: rgba(9, 105, 218, 0.15);
  --diff-comment-btn-bg: #0969da;
  --diff-comment-btn-hover-bg: #0860c7;
  --diff-inline-del-bg: rgba(255, 129, 130, 0.4);
  --diff-inline-add-bg: rgba(171, 242, 188, 0.5);
}

[data-theme="dark"],
[data-theme="synthwave"],
[data-theme="halloween"],
[data-theme="forest"],
[data-theme="black"],
[data-theme="luxury"],
[data-theme="dracula"],
[data-theme="business"],
[data-theme="night"],
[data-theme="coffee"],
[data-theme="dim"],
[data-theme="sunset"],
[data-theme="abyss"] {
  --diff-bg: #0d1117;
  --diff-text: #e6edf3;
  --diff-gutter-color: rgba(230, 237, 243, 0.38);
  --diff-gutter-bg: #0d1117;
  --diff-gutter-hover: rgba(56, 139, 253, 0.15);
  --diff-border: #30363d;
  --diff-hunk-bg: #161b22;
  --diff-hunk-gutter-bg: rgba(56, 139, 253, 0.15);
  --diff-hunk-text: rgba(230, 237, 243, 0.7);
  --diff-context-bg: #0d1117;
  --diff-added-bg: rgba(46, 160, 67, 0.15);
  --diff-added-gutter-bg: rgba(46, 160, 67, 0.3);
  --diff-deleted-bg: rgba(248, 81, 73, 0.15);
  --diff-deleted-gutter-bg: rgba(248, 81, 73, 0.3);
  --diff-empty-bg: #161b22;
  --diff-selected-gutter-bg: rgba(187, 128, 9, 0.3);
  --diff-selected-border: #388bfd;
  --diff-hover-bg: rgba(56, 139, 253, 0.2);
  --diff-comment-btn-bg: #388bfd;
  --diff-comment-btn-hover-bg: #58a6ff;
  --diff-inline-del-bg: rgba(248, 81, 73, 0.4);
  --diff-inline-add-bg: rgba(46, 160, 67, 0.4);
}
</style>

<style scoped>
.diff-row {
  display: flex;
  width: 100%;
  font-family: "SF Mono", "Menlo", "Monaco", "Consolas", monospace;
  font-size: 12px;
  line-height: 20px;
  background-color: var(--diff-bg);
  color: var(--diff-text);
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
  text-align: right;
  color: var(--diff-gutter-color);
  background-color: var(--diff-gutter-bg);
  user-select: none;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.diff-side-before .diff-gutter {
  padding: 0 8px 0 32px;
}

.diff-side-after .diff-gutter {
  padding: 0 8px;
}

.diff-gutter:hover {
  background-color: var(--diff-gutter-hover);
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
  color: var(--diff-text);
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
  background-color: var(--diff-hunk-bg);
}

.hunk-gutter {
  background-color: var(--diff-hunk-gutter-bg);
  color: var(--diff-gutter-color);
  cursor: default;
}

.hunk-content {
  color: var(--diff-hunk-text);
  font-style: italic;
}

.hunk-side {
  border-bottom: 1px solid var(--diff-border);
}

/* === Context 上下文行 === */
.diff-row-context {
  background-color: var(--diff-context-bg);
}

/* === Added 新增行 === */
.added-side {
  background-color: var(--diff-added-bg);
}

.added-gutter {
  background-color: var(--diff-added-gutter-bg);
}

.added-content {
  background-color: var(--diff-added-bg);
}

/* === Deleted 删除行 === */
.deleted-side {
  background-color: var(--diff-deleted-bg);
}

.deleted-gutter {
  background-color: var(--diff-deleted-gutter-bg);
}

.deleted-content {
  background-color: var(--diff-deleted-bg);
}

/* === Empty 空白侧 === */
.empty-side {
  background-color: var(--diff-empty-bg);
}

.empty-gutter {
  background-color: var(--diff-empty-bg);
  cursor: default;
}

.empty-content {
  background-color: var(--diff-empty-bg);
}

/* === 选中状态 === */
.row-selected .diff-gutter,
.row-selected .added-gutter,
.row-selected .deleted-gutter {
  background-color: var(--diff-selected-gutter-bg);
  border-left: 3px solid var(--diff-selected-border);
}

/* === Hover 状态 === */
.gutter-hovered {
  background-color: var(--diff-hover-bg) !important;
}

/* === Gutter 操作按钮容器 === */
.gutter-actions {
  position: absolute;
  left: 2px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: row;
  gap: 2px;
  z-index: 10;
}

/* === 统一操作按钮基础样式 === */
.gutter-action-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 3px;
  color: white;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
  transition:
    transform 0.1s ease,
    filter 0.1s ease;
  flex-shrink: 0;
}

.gutter-action-btn:hover {
  transform: scale(1.2);
  filter: brightness(0.9);
}

/* 评论按钮 - 蓝色 */
.action-comment {
  background-color: var(--diff-comment-btn-bg, #0969da);
}

.action-comment:hover {
  background-color: var(--diff-comment-btn-hover-bg, #0550ae);
}

/* 暂存按钮 - 绿色 */
.action-stage {
  background-color: #2da44e;
}

.action-stage:hover {
  background-color: #1a7f37;
}

/* 丢弃按钮 - 红色 */
.action-discard {
  background-color: #cf222e;
}

.action-discard:hover {
  background-color: #a40e26;
}

/* 取消暂存按钮 - 橙色 */
.action-unstage {
  background-color: #bf8700;
}

.action-unstage:hover {
  background-color: #9a6700;
}

/* === 行内差异高亮（word-level diff） === */
.inline-highlight-del {
  background-color: var(--diff-inline-del-bg);
  border-radius: 2px;
}

.inline-highlight-add {
  background-color: var(--diff-inline-add-bg);
  border-radius: 2px;
}

/* === 分隔线 === */
.diff-side-before {
  border-right: 1px solid var(--diff-border);
}

/* === 搜索匹配高亮 === */
.search-match {
  outline: 1px solid rgba(255, 200, 0, 0.5);
  outline-offset: -1px;
}

.search-match .diff-content {
  background-color: rgba(255, 200, 0, 0.1) !important;
}

.search-current {
  outline: 2px solid rgba(255, 165, 0, 0.8);
  outline-offset: -2px;
}

.search-current .diff-content {
  background-color: rgba(255, 165, 0, 0.2) !important;
}

/* === 折叠的上下文行 === */
.diff-row-folded {
  background-color: var(--diff-hunk-bg);
}

.folded-side {
  border-top: 1px solid var(--diff-border);
  border-bottom: 1px solid var(--diff-border);
}

.folded-gutter {
  background-color: var(--diff-hunk-gutter-bg);
  color: var(--diff-gutter-color);
  cursor: pointer;
  text-align: center;
  justify-content: center;
}

.folded-content {
  cursor: pointer;
  color: var(--diff-comment-btn-bg, #0969da);
  font-size: 11px;
  display: flex;
  align-items: center;
  transition: background-color 0.15s;
}

.folded-content:hover {
  background-color: var(--diff-gutter-hover) !important;
}

.folded-label {
  font-style: italic;
  user-select: none;
}
</style>
