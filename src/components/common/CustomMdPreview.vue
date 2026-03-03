<script setup lang="ts">
import {
  ref,
  watch,
  nextTick,
  createVNode,
  render as vueRender,
  inject,
  Ref,
} from "vue";
import ReviewSuggestionBlock from "./ReviewSuggestionBlock.vue";

const props = defineProps<{
  html: string;
  id?: string;
  className?: string;
}>();

const suggestionOriginalText = inject<Ref<string>>("suggestionOriginalText");
const suggestionStartLine = inject<Ref<number>>("suggestionStartLine");

const container = ref<HTMLElement | null>(null);
const mountedNodes = ref<HTMLElement[]>([]);

const cleanup = () => {
  mountedNodes.value.forEach((node) => {
    // 销毁并解绑 Vue 节点实例以防内存泄漏
    vueRender(null, node);
  });
  mountedNodes.value = [];
};

// 重构和监听传入的 HTML 字符
watch(
  () => props.html,
  () => {
    cleanup();
    nextTick(() => {
      if (!container.value) return;
      // 捕获所有由 md-editor 渲染的代码容器包裹区域
      const blocks = container.value.querySelectorAll("details.md-editor-code");
      blocks.forEach((block) => {
        const langSpan = block.querySelector(".md-editor-code-lang");
        // 当解析出语言标识为 `suggestion` 时，进行剥离接管
        if (langSpan && langSpan.textContent === "suggestion") {
          const codeElement = block.querySelector("pre code");
          if (codeElement) {
            const codeText = codeElement.textContent || "";
            const mountPoint = document.createElement("div");

            // 将截取到的原始字符串传入专门利用原生 DiffSnippet 的真实组件中挂载
            const vnode = createVNode(ReviewSuggestionBlock, {
              suggestionCode: codeText,
              suggestionOriginalCode: suggestionOriginalText?.value || "",
              startLine: suggestionStartLine?.value || 1,
            });
            vueRender(vnode, mountPoint);

            // 直接用新生成的完全受控组件节点替换掉 mdeditor 包含头部标题的原生节点体
            if (block.parentNode) {
              block.parentNode.replaceChild(mountPoint, block);
              mountedNodes.value.push(mountPoint);
            }
          }
        }
      });
    });
  },
  { immediate: true },
);
</script>

<template>
  <div :id="id" :class="className" v-html="html" ref="container"></div>
</template>
