<script setup lang="ts">
import { computed } from "vue";
import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import BaseIcon from "@/components/ui/BaseIcon.vue";

const props = defineProps<{
  content: string;
  commentPath?: string;
  startLine?: number;
  endLine?: number;
}>();

const emit = defineEmits<{
  (e: "apply-suggestion", code: string): void;
}>();

// 解析出 markdown 中的 suggestion 块
const parsedContent = computed(() => {
  const text = props.content || "";
  const suggestionRegex = /```suggestion\n([\s\S]*?)```/g;

  const blocks = [];
  let lastIndex = 0;
  let match;

  while ((match = suggestionRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({
        type: "markdown",
        content: text.slice(lastIndex, match.index),
      });
    }

    blocks.push({
      type: "suggestion",
      content: match[1], // 内部代码
    });

    lastIndex = suggestionRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    blocks.push({
      type: "markdown",
      content: text.slice(lastIndex),
    });
  }

  return blocks.length > 0 ? blocks : [{ type: "markdown", content: text }];
});

const applySuggestion = (code: string) => {
  emit("apply-suggestion", code);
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
          </div>
          <button
            class="btn btn-xs btn-outline btn-info min-h-0 h-6 leading-none px-2 text-[10px]"
            @click="applySuggestion(block.content)"
          >
            应用建议
          </button>
        </div>
        <div
          class="p-2 overflow-x-auto text-xs font-mono whitespace-pre text-base-content/80"
        >
          {{ block.content }}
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
