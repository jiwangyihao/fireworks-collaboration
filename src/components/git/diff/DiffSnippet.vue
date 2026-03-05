<script setup lang="ts">
import { computed } from "vue";
import { diffChars } from "diff";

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
    } else if (line === "\\ No newline at end of file") {
      // Ignore the indicator since it's just visual clutter for snippets
      continue;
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
          ? lineOld !== "" && Number(lineOld) === Number(targetStartLine)
          : lineNew !== "" && Number(lineNew) === Number(targetStartLine);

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
            ? lineOld !== "" && Number(lineOld) === Number(targetLine)
            : lineNew !== "" && Number(lineNew) === Number(targetLine);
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
      while (
        sliceStart > 0 &&
        (result[sliceStart - 1].type === "added" ||
          result[sliceStart - 1].type === "deleted")
      ) {
        sliceStart--;
      }

      let sliceEnd = endIdx;
      while (
        sliceEnd < result.length - 1 &&
        (result[sliceEnd + 1].type === "added" ||
          result[sliceEnd + 1].type === "deleted")
      ) {
        sliceEnd++;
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

      applyWordDiffs(sliced);
      return sliced;
    }
  }

  applyWordDiffs(result);
  return result;
});

function applyWordDiffs(lines: any[]) {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type === "hunk" || lines[i].type === "context") {
      i++;
      continue;
    }
    const startDel = i;
    while (i < lines.length && lines[i].type === "deleted") i++;
    const endDel = i;

    const startAdd = i;
    while (i < lines.length && lines[i].type === "added") i++;
    const endAdd = i;

    if (endDel > startDel && endAdd > startAdd) {
      const delLines = lines.slice(startDel, endDel);
      const addLines = lines.slice(startAdd, endAdd);

      const delText = delLines.map((l) => l.content).join("\n") + "\n";
      const addText = addLines.map((l) => l.content).join("\n") + "\n";

      const changes = diffChars(delText, addText);

      distributeChanges(delLines, changes, false);
      distributeChanges(addLines, changes, true);
    } else {
      if (endDel === startDel && endAdd === startAdd) {
        i++;
      }
    }
  }
}

function distributeChanges(lines: any[], changes: any[], isAdd: boolean) {
  let lineIdx = 0;
  let currentLine = lines[lineIdx];
  if (!currentLine) return;
  currentLine.segments = [];

  for (const change of changes) {
    if (isAdd && change.removed) continue;
    if (!isAdd && change.added) continue;

    let textLeft = change.value;
    while (textLeft.length > 0 && lineIdx < lines.length) {
      currentLine = lines[lineIdx];
      if (!currentLine.segments) currentLine.segments = [];

      const nlIdx = textLeft.indexOf("\n");
      if (nlIdx === -1) {
        if (textLeft.length > 0)
          currentLine.segments.push({
            text: textLeft,
            highlight: !!(isAdd ? change.added : change.removed),
          });
        break;
      } else {
        const textBeforeNl = textLeft.substring(0, nlIdx);
        if (textBeforeNl.length > 0)
          currentLine.segments.push({
            text: textBeforeNl,
            highlight: !!(isAdd ? change.added : change.removed),
          });
        lineIdx++;
        textLeft = textLeft.substring(nlIdx + 1);
      }
    }
  }
}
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
          <pre><code v-if="line.segments && line.segments.length"><span
                v-for="(seg, sIdx) in line.segments"
                :key="sIdx"
                :class="{
                  'snippet-word-deleted': seg.highlight && line.type === 'deleted',
                  'snippet-word-added': seg.highlight && line.type === 'added',
                }"
              >{{ seg.text }}</span></code><code v-else>{{ line.content || " " }}</code></pre>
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

:global(html[data-theme="dark"]) .diff-snippet {
  --diff-bg: #0d1117;
  --diff-text: #e6edf3;
  --diff-border: #30363d;
  --diff-hunk-bg: #161b22;
  --diff-hunk-gutter-bg: rgba(56, 139, 253, 0.15);
  --diff-hunk-text: #7d8590;
  --diff-gutter-bg: #0d1117;
  --diff-gutter-color: #6e7681;
  --diff-context-bg: #0d1117;
  --diff-added-bg: rgba(46, 160, 67, 0.15);
  --diff-added-gutter-bg: rgba(46, 160, 67, 0.25);
  --diff-added-word-bg: rgba(46, 160, 67, 0.4);
  --diff-deleted-bg: rgba(248, 81, 73, 0.1);
  --diff-deleted-gutter-bg: rgba(248, 81, 73, 0.2);
  --diff-deleted-word-bg: rgba(248, 81, 73, 0.4);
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
.snippet-word-added {
  background-color: var(--diff-added-word-bg, #abf2bc);
}

/* Deleted */
.snippet-row-deleted {
  background-color: var(--diff-deleted-bg, #ffebe9);
}
.snippet-gutter-deleted {
  background-color: var(--diff-deleted-gutter-bg, #ffd7d5);
}
.snippet-word-deleted {
  background-color: var(--diff-deleted-word-bg, #ffb1b2);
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
