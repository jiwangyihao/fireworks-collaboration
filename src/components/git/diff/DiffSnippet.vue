<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  diffHunk: string;
}>();

// Parse diff hunk string into line objects
const parsedLines = computed(() => {
  if (!props.diffHunk) return [];

  const lines = props.diffHunk.split(/\r?\n/);
  const result = [];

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

  return result;
});
</script>

<template>
  <div
    class="diff-snippet rounded-md border border-base-200 overflow-hidden text-xs bg-base-100 mt-2 mb-3"
  >
    <div
      v-for="(line, idx) in parsedLines"
      :key="idx"
      class="snippet-row flex font-mono leading-relaxed"
      :class="{
        'bg-error/10 text-error-content': line.type === 'deleted',
        'bg-success/10 text-success-content': line.type === 'added',
        'bg-base-200/50 text-base-content/60 py-1': line.type === 'hunk',
        'hover:bg-base-200': line.type !== 'hunk',
      }"
    >
      <template v-if="line.type !== 'hunk'">
        <div
          class="snippet-gutter shrink-0 w-8 text-right pr-2 text-base-content/40 select-none border-r border-transparent"
          :class="{ 'border-error/20 bg-error/5': line.type === 'deleted' }"
        >
          {{ line.oldLine }}
        </div>
        <div
          class="snippet-gutter shrink-0 w-8 text-right pr-2 text-base-content/40 select-none border-r border-base-200/50"
          :class="{ 'border-success/20 bg-success/5': line.type === 'added' }"
        >
          {{ line.newLine }}
        </div>
        <div
          class="snippet-prefix shrink-0 w-6 text-center select-none"
          :class="{
            'text-error': line.type === 'deleted',
            'text-success': line.type === 'added',
          }"
        >
          <span v-if="line.type === 'deleted'">-</span>
          <span v-else-if="line.type === 'added'">+</span>
          <span v-else>&nbsp;</span>
        </div>
        <div
          class="snippet-content whitespace-pre-wrap break-all flex-1 py-[1px]"
        >
          {{ line.content || " " }}
        </div>
      </template>

      <template v-else>
        <!-- Hunk Header -->
        <div class="whitespace-pre flex-1 px-3">
          {{ line.content }}
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.diff-snippet {
  /* Box shadow for a small subtle lift, typical of GitHub snippets */
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
}
.snippet-row {
  min-height: 20px;
}
</style>
