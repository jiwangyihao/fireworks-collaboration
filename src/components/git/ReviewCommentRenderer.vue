<script setup lang="ts">
import { computed, ref } from "vue";
import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import DiffSnippet from "@/components/git/diff/DiffSnippet.vue";
import { createTwoFilesPatch } from "diff";
import BaseIcon from "@/components/ui/BaseIcon.vue";

const props = defineProps<{
  content: string;
  commentPath?: string;
  startLine?: number;
  endLine?: number;
  diffHunk?: string;
}>();

const emit = defineEmits<{
  (e: "apply-suggestion", code: string, message: string): void;
}>();

const committingSuggestionIdx = ref<number | null>(null);
const commitMessageTitle = ref("");
const commitMessageBody = ref("");

const startCommitting = (idx: number) => {
  committingSuggestionIdx.value = idx;
  commitMessageTitle.value = `Update ${props.commentPath}`;
  commitMessageBody.value = `Apply suggestion to ${props.commentPath}`;
};

const cancelCommitting = () => {
  committingSuggestionIdx.value = null;
  commitMessageTitle.value = "";
  commitMessageBody.value = "";
};

const commitSuggestion = (content: string) => {
  const fullMsg = commitMessageBody.value
    ? `${commitMessageTitle.value}\n\n${commitMessageBody.value}`
    : commitMessageTitle.value;

  emit("apply-suggestion", content, fullMsg);
  cancelCommitting();
};

// 解析出 markdown 中的 suggestion 块
const parsedContent = computed(() => {
  const blocks = [];
  let remainingText = props.content || "";

  while (true) {
    const match = remainingText.match(/(`{3,})suggestion\r?\n/);
    if (!match || match.index === undefined) {
      if (remainingText.trim()) {
        blocks.push({ type: "markdown", content: remainingText });
      }
      break;
    }

    const sugStart = match.index;
    const backticks = match[1];
    const matchLength = match[0].length;

    // Push preceding markdown if exists
    const beforeSug = remainingText.slice(0, sugStart);
    if (beforeSug.trim()) {
      blocks.push({ type: "markdown", content: beforeSug });
    }

    remainingText = remainingText.slice(sugStart + matchLength);

    // Now find the closing backticks matching the EXACT length inside the remaining text, placed properly at start of line or with spaces
    const closePattern = new RegExp(`\\n *${backticks}(?!\\\`)`);
    const closeMatch = remainingText.match(closePattern);

    if (closeMatch && closeMatch.index !== undefined) {
      blocks.push({
        type: "suggestion",
        content: remainingText.slice(0, closeMatch.index).trim(),
      });
      // Skip the closing backticks
      remainingText = remainingText.slice(
        closeMatch.index + closeMatch[0].length,
      );
    } else {
      // Fallback if no closing found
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
  const orig = originalCode.value
    ? originalCode.value.replace(/\r\n/g, "\n")
    : "";
  const sugg = suggestionCode ? suggestionCode.replace(/\r\n/g, "\n") : "";
  if (!orig || props.endLine === undefined) return null;

  const patch = createTwoFilesPatch(
    "file",
    "file",
    orig + "\n",
    sugg + "\n",
    "",
    "",
    { context: 9999 },
  );
  const hunkIndex = patch.indexOf("@@");

  if (hunkIndex !== -1) {
    let hunk = patch.substring(hunkIndex);
    const start = props.startLine ?? props.endLine ?? 1;
    hunk = hunk.replace(
      /@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@/,
      (match, oL, oC, nL, nC) => {
        const nOC = oC ? `,${oC}` : ",1";
        const nNC = nC ? `,${nC}` : ",1";
        return `@@ -${start}${nOC} +${start}${nNC} @@`;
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
            <BaseIcon icon="ph--git-diff" size="sm" />
            建议的变更
            <span class="text-[10px] font-normal opacity-80"
              >( 当前 PR 已提交版本 vs 建议修改版本 )</span
            >
          </div>
          <button
            class="btn btn-xs btn-outline btn-info min-h-0 h-6 leading-none px-2 text-[10px] hover:!text-white"
            @click="startCommitting(idx)"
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

        <!-- Commit Form shown when 'Apply Suggestion' clicked -->
        <div
          v-if="committingSuggestionIdx === idx"
          class="px-3 pb-3 pt-1 border-t border-info/20 bg-base-100 mt-1"
        >
          <div class="flex flex-col gap-2 mt-2">
            <input
              v-model="commitMessageTitle"
              type="text"
              class="input input-sm input-bordered w-full text-xs font-mono"
              placeholder="Commit summary"
            />
            <textarea
              v-model="commitMessageBody"
              class="textarea textarea-bordered textarea-sm w-full text-xs font-mono"
              placeholder="Optional extended description"
              rows="2"
            ></textarea>
            <div class="flex items-center gap-2 justify-end mt-1">
              <button
                class="btn btn-xs btn-ghost text-base-content/60"
                @click="cancelCommitting"
              >
                取消
              </button>
              <button
                class="btn btn-xs btn-info text-white"
                @click="commitSuggestion(block.content)"
              >
                提交变更
              </button>
            </div>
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
