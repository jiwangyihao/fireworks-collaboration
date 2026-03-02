<script setup lang="ts">
import { computed } from "vue";
import BaseIcon from "@/components/ui/BaseIcon.vue";
import DiffSnippet from "@/components/git/diff/DiffSnippet.vue";
import { createTwoFilesPatch } from "diff";

const props = defineProps<{
  suggestionCode: string;
  suggestionOriginalCode?: string;
}>();

const normalizeLineEndings = (str: string) => str.replace(/\r\n/g, "\n");

// 在 MDEditor 的纯预览模式下，利用真实的 Diff 库来进行文件对比。
// 若能提供原文上下文，则会计算标准的 Patch。否则退回展示为纯增行。
const virtualDiffPatch = computed(() => {
  let suggestion = normalizeLineEndings(props.suggestionCode);
  if (!suggestion.endsWith("\n")) {
    suggestion += "\n";
  }

  let original = props.suggestionOriginalCode
    ? normalizeLineEndings(props.suggestionOriginalCode)
    : "";
  if (original && !original.endsWith("\n")) {
    original += "\n";
  }

  // 如果无 originalCode 提供，退回到假 patch 展示：满眼绿底
  if (!original.trim()) {
    const lines = suggestion.split("\n");
    if (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    let hunk = `@@ -1,0 +1,${lines.length} @@\n`;
    for (const l of lines) {
      if (l.startsWith("+") || l.startsWith("-") || l.startsWith(" ")) {
        hunk += `${l}\n`;
      } else {
        hunk += `+${l}\n`;
      }
    }
    return hunk.trimEnd();
  }

  // 使用真实的 diff 库生成补丁字符串
  const patch = createTwoFilesPatch(
    "original",
    "suggested",
    original,
    suggestion,
    "",
    "",
    { context: 3 },
  );

  // 由于 createTwoFilesPatch 返回的补丁前面包含了 Index、---、+++ 等等
  // 而我们的 DiffSnippet 只负责去解析以 @@ 开始的 hunk 块：
  const hunkStart = patch.indexOf("@@");
  if (hunkStart !== -1) {
    return patch.substring(hunkStart).trimEnd();
  }

  return "";
});
</script>

<template>
  <div
    class="my-3 border border-info/30 rounded-lg overflow-hidden bg-info/5 flex flex-col"
  >
    <div
      class="flex items-center gap-1.5 px-3 py-1.5 border-b border-info/30 bg-info/10 text-info text-[11px] font-semibold"
    >
      <BaseIcon icon="ph--lightbulb-fill" class="w-3.5 h-3.5" />
      <span>建议修改</span>
    </div>
    <div class="bg-base-100 overflow-x-auto m-0 p-0 text-[13px] font-mono">
      <DiffSnippet :diff-hunk="virtualDiffPatch" />
    </div>
  </div>
</template>
