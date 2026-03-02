<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  diffHunk: string;
  line?: number | null;
  originalLine?: number | null;
  startLine?: number | null;
  originalStartLine?: number | null;
  side?: string | null;
  startSide?: string | null;
}>();

// Parse diff hunk string into line objects
const parsedLines = computed(() => {
  if (!props.diffHunk) return [];

  const lines = props.diffHunk.split(/\r?\n/);
  const result: any[] = [];

  let oldLineNum = 0;
  let newLineNum = 0;

  for (const line of lines) {
    if (line.startsWith("@@")) {
      // Parse hunk header: @@ -oldStart,oldLines +newStart,newLines @@
      const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (match) {
        oldLineNum = parseInt(match[1], 10);
        newLineNum = parseInt(match[3], 10);
      }
      result.push({
        type: "hunk",
        content: line,
        oldLine: "",
        newLine: "",
      });
    } else if (line.startsWith("-")) {
      result.push({
        type: "deleted",
        content: line.substring(1),
        oldLine: oldLineNum++,
        newLine: "",
      });
    } else if (line.startsWith("+")) {
      result.push({
        type: "added",
        content: line.substring(1),
        oldLine: "",
        newLine: newLineNum++,
      });
    } else if (line.startsWith(" ")) {
      result.push({
        type: "context",
        content: line.substring(1),
        oldLine: oldLineNum++,
        newLine: newLineNum++,
      });
    } else {
      // Fallback for empty or unexpected lines
      result.push({
        type: "context",
        content: line,
        oldLine: oldLineNum ? oldLineNum++ : "",
        newLine: newLineNum ? newLineNum++ : "",
      });
    }
  }

  // Determine selection range for truncation
  const targetLine = props.line ?? props.originalLine;
  const targetStartLine =
    props.startLine ?? props.originalStartLine ?? targetLine;
  const startSide = props.startSide || props.side || "RIGHT";

  if (targetLine !== undefined && targetLine !== null) {
    let startIdx = -1;

    for (let i = 0; i < result.length; i++) {
      const lineObj = result[i];
      if (lineObj.type === "hunk") continue;

      const lineOld = lineObj.oldLine;
      const lineNew = lineObj.newLine;

      // Match start
      const matchStart =
        startSide === "LEFT"
          ? lineOld === targetStartLine
          : lineNew === targetStartLine;

      if (matchStart) {
        startIdx = i;
        break;
      }
    }

    if (startIdx !== -1) {
      // Find end target
      let endIdx = startIdx;
      const targetEndSide = props.side || "RIGHT";
      for (let i = startIdx; i < result.length; i++) {
        const lineObj = result[i];
        if (lineObj.type === "hunk") continue;
        const lineOld = lineObj.oldLine;
        const lineNew = lineObj.newLine;
        const matchEnd =
          targetEndSide === "LEFT"
            ? lineOld === targetLine
            : lineNew === targetLine;
        if (matchEnd) {
          endIdx = i;
          break;
        }
      }

      // Mark targeted lines
      for (let i = startIdx; i <= endIdx; i++) {
        if (result[i].type !== "hunk") {
          result[i].isTarget = true;
        }
      }

      let sliceStart = startIdx;
      let contextCountStart = 0;
      // Look upwards for up to 4 context lines
      while (sliceStart > 0 && contextCountStart < 4) {
        sliceStart--;
        if (result[sliceStart].type === "hunk") {
          sliceStart++; // Exclude the hunk header
          break;
        }
        contextCountStart++;
      }

      let sliceEnd = endIdx;
      let contextCountEnd = 0;
      // Look downwards for up to 4 context lines
      while (sliceEnd < result.length - 1 && contextCountEnd < 4) {
        sliceEnd++;
        if (result[sliceEnd].type === "hunk") {
          sliceEnd--;
          break;
        }
        contextCountEnd++;
      }

      const sliced = result.slice(sliceStart, sliceEnd + 1);
      // Ensure the hunk header is always included if present
      if (
        sliced.length > 0 &&
        sliced[0].type !== "hunk" &&
        result.length > 0 &&
        result[0].type === "hunk"
      ) {
        sliced.unshift(result[0]);
      }

      return sliced;
    }
  }

  return result;
});
</script>

<template>
  <div class="diff-snippet max-w-full overflow-x-auto bg-base-100">
    <div
      v-for="(line, idx) in parsedLines"
      :key="idx"
      class="snippet-row flex font-mono"
      :class="[
        `snippet-row-${line.type}`,
        { 'bg-warning/20 hover:bg-warning/30': line.isTarget },
      ]"
    >
      <template v-if="line.type !== 'hunk'">
        <div
          class="snippet-gutter snippet-gutter-left pl-2 pr-2 select-none shrink-0"
          :class="`snippet-gutter-${line.type}`"
        >
          {{ line.oldLine }}
        </div>
        <div
          class="snippet-gutter snippet-gutter-right px-2 select-none shrink-0"
          :class="`snippet-gutter-${line.type}`"
        >
          {{ line.newLine }}
        </div>
        <div
          class="snippet-prefix shrink-0 pl-1 pr-1 select-none whitespace-pre"
          :class="`snippet-prefix-${line.type}`"
        >
          <span v-if="line.type === 'deleted'">-</span>
          <span v-else-if="line.type === 'added'">+</span>
          <span v-else>&nbsp;</span>
        </div>
        <div
          class="snippet-content py-[1px] whitespace-pre-wrap break-all flex-1"
        >
          <pre><code>{{ line.content || " " }}</code></pre>
        </div>
      </template>

      <template v-else>
        <!-- Hunk Header -->
        <div
          class="snippet-gutter-hunk snippet-gutter-left select-none shrink-0 pl-2 pr-2"
        ></div>
        <div
          class="snippet-gutter-hunk snippet-gutter-right select-none shrink-0 px-2"
        ></div>
        <div
          class="snippet-content hunk-content whitespace-pre flex-1 px-3 py-[1px]"
        >
          {{ line.content }}
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.diff-snippet {
  border-color: var(--diff-border, #d0d7de);
  background-color: var(--diff-bg, #ffffff);
  color: var(--diff-text, #1f2328);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
}

.snippet-row {
  min-height: 20px;
  line-height: 20px;
  font-size: 12px;
  font-family: inherit; /* Should inherit SF Mono/Menlo from global if set, else tailwind's font-mono */
}

/* Hunk */
.snippet-row-hunk {
  background-color: var(--diff-hunk-bg, #f6f8fa);
  border-bottom: 1px solid var(--diff-border, #d0d7de);
}
.snippet-gutter-hunk {
  background-color: var(--diff-hunk-gutter-bg, #ddf4ff);
  min-width: 40px; /* Align with line numbers */
}
.hunk-content {
  color: var(--diff-hunk-text, rgba(31, 35, 40, 0.7));
}

/* Context */
.snippet-row-context {
  background-color: var(--diff-context-bg, #ffffff);
}
.snippet-gutter-context {
  background-color: var(--diff-gutter-bg, #ffffff);
}

/* Added */
.snippet-row-added {
  background-color: var(--diff-added-bg, #e6ffec);
}
.snippet-gutter-added {
  background-color: var(--diff-added-gutter-bg, #ccffd8);
}

/* Deleted */
.snippet-row-deleted {
  background-color: var(--diff-deleted-bg, #ffebe9);
}
.snippet-gutter-deleted {
  background-color: var(--diff-deleted-gutter-bg, #ffd7d5);
}

/* Gutter Base */
.snippet-gutter {
  color: var(--diff-gutter-color, rgba(31, 35, 40, 0.38));
  text-align: right;
  min-width: 40px;
  font-variant-numeric: tabular-nums;
  cursor: default;
}

/* Only right border on the right gutter */
.snippet-gutter-right {
  border-right: 1px solid var(--diff-border, #d0d7de);
}

/* Prevent pre/code from messing up layout */
.snippet-content pre,
.snippet-content code {
  margin: 0 !important;
  padding: 0 !important;
  font-family: inherit !important;
  font-size: inherit !important;
  line-height: inherit !important;
  white-space: pre-wrap !important;
  word-break: break-all !important;
  background: transparent !important;
  border: none !important;
  border-radius: 0 !important;
  color: inherit !important;
  box-shadow: none !important;
}
</style>
