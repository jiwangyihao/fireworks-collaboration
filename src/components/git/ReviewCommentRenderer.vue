<script setup lang="ts">
import { computed } from "vue";
import { createPatch } from "diff";
import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import DiffSnippet from "@/components/git/diff/DiffSnippet.vue";
import BaseIcon from "@/components/ui/BaseIcon.vue";

const props = defineProps<{
  content: string;
  commentPath?: string;
  startLine?: number;
  endLine?: number;
  diffHunk?: string;
}>();

const emit = defineEmits<{
  (e: "apply-suggestion", code: string): void;
}>();

// 解析出 markdown 中的 suggestion 块
const parsedContent = computed(() => {
  const blocks = [];
  let remainingText = props.content || "";

  while (true) {
    const sugStart = remainingText.indexOf("```suggestion");
    if (sugStart === -1) {
      if (remainingText.trim()) {
        blocks.push({ type: "markdown", content: remainingText });
      }
      break;
    }

    // Push preceding markdown if exists
    const beforeSug = remainingText.slice(0, sugStart);
    if (beforeSug.trim()) {
      blocks.push({ type: "markdown", content: beforeSug });
    }

    // Find the end of the "```suggestion\n" line
    let contentStart = remainingText.indexOf("\n", sugStart);
    if (contentStart === -1)
      contentStart = sugStart + 13; // fallback
    else contentStart += 1;

    remainingText = remainingText.slice(contentStart);

    // Now find the closing ```
    // But since the suggestion itself might contain ```, we need to find the LAST ``` in the text, or the NEXT ``` that sits on its own line.
    // GitHub typically puts ``` on a new line at the end.
    let closeIndex = remainingText.indexOf("\n```");

    // If we have multiple \n``` we want to be careful. But GitHub's syntax is usually:
    // ```suggestion
    // ...
    // ```
    // If the suggestion code itself uses ```, it's enclosed inside.
    // The safest is to look for the last \n``` in the string that closes the block.
    // Or, we can just search backwards from the end if there's only one block.
    // Because we're in a loop, let's find the closing backticks.
    // Usually it's \n``` exactly at the end.
    let possibleClose = remainingText.indexOf("\n```");
    let actualClose = possibleClose;

    // As a simple heuristic for nested backticks (since GitHub doesn't really nest them perfectly):
    // Let's just find the last \n``` in this snippet before the next ```suggestion (if any)
    const nextSug = remainingText.indexOf("```suggestion");
    if (nextSug !== -1) {
      // Find the last \n``` before the next suggestion
      actualClose = remainingText.lastIndexOf("\n```", nextSug);
    } else {
      // Just find the absolute last \n```
      actualClose = remainingText.lastIndexOf("\n```");
    }

    if (actualClose !== -1) {
      blocks.push({
        type: "suggestion",
        content: remainingText.slice(0, actualClose).trim(),
      });
      // Skip \n```
      remainingText = remainingText.slice(actualClose + 4);
    } else {
      // Fallback
      blocks.push({
        type: "suggestion",
        content: remainingText.trim(),
      });
      break;
    }
  }

  return blocks.length > 0
    ? blocks
    : [{ type: "markdown", content: props.content }];
});

const applySuggestion = (code: string) => {
  emit("apply-suggestion", code);
};

const formatSuggestionMarkdown = (content: string) => {
  const trimmed = content.trim();
  if (trimmed.startsWith("```")) {
    return trimmed;
  }
  return `\`\`\`javascript\n${trimmed}\n\`\`\``;
};

// 计算建议的 originalCode，通过从 diffHunk 提取对应行的内容
const originalCode = computed(() => {
  if (!props.diffHunk || props.endLine === undefined) return "";
  const lines = props.diffHunk.split(/\r?\n/);
  const code = [];
  let rightLine = 0;
  const start = props.startLine ?? props.endLine;
  const end = props.endLine;

  for (const line of lines) {
    if (line.startsWith("@@")) {
      const m = line.match(/\+(\d+)/);
      if (m) rightLine = parseInt(m[1], 10);
      continue;
    }
    if (line.startsWith("-") || line === "\\ No newline at end of file")
      continue;
    if (line.startsWith(" ") || line.startsWith("+")) {
      if (rightLine >= start && rightLine <= end) {
        code.push(line.substring(1));
      }
      rightLine++;
    }
  }
  return code.join("\n");
});

const getSuggestionPatch = (suggestionCode: string) => {
  const orig = originalCode.value;
  if (!orig || props.endLine === undefined) return null;

  const patch = createPatch("file", orig + "\n", suggestionCode + "\n");
  const hunkIndex = patch.indexOf("@@");

  if (hunkIndex !== -1) {
    let hunk = patch.substring(hunkIndex);
    const start = props.startLine ?? props.endLine;
    hunk = hunk.replace(
      /@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@/,
      (match, oL, oC, nL, nC) => {
        const newOldLine = start + parseInt(oL, 10) - 1;
        const newNewLine = start + parseInt(nL, 10) - 1;
        const ocStr = oC ? `,${oC}` : ",1";
        const ncStr = nC ? `,${nC}` : ",1";
        return `@@ -${newOldLine}${ocStr} +${newNewLine}${ncStr} @@`;
      },
    );
    return hunk;
  }

  return null;
};
</script>

<template>
  <div class="review-comment-renderer">
    <template v-for="(block, idx) in parsedContent" :key="idx">
      <!-- 常规 Markdown 内容 -->
      <MarkdownRenderer
        v-if="block.type === 'markdown'"
        :content="block.content"
      />

      <!-- 建议修改块 -->
      <div
        v-else-if="block.type === 'suggestion'"
        class="my-3 border border-info/30 rounded-lg overflow-hidden bg-info/5"
      >
        <div
          class="flex items-center justify-between px-3 py-1.5 border-b border-info/30 bg-info/10"
        >
          <div
            class="text-[11px] font-semibold flex items-center gap-1.5 text-info"
          >
            <BaseIcon icon="ph--lightbulb" class="w-3.5 h-3.5" />
            建议的代码变更
            <span class="text-[10px] font-normal opacity-80"
              >( 左侧为当前 PR 已提交版本，右侧为建议版本 )</span
            >
          </div>
          <button
            class="btn btn-xs btn-outline btn-info min-h-0 h-6 leading-none px-2 text-[10px]"
            @click="applySuggestion(block.content)"
          >
            应用建议
          </button>
        </div>

        <div class="w-full max-w-full overflow-hidden bg-base-100">
          <DiffSnippet
            v-if="getSuggestionPatch(block.content)"
            :diff-hunk="getSuggestionPatch(block.content)!"
          />
          <div v-else class="px-2 pb-1 pt-2 w-full max-w-full overflow-hidden">
            <MarkdownRenderer
              :content="formatSuggestionMarkdown(block.content)"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.review-comment-renderer {
  display: flex;
  flex-direction: column;
}
</style>
