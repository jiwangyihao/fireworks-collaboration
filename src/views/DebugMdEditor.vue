<script setup lang="ts">
import { ref } from "vue";
import MdEditor from "../components/common/MdEditor.vue";

const text = ref(`
\`\`\`\`suggestion
\`\`\`ts [File 2] :line-numbers
import { foo } from "bar";

// 这是一个更好的实现
function test() {
  console.log("new version");
  foo();
}

export { test };
\`\`\`
\`\`\`\`
`);

const originalText = ref(`\`\`\`ts [File 2] :line-numbers
import { foo } from "bar";

// 这个代码比较老旧
function test() {
  console.log("old version");
}

export { test };
\`\`\``);
</script>

<template>
  <div class="p-8 h-screen bg-base-200">
    <div class="max-w-4xl mx-auto h-full flex flex-col">
      <h1 class="text-2xl font-bold mb-4">MdEditor Suggestion Debug</h1>
      <pre class="bg-base-300 p-4 rounded text-xs overflow-auto">{{
        text
      }}</pre>
      <div class="divider">Preview Above Code</div>
      <div
        class="flex-1 bg-base-100 rounded-lg shadow-xl outline outline-1 outline-base-300 overflow-hidden"
      >
        <MdEditor
          v-model="text"
          :enable-suggestion="true"
          :suggestion-original-text="originalText"
        />
      </div>
    </div>
  </div>
</template>
