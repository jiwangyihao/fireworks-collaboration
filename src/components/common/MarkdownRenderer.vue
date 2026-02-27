<script setup lang="ts">
/**
 * MarkdownRenderer.vue
 * 渲染 Markdown 内容为 HTML
 */
import { ref, watch, onMounted } from "vue";
import { renderMarkdown } from "../../utils/markdown";

const props = defineProps<{
  content: string;
  class?: string;
}>();

const renderedHtml = ref("");
const isLoading = ref(true);

const render = async () => {
  if (!props.content) {
    renderedHtml.value = "";
    isLoading.value = false;
    return;
  }

  isLoading.value = true;
  try {
    renderedHtml.value = await renderMarkdown(props.content);
  } catch (e) {
    console.error("Failed to render markdown:", e);
    renderedHtml.value = `<pre>${props.content}</pre>`;
  } finally {
    isLoading.value = false;
  }
};

onMounted(render);
watch(() => props.content, render);
</script>

<template>
  <div
    v-if="isLoading"
    class="flex items-center justify-center p-4 text-base-content/50"
  >
    <span class="loading loading-dots loading-sm"></span>
  </div>
  <div
    v-else
    class="prose prose-sm max-w-none text-base-content"
    :class="props.class"
    v-html="renderedHtml"
  ></div>
</template>

<style scoped>
@reference "../../style.css";

/* 代码高亮样式 */
:deep(pre) {
  @apply bg-base-200 rounded-lg p-3 overflow-x-auto;
}

:deep(code) {
  @apply text-sm;
}

:deep(pre code) {
  @apply bg-transparent p-0;
}

:deep(code:not(pre code)) {
  @apply bg-base-200 px-1 py-0.5 rounded text-sm;
}

/* 链接样式 */
:deep(a) {
  @apply link link-primary;
}

/* 任务列表样式 */
:deep(input[type="checkbox"]) {
  @apply checkbox checkbox-xs mr-1;
}

/* 基础排版修复 (应对 parent not-prose) */
:deep(p) {
  @apply my-2 leading-relaxed;
}

:deep(blockquote) {
  @apply pl-4 border-l-4 border-base-300 my-4 text-base-content/80 italic;
}

:deep(ul) {
  @apply list-disc list-outside ml-5 my-2;
}

:deep(ol) {
  @apply list-decimal list-outside ml-5 my-2;
}

:deep(li) {
  @apply my-0.5 pl-1;
}
</style>
