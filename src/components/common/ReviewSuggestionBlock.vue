<script setup lang="ts">
import { computed } from "vue";
import BaseIcon from "@/components/ui/BaseIcon.vue";
import DiffSnippet from "@/components/git/diff/DiffSnippet.vue";
import { createTwoFilesPatch } from "diff";

const props = defineProps<{
  suggestionCode: string;
  suggestionOriginalCode?: string;
  startLine?: number;
}>();

const normalize = (str: string) =>
  str.replace(/\r\n/g, "\n").replace(/\n+$/, "");

// 直接生成基础块对比，去除 Diff 库带来的繁杂上下文渲染
// 符合纯净的增删对比风格，解决上下折叠或引入额外行导致的错位问题
const virtualDiffPatch = computed(() => {
  let suggestion = normalize(props.suggestionCode);
  let original = props.suggestionOriginalCode
    ? normalize(props.suggestionOriginalCode)
    : "";
  const st = props.startLine ?? 1;

  if (!original.trim()) {
    const lines = suggestion.split("\n");
    if (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    let hunk = `@@ -${st},0 +${st},${lines.length} @@\n`;
    for (const l of lines) {
      if (l.startsWith("+") || l.startsWith("-") || l.startsWith(" ")) {
        hunk += `${l}\n`;
      } else {
        hunk += `+${l}\n`;
      }
    }
    return hunk.trimEnd();
  }

  // 当内容完全相同时，createTwoFilesPatch 不会生成 hunk，
  // 需要手动构建全 context 行的 hunk 以展示原始代码
  if (original === suggestion) {
    const lines = original.split("\n");
    const count = lines.length;
    let hunk = `@@ -${st},${count} +${st},${count} @@\n`;
    for (const l of lines) {
      hunk += ` ${l}\n`;
    }
    return hunk.trimEnd();
  }

  // 必须使用一个极大值的 Context 使得原有的全部代码作为未修改的行直接包含在块中，
  // 防止片段被截断且无法与 startLine 对齐。
  let patch = createTwoFilesPatch(
    "original",
    "suggested",
    original + "\n",
    suggestion + "\n",
    "",
    "",
    { context: 9999 },
  );

  const hunkStart = patch.indexOf("@@");
  if (hunkStart !== -1) {
    let hunk = patch.substring(hunkStart);
    // 强制把自动生成的行号改成通过外部正确传入的 startLine
    hunk = hunk.replace(
      /@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@/,
      (match, oL, oC, nL, nC) => {
        const nOC = oC ? `,${oC}` : ",1";
        const nNC = nC ? `,${nC}` : ",1";
        return `@@ -${st}${nOC} +${st}${nNC} @@`;
      },
    );
    return hunk.trimEnd();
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
      <BaseIcon icon="ph--git-diff" class="w-3.5 h-3.5" />
      <span>建议修改</span>
    </div>
    <div class="bg-base-100 overflow-x-auto m-0 p-0 text-[13px] font-mono">
      <DiffSnippet :diff-hunk="virtualDiffPatch" />
    </div>
  </div>
</template>
